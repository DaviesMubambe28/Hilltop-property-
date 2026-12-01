import { createClient } from 'npm:@supabase/supabase-js@2.47.10';

import {
  authorized,
  parseClaim,
  sendNotification,
} from './delivery.ts';

function json(
  data: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(
    JSON.stringify(data),
    {
      status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    },
  );
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return json({ error: 'POST is required.' }, 405);
  }

  try {
    const workerSecret =
      Deno.env.get('ENQUIRY_WORKER_SECRET');

    if (
      !workerSecret ||
      !(await authorized(request, workerSecret))
    ) {
      return json({ error: 'Unauthorized.' }, 401);
    }

    // Explicit operational safety switch.
    // Creating or deploying the function alone
    // must not activate appointment email sending.
    if (
      Deno.env.get('VIEWING_EMAIL_ENABLED') !== 'true'
    ) {
      return json({
        enabled: false,
        message: 'Appointment email delivery is disabled.',
      });
    }

    const resendKey = Deno.env.get('RESEND_API_KEY');
    const emailFrom = Deno.env.get('EMAIL_FROM');

    const supabaseUrl =
      Deno.env.get('SUPABASE_URL');

    const serviceRoleKey =
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (
      !resendKey ||
      !emailFrom ||
      !supabaseUrl ||
      !serviceRoleKey
    ) {
      return json({
        error: 'Email worker is not configured.',
      }, 503);
    }

    const client = createClient(
      supabaseUrl,
      serviceRoleKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    const claimant = crypto.randomUUID();

    const claimed = await client.rpc(
      'claim_viewing_email_notifications',
      {
        p_claimant: claimant,
        p_sender: emailFrom,
      },
    );

    if (claimed.error) {
      throw new Error('Notification claim failed');
    }

    if (claimed.data === null) {
      return json({
        enabled: true,
        claimed: 0,
        providerAccepted: 0,
        inboxDelivery: 'not confirmed',
      });
    }

    // No caller-supplied recipient, subject or message.
    // Delivery content comes exclusively from the RPC.
    const notification = parseClaim(
      claimed.data,
      emailFrom,
    );

    const result = await sendNotification(
      notification,
      resendKey,
    );

    const resolved = await client.rpc(
      'resolve_viewing_email_notification',
      {
        p_notification_id: notification.id,
        p_claimant: claimant,
        p_outcome: result.outcome,
        p_provider_response_id: result.providerId,
      },
    );

    if (resolved.error || resolved.data !== true) {
      // Leave unresolved claims for database recovery.
      // Do not create another email or provider key.
      throw new Error(
        'Notification resolution could not be confirmed',
      );
    }

    return json({
      enabled: true,
      claimed: 1,

      providerAccepted:
        result.outcome === 'accepted' ? 1 : 0,

      retryRequested:
        result.outcome === 'retry' ? 1 : 0,

      permanentFailureRequested:
        result.outcome === 'failed' ? 1 : 0,

      inboxDelivery: 'not confirmed',
    });

  } catch {
    // Do not expose account addresses, email content,
    // database errors, provider responses or secrets.
    console.error('viewing_notification_worker_failed');

    return json({
      error: 'Appointment notification processing failed.',
    }, 500);
  }
});