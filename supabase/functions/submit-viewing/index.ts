import { createClient } from 'npm:@supabase/supabase-js@2.47.10';
import { z } from 'npm:zod@4.1.12';
import { consumeRateLimit, hmac, originAllowed, requestIp } from '../_shared/security.ts';

const schema = z.object({
  propertyId: z.string().uuid(), name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254), phone: z.string().trim().max(30).optional(),
  preferredStart: z.string().datetime({ offset: true }), mode: z.enum(['physical','virtual']),
  consent: z.literal(true), idempotencyKey: z.string().uuid(), website: z.string().max(0).optional(),
});
const allowedOrigin = Deno.env.get('SITE_URL') ?? 'http://localhost:4173';
const headers = {
  'Access-Control-Allow-Origin': allowedOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json',
  'Cache-Control': 'no-store', 'Vary': 'Origin',
};
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const fail = (code: string, message: string, status: number) => respond({ error: { code, message } }, status);

Deno.serve(async (request) => {
  if (!originAllowed(request, allowedOrigin)) return fail('FORBIDDEN_ORIGIN', 'This origin is not allowed.', 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return fail('METHOD_NOT_ALLOWED', 'POST is required.', 405);
  if (Number(request.headers.get('content-length') ?? 0) > 20_000) return fail('PAYLOAD_TOO_LARGE', 'The request is too large.', 413);
  try {
    let body: unknown;
    try {
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > 20_000) return fail('PAYLOAD_TOO_LARGE', 'The request is too large.', 413);
      body = JSON.parse(raw);
    } catch { return fail('VALIDATION_ERROR', 'Check the viewing details.', 422); }
    const parsed = schema.safeParse(body);
    if (!parsed.success) return fail('VALIDATION_ERROR', 'Check the viewing details.', 422);
    const input = parsed.data;
    const secret = Deno.env.get('RATE_LIMIT_SECRET');
    if (!secret || secret.length < 32) throw new Error('rate_limit_secret_not_configured');
    const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const ip = requestIp(request);
    const [ipHash, emailHash] = await Promise.all([
      hmac(`viewing-ip:${ip}`, secret), hmac(`viewing-address:${ip}:${input.email.toLowerCase()}`, secret),
    ]);
    const [ipAllowed, emailAllowed] = await Promise.all([
      consumeRateLimit(client, 'viewing-ip', ipHash, 20, 3600),
      consumeRateLimit(client, 'viewing-address', emailHash, 5, 3600),
    ]);
    if (!ipAllowed || !emailAllowed) return fail('RATE_LIMITED', 'Too many viewing requests. Try again later.', 429);
    let customerId: string | null = null;
    const authorization = request.headers.get('authorization');
    if (authorization) {
      const match = /^Bearer\s+(\S+)$/i.exec(authorization);
      if (!match) return fail('UNAUTHORIZED', 'Please sign in again.', 401);
      const token = match[1];
      // Supabase clients send the public API key as Bearer when no session exists.
      if (token !== request.headers.get('apikey') && token !== Deno.env.get('SUPABASE_ANON_KEY')) {
        const result = await client.auth.getUser(token);
        if (result.error || !result.data.user) return fail('UNAUTHORIZED', 'Please sign in again.', 401);
        customerId = result.data.user.id;
      }
    }
    const result = await client.rpc('submit_viewing_with_notification', {
      p_property_id: input.propertyId, p_customer_id: customerId,
      p_name: input.name, p_email: input.email, p_phone: input.phone || null,
      p_preferred_start: input.preferredStart, p_mode: input.mode,
      p_idempotency_key: input.idempotencyKey,
    }).single();
    if (result.error) {
      if (['P0001', '23505'].includes(result.error.code)) return fail('CONFLICT', 'This submission key conflicts with an existing request.', 409);
      if (result.error.code === '22023') return fail('VALIDATION_ERROR', 'Choose an available property and a viewing time more than 30 minutes from now.', 422);
      if (result.error.code === '42501') return fail('FORBIDDEN', 'An active profile is required.', 403);
      throw result.error;
    }
    if (!result.data?.id) throw new Error('viewing_transaction_not_confirmed');
    return respond({ id: result.data.id, status: result.data.status }, result.data.created ? 201 : 200);
  } catch {
    console.error('submit_viewing_failed');
    return fail('INTERNAL_ERROR', 'The viewing request could not be submitted.', 500);
  }
});
