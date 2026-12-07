# Enquiry email worker deployment

The enquiry Edge Function creates the enquiry and outbox notification atomically in `submit_enquiry_with_notification`. It has no provider credentials and does not send email directly.

Deploy `process-enquiry-notifications` only through the approved hosted-environment change process. It requires:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `RESEND_API_KEY`
- `EMAIL_FROM`
- `ENQUIRY_WORKER_SECRET` (at least 32 characters)

Configure a scheduler to POST to the function endpoint with header `x-worker-secret: $ENQUIRY_WORKER_SECRET`. Schedule in short batches (for example every minute). The worker claims at most 10 notifications, retries five attempts with bounded exponential backoff, and recovers claims interrupted for more than 15 minutes.

Do not set a public browser provider key. Do not replace the fixed recipient `admin@hilltopproperties.co.zm`. Resend acceptance is recorded as `sent`; inbox delivery is not confirmed unless a verified provider webhook or delivery reconciliation is added.
