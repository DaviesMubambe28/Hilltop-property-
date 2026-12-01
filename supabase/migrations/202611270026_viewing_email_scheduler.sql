BEGIN;

-- ==================================================
-- 1. PRIVATE APPOINTMENT EMAIL DISPATCHER
-- ==================================================

CREATE FUNCTION public.dispatch_viewing_email_notifications()
RETURNS bigint
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    v_secret text;
    v_timestamp text;
    v_signature text;
    v_request_id bigint;
    v_now timestamptz := clock_timestamp();
BEGIN

    -- Avoid HTTP requests when there is no eligible work.

    IF NOT EXISTS (
        SELECT 1
        FROM public.viewing_email_notifications n
        WHERE (
            n.status = 'pending'
            AND n.next_attempt_at <= v_now
        )
        OR (
            n.status = 'processing'
            AND n.claimed_at <
                v_now - interval '15 minutes'
        )
    ) THEN
        RETURN NULL;
    END IF;


    -- Retrieve the existing worker secret internally.
    -- Never return or log the decrypted value.

    SELECT decrypted_secret
    INTO STRICT v_secret
    FROM vault.decrypted_secrets
    WHERE name = 'hilltop_enquiry_worker_secret';

    IF v_secret IS NULL
       OR char_length(v_secret) < 32
    THEN
        RAISE EXCEPTION
            'Appointment worker secret is not configured';
    END IF;


    -- Sign a short-lived appointment-specific request.

    v_timestamp := floor(
        extract(epoch FROM clock_timestamp())
    )::bigint::text;

    v_signature := encode(
        extensions.hmac(
            convert_to(
                'hilltop:process-viewing-notifications:v1:'
                || v_timestamp,
                'UTF8'
            ),
            convert_to(v_secret, 'UTF8'),
            'sha256'
        ),
        'hex'
    );


    -- Dispatch to the dedicated appointment worker.

    SELECT net.http_post(
        url :=
            'https://gqeysaqfholtxkkbvemy.supabase.co/functions/v1/process-viewing-notifications',

        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-worker-timestamp', v_timestamp,
            'x-worker-signature', v_signature
        ),

        body := '{}'::jsonb,

        timeout_milliseconds := 30000

    )
    INTO v_request_id;

    RETURN v_request_id;

END;
$function$;


-- ==================================================
-- 2. RESTRICT DISPATCHER ACCESS
-- ==================================================

REVOKE ALL ON FUNCTION
public.dispatch_viewing_email_notifications()
FROM PUBLIC, anon, authenticated, service_role;


-- ==================================================
-- 3. CREATE AN INACTIVE AUTOMATIC SCHEDULER
-- ==================================================

DO $scheduler$
DECLARE
    v_job_id bigint;
BEGIN

    IF EXISTS (
        SELECT 1
        FROM cron.job
        WHERE jobname = 'hilltop-viewing-email-worker'
    ) THEN

        RAISE EXCEPTION
            'Appointment email scheduler already exists';

    END IF;


    SELECT cron.schedule(
        'hilltop-viewing-email-worker',
        '* * * * *',
        'SELECT public.dispatch_viewing_email_notifications();'
    )
    INTO v_job_id;


    -- Do not activate automatic email processing yet.

    PERFORM cron.alter_job(
        v_job_id,
        active := false
    );


    IF NOT EXISTS (
        SELECT 1
        FROM cron.job
        WHERE jobid = v_job_id
          AND active = false
    ) THEN

        RAISE EXCEPTION
            'Scheduler safety configuration failed';

    END IF;

END;
$scheduler$;


COMMIT;
