BEGIN;

-- ==================================================
-- 1. STABLE DELIVERY METADATA
-- ==================================================

ALTER TABLE public.viewing_email_notifications
    ADD COLUMN delivery_recipient text,
    ADD COLUMN delivery_sender text,
    ADD COLUMN first_attempt_at timestamptz;


-- ==================================================
-- 2. PRIVATE RECIPIENT RESOLUTION
-- ==================================================

CREATE FUNCTION public.resolve_viewing_email_recipient(
    p_notification_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $function$
DECLARE
    v_notification public.viewing_email_notifications%ROWTYPE;
    v_event public.viewing_appointment_events%ROWTYPE;
    v_appointment public.viewing_appointments%ROWTYPE;
    v_email text;
BEGIN

    SELECT *
    INTO v_notification
    FROM public.viewing_email_notifications
    WHERE id = p_notification_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT *
    INTO v_event
    FROM public.viewing_appointment_events
    WHERE id = v_notification.event_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT *
    INTO v_appointment
    FROM public.viewing_appointments
    WHERE id = v_event.appointment_id;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;


    -- Suppress notifications whose appointment details
    -- no longer match the current appointment.

    IF v_appointment.status
           IS DISTINCT FROM v_event.new_status

       OR v_appointment.preferred_start
           IS DISTINCT FROM v_event.new_preferred_start

       OR v_appointment.proposed_start
           IS DISTINCT FROM v_event.new_proposed_start

       OR v_appointment.duration_minutes
           IS DISTINCT FROM v_event.new_duration_minutes

    THEN
        RETURN NULL;
    END IF;


    -- Avoid sending obsolete active appointment reminders.

    IF v_appointment.status IN ('proposed', 'confirmed')
       AND coalesce(
           v_appointment.proposed_start,
           v_appointment.preferred_start
       ) <= statement_timestamp()
    THEN
        RETURN NULL;
    END IF;


    -- ADMINISTRATOR RECIPIENT

    IF v_notification.recipient_kind = 'admin' THEN

        RETURN 'admin@hilltopproperties.co.zm';

    END IF;


    -- CUSTOMER RECIPIENT

    IF v_notification.recipient_kind = 'customer' THEN

        IF v_appointment.customer_id
               IS DISTINCT FROM v_notification.recipient_user_id

           OR v_appointment.consent IS NOT TRUE

        THEN
            RETURN NULL;
        END IF;

        SELECT lower(trim(u.email))
        INTO v_email
        FROM auth.users u
        JOIN public.profiles p
            ON p.id = u.id
        WHERE u.id = v_notification.recipient_user_id
          AND p.role = 'customer'
          AND p.is_active
          AND u.email_confirmed_at IS NOT NULL;


    -- AGENT RECIPIENT

    ELSIF v_notification.recipient_kind = 'agent' THEN

        IF v_appointment.assigned_to
               IS DISTINCT FROM v_notification.recipient_user_id

           OR v_event.new_assigned_to
               IS DISTINCT FROM v_notification.recipient_user_id

        THEN
            RETURN NULL;
        END IF;

        SELECT lower(trim(u.email))
        INTO v_email
        FROM auth.users u
        JOIN public.profiles p
            ON p.id = u.id
        JOIN public.agents a
            ON a.profile_id = p.id
        WHERE u.id = v_notification.recipient_user_id
          AND p.role = 'agent'
          AND p.is_active
          AND u.email_confirmed_at IS NOT NULL;

    ELSE

        RETURN NULL;

    END IF;


    -- Reject malformed email addresses.

    IF v_email IS NULL
       OR char_length(v_email) > 254
       OR v_email !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$'
    THEN
        RETURN NULL;
    END IF;

    RETURN v_email;

END;
$function$;


REVOKE ALL ON FUNCTION
public.resolve_viewing_email_recipient(uuid)
FROM PUBLIC, anon, authenticated, service_role;


-- ==================================================
-- 3. SECURE EMAIL CLAIMING
-- ==================================================

CREATE FUNCTION public.claim_viewing_email_notifications(
    p_claimant uuid,
    p_sender text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_row public.viewing_email_notifications%ROWTYPE;
    v_recipient text;
    v_now timestamptz := clock_timestamp();
BEGIN

    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Service role required'
            USING ERRCODE = '42501';
    END IF;

    IF p_claimant IS NULL
       OR p_sender IS NULL
       OR char_length(trim(p_sender)) < 3
       OR char_length(p_sender) > 320
       OR p_sender ~ '[[:cntrl:]]'
    THEN
        RAISE EXCEPTION 'Invalid worker configuration'
            USING ERRCODE = '22023';
    END IF;


    -- Recover interrupted worker claims.

    UPDATE public.viewing_email_notifications n
    SET
        status = CASE
            WHEN n.delivery_attempts >= 5
              OR n.first_attempt_at IS NULL
              OR n.first_attempt_at <=
                    v_now - interval '23 hours'
            THEN 'failed'
            ELSE 'pending'
        END,

        error = 'Interrupted delivery claim recovered',

        claimed_by = NULL,
        claimed_at = NULL,

        next_attempt_at = v_now,
        updated_at = v_now

    WHERE n.status = 'processing'
      AND n.claimed_at < v_now - interval '15 minutes';


    -- Stop retries outside the safe idempotency window.

    UPDATE public.viewing_email_notifications n
    SET
        status = 'failed',
        error = 'Automatic retry window exhausted',
        updated_at = v_now
    WHERE n.status = 'pending'
      AND (
          n.delivery_attempts >= 5
          OR (
              n.first_attempt_at IS NOT NULL
              AND n.first_attempt_at <=
                    v_now - interval '23 hours'
          )
      );


    -- Do not automatically dispatch very old,
    -- previously unattempted notifications.

    UPDATE public.viewing_email_notifications n
    SET
        status = 'suppressed',
        error = 'Notification expired before delivery',
        updated_at = v_now
    WHERE n.status = 'pending'
      AND n.delivery_attempts = 0
      AND n.created_at <= v_now - interval '24 hours';


    -- Claim one eligible notification at a time.
    -- Skip locked rows during overlapping worker executions.

    FOR v_row IN

        SELECT n.*
        FROM public.viewing_email_notifications n
        WHERE n.status = 'pending'
          AND n.next_attempt_at <= v_now
          AND n.delivery_attempts < 5
        ORDER BY n.created_at, n.id
        LIMIT 25
        FOR UPDATE SKIP LOCKED

    LOOP

        v_recipient :=
            public.resolve_viewing_email_recipient(v_row.id);


        -- Suppress invalid or outdated recipients.

        IF v_recipient IS NULL THEN

            UPDATE public.viewing_email_notifications
            SET
                status = 'suppressed',
                error = 'Recipient or appointment no longer eligible',
                updated_at = v_now
            WHERE id = v_row.id;

            CONTINUE;

        END IF;


        -- Never retry the same provider key with
        -- a different recipient or sender.

        IF (
            v_row.delivery_recipient IS NOT NULL
            AND v_row.delivery_recipient
                IS DISTINCT FROM v_recipient
        ) OR (
            v_row.delivery_sender IS NOT NULL
            AND v_row.delivery_sender
                IS DISTINCT FROM p_sender
        )
        THEN

            UPDATE public.viewing_email_notifications
            SET
                status = 'suppressed',
                error = 'Delivery address changed',
                updated_at = v_now
            WHERE id = v_row.id;

            CONTINUE;

        END IF;


        UPDATE public.viewing_email_notifications n
        SET
            status = 'processing',

            claimed_by = p_claimant,
            claimed_at = v_now,

            delivery_attempts = n.delivery_attempts + 1,

            first_attempt_at =
                coalesce(n.first_attempt_at, v_now),

            last_attempt_at = v_now,

            delivery_recipient =
                coalesce(n.delivery_recipient, v_recipient),

            delivery_sender =
                coalesce(n.delivery_sender, p_sender),

            error = NULL,
            updated_at = v_now

        WHERE n.id = v_row.id

        RETURNING n.* INTO v_row;


        RETURN jsonb_build_object(
            'id', v_row.id,
            'event_id', v_row.event_id,
            'recipient_kind', v_row.recipient_kind,
            'recipient', v_row.delivery_recipient,
            'sender', v_row.delivery_sender,
            'subject', v_row.subject,
            'payload', v_row.payload,
            'delivery_attempts', v_row.delivery_attempts,
            'provider_idempotency_key',
                'hilltop-viewing-' ||
                v_row.provider_idempotency_key::text
        );

    END LOOP;

    RETURN NULL;

END;
$function$;


-- ==================================================
-- 4. SECURE EMAIL RESOLUTION
-- ==================================================

CREATE FUNCTION public.resolve_viewing_email_notification(
    p_notification_id uuid,
    p_claimant uuid,
    p_outcome text,
    p_provider_response_id text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_row public.viewing_email_notifications%ROWTYPE;
    v_now timestamptz := clock_timestamp();
    v_next_attempt timestamptz;
BEGIN

    IF auth.role() IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'Service role required'
            USING ERRCODE = '42501';
    END IF;

    IF p_notification_id IS NULL
       OR p_claimant IS NULL
       OR p_outcome IS NULL
       OR p_outcome NOT IN (
           'accepted',
           'retry',
           'failed'
       )
    THEN
        RAISE EXCEPTION 'Invalid delivery resolution'
            USING ERRCODE = '22023';
    END IF;


    -- Successful provider responses must include an ID.

    IF p_outcome = 'accepted'
       AND (
           p_provider_response_id IS NULL
           OR p_provider_response_id !~
                '^[A-Za-z0-9_-]{1,128}$'
       )
    THEN
        RAISE EXCEPTION 'Provider response ID required'
            USING ERRCODE = '22023';
    END IF;


    -- Only the worker holding the claim may resolve it.

    SELECT *
    INTO v_row
    FROM public.viewing_email_notifications
    WHERE id = p_notification_id
      AND status = 'processing'
      AND claimed_by = p_claimant
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN false;
    END IF;


    IF p_outcome = 'accepted' THEN

        UPDATE public.viewing_email_notifications
        SET
            status = 'sent',

            provider_response_id =
                p_provider_response_id,

            sent_at = v_now,

            claimed_at = NULL,
            claimed_by = NULL,

            error = NULL,
            updated_at = v_now

        WHERE id = p_notification_id;

        RETURN true;

    END IF;


    -- Exponential retry delays: 2, 4, 8 and 16 minutes.

    v_next_attempt :=
        v_now + make_interval(
            mins => power(
                2,
                v_row.delivery_attempts
            )::integer
        );


    IF p_outcome = 'failed'
       OR v_row.delivery_attempts >= 5
       OR v_row.first_attempt_at IS NULL
       OR v_next_attempt >=
            v_row.first_attempt_at + interval '23 hours'

    THEN

        UPDATE public.viewing_email_notifications
        SET
            status = 'failed',
            error = 'Automatic delivery stopped',

            claimed_by = NULL,
            claimed_at = NULL,

            updated_at = v_now

        WHERE id = p_notification_id;

    ELSE

        UPDATE public.viewing_email_notifications
        SET
            status = 'pending',

            error = 'Provider delivery requires retry',
            next_attempt_at = v_next_attempt,

            claimed_by = NULL,
            claimed_at = NULL,

            updated_at = v_now

        WHERE id = p_notification_id;

    END IF;

    RETURN true;

END;
$function$;


-- ==================================================
-- 5. RESTRICT WORKER PERMISSIONS
-- ==================================================

REVOKE ALL ON FUNCTION
public.claim_viewing_email_notifications(uuid,text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.claim_viewing_email_notifications(uuid,text)
TO service_role;


REVOKE ALL ON FUNCTION
public.resolve_viewing_email_notification(
    uuid,uuid,text,text
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.resolve_viewing_email_notification(
    uuid,uuid,text,text
)
TO service_role;


COMMIT;
