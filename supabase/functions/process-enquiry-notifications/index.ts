import { createClient } from 'npm:@supabase/supabase-js@2.47.10';

const APPROVED_ADMINISTRATOR = 'admin@hilltopproperties.co.zm';

// The scheduler sends a short-lived HMAC, never the reusable secret.
// The existing direct manual invocation remains supported.
const SIGNING_CONTEXT = 'hilltop:process-enquiry-notifications:v1:';
const MAX_SIGNATURE_AGE_SECONDS = 120;

async function authorized(request: Request, secret: string): Promise<boolean> {
  if (secret.length < 32) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' },
    false, ['sign', 'verify'],
  );
  const manual = request.headers.get('x-worker-secret');
  const timestamp = request.headers.get('x-worker-timestamp');
  const signature = request.headers.get('x-worker-signature');
  if (manual !== null) {
    if (timestamp !== null || signature !== null || manual.length > 256) return false;
    const challenge = encoder.encode('hilltop:manual-auth:v1');
    const candidate = await crypto.subtle.importKey(
      'raw', encoder.encode(manual || 'invalid'), { name: 'HMAC', hash: 'SHA-256' },
      false, ['sign'],
    );
    return crypto.subtle.verify('HMAC', key,
      await crypto.subtle.sign('HMAC', candidate, challenge), challenge);
  }
  if (!timestamp || !/^[0-9]{10}$/.test(timestamp) || !signature || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const age = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (age < -10 || age > MAX_SIGNATURE_AGE_SECONDS) return false;
  const bytes = Uint8Array.from(signature.match(/.{2}/g)!, (pair) => parseInt(pair, 16));
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(SIGNING_CONTEXT + timestamp));
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'POST is required.' }), { status: 405, headers: { 'Content-Type': 'application/json' } });
  }

  const workerSecret = Deno.env.get('ENQUIRY_WORKER_SECRET');
  if (!workerSecret || !(await authorized(request, workerSecret))) {
    return new Response(JSON.stringify({ error: 'Unauthorized.' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }

  const resendKey = Deno.env.get('RESEND_API_KEY');
  const emailFrom = Deno.env.get('EMAIL_FROM');
  if (!resendKey || !emailFrom) {
    return new Response(JSON.stringify({ error: 'Email provider is not configured.' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }

  try {
    const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false },
    });
    const claimant = crypto.randomUUID();
    const { data: notifications, error: claimError } = await client.rpc('claim_enquiry_email_notifications', {
      p_claimant: claimant,
      p_limit: 10,
    });
    if (claimError) throw claimError;

    let accepted = 0;
    let failed = 0;
    for (const notification of notifications ?? []) {
      if (notification.recipient !== APPROVED_ADMINISTRATOR) {
        const resolved = await client.rpc('resolve_enquiry_email_notification', {
          p_notification_id: notification.id,
          p_claimant: claimant,
          p_success: false,
          p_error: 'Recipient configuration rejected',
        });
        if (resolved.error || resolved.data !== true) {
          throw new Error('Notification resolution could not be confirmed.');
        }
        failed++;
        continue;
      }

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15_000);
        let emailResponse: Response;
        try {
          emailResponse = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resendKey}`,
              'Content-Type': 'application/json',
              'Idempotency-Key': notification.provider_idempotency_key,
            },
            body: JSON.stringify({
              from: emailFrom,
              to: [APPROVED_ADMINISTRATOR],
              reply_to: notification.reply_to,
              subject: notification.subject,
              text: notification.payload,
            }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timeout);
        }

        const resolved = await client.rpc('resolve_enquiry_email_notification', {
          p_notification_id: notification.id,
          p_claimant: claimant,
          p_success: emailResponse.ok,
          p_error: emailResponse.ok ? null : 'Provider delivery failed',
        });
        if (resolved.error || resolved.data !== true) {
          throw new Error('Notification resolution could not be confirmed.');
        }
        if (emailResponse.ok) accepted++;
        else failed++;
      } catch {
        failed++;
        const resolved = await client.rpc('resolve_enquiry_email_notification', {
          p_notification_id: notification.id,
          p_claimant: claimant,
          p_success: false,
          p_error: 'Provider delivery failed',
        });
        if (resolved.error || resolved.data !== true) {
          console.error('enquiry_notification_resolution_failed');
        }
      }
    }

    return new Response(JSON.stringify({
      providerAccepted: accepted,
      failed,
      inboxDelivery: 'not confirmed',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (error) {
    console.error('enquiry_notification_worker_failed');
    return new Response(JSON.stringify({ error: 'Notification processing failed.' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
});
