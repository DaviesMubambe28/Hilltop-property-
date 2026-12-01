import { createClient } from 'npm:@supabase/supabase-js@2.47.10';
import { z } from 'npm:zod@4.1.12';
import { originAllowed,hmac,consumeRateLimit } from '../_shared/security.ts';

// Change only after the server-side invitation lifecycle passes acceptance.
function invitationLifecycleReady(): boolean { return false; }

const schema = z.object({
  email: z.string().trim().email().max(254),
  fullName: z.string().trim().min(2).max(120),
  title: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  branchId: z.string().uuid().nullable(),
});

const allowedOrigin = Deno.env.get('SITE_URL') ?? 'http://localhost:4173';
const headers = {
  'Access-Control-Allow-Origin': allowedOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
};
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers });
  if (request.method !== 'POST') return response({ error: { message: 'POST is required.' } }, 405);
  if (!originAllowed(request, allowedOrigin)) return response({ error: { message: 'This origin is not allowed.' } }, 403);
  if (Number(request.headers.get('content-length') ?? 0) > 10_000) return response({ error: { message: 'The request is too large.' } }, 413);

  let invitedUserId: string | null = null;
  try {
    const authorization = request.headers.get('authorization');
    if (!authorization) return response({ error: { message: 'Administrator authentication is required.' } }, 401);
    const bytes=await (async()=>{
      const reader=request.body?.getReader();
      if(!reader)return new Uint8Array();
      const chunks:Uint8Array[]=[];let total=0;
      while(true){
        const part=await reader.read();
        if(part.done)break;
        total+=part.value.byteLength;
        if(total>10_000){await reader.cancel();throw new Error('request_too_large');}
        chunks.push(part.value);
      }
      const result=new Uint8Array(total);let offset=0;
      for(const chunk of chunks){result.set(chunk,offset);offset+=chunk.byteLength;}
      return result;
    })();
    let input;
    try{input=schema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));}catch{return response({error:{message:'Check the agent details.'}},422);}
    if (!input.success) return response({ error: { message: 'Check the agent details.' } }, 422);

    const client = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false } },
    );
    const token = authorization.replace(/^Bearer\s+/i, '');
    const caller = await client.auth.getUser(token);
    if (caller.error || !caller.data.user) return response({ error: { message: 'Administrator authentication is required.' } }, 401);
    const profile = await client.from('profiles').select('role,is_active').eq('id', caller.data.user.id).single();
    if (profile.error || profile.data?.role !== 'admin' || !profile.data.is_active) {
      return response({ error: { message: 'Administrator access is required.' } }, 403);
    }
    // Release hold: onboarding lifecycle is not ready. Never send email or create a user while paused.
    if (!invitationLifecycleReady()) {
      return response({error:{message:'New agent invitations are paused.'}},503);
    }
    const secret=Deno.env.get('RATE_LIMIT_SECRET');
    if(!secret)return response({error:{message:'Invitation service unavailable.'}},503);
    const rateKey=await hmac(`invite-agent:${caller.data.user.id}`,secret);
    if(!await consumeRateLimit(client,'invite-agent',rateKey,10,3600)){
      return response({error:{message:'Too many invitations. Try again later.'}},429);
    }
    if(input.data.branchId){
      const branch=await client.from('branches').select('id').eq('id',input.data.branchId).eq('is_active',true).maybeSingle();
      if(branch.error)return response({error:{message:'Branch verification unavailable.'}},503);
      if(!branch.data)return response({error:{message:'Choose an active branch.'}},422);
    }

    const redirectTo = new URL('/accept-invite.html', allowedOrigin).toString();
    const invited = await client.auth.admin.inviteUserByEmail(input.data.email.toLowerCase(), {
      redirectTo,
      data: { full_name: input.data.fullName },
    });
    if (invited.error || !invited.data.user) {
      const duplicate = invited.error?.message.toLowerCase().includes('already') ?? false;
      return response({ error: { message: duplicate ? 'An account already exists for this email.' : 'The invitation could not be created.' } }, duplicate ? 409 : 400);
    }

    const userId = invited.data.user.id;
    invitedUserId = userId;
    const profileUpdate = await client.from('profiles').update({
      full_name: input.data.fullName,
      phone: input.data.phone || null,
      role: 'agent',
      branch_id: input.data.branchId,
      is_active: true,
    }).eq('id', userId).select('id,role,is_active').single();
    if(profileUpdate.error||profileUpdate.data?.role!== 'agent'||!profileUpdate.data.is_active)throw new Error('agent_enrollment_failed');
    const agent = await client.from('agents').insert({
      profile_id: userId,
      branch_id: input.data.branchId,
      name: input.data.fullName,
      slug: `${input.data.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${userId.slice(0, 8)}`,
      title: input.data.title || 'Property agent',
      email: input.data.email.toLowerCase(),
      phone: input.data.phone || null,
      is_published: false,
    }).select('id').single();
    if (agent.error) throw agent.error;
    invitedUserId = null;
    return response({ userId, agentId: agent.data.id }, 201);
  } catch (error) {
    if (invitedUserId) {
      const cleanup = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
        { auth: { persistSession: false } },
      );
      const deleted=await cleanup.auth.admin.deleteUser(invitedUserId);
      if(deleted.error)console.error('invite_cleanup_failed',{code:'reconciliation_required'});
    }
    console.error('invite_agent_failed', { message: error instanceof Error ? error.message : 'unknown' });
    return response({ error: { message: 'The agent invitation could not be completed.' } }, 500);
  }
});
