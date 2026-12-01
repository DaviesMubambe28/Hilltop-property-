BEGIN;

-- ==================================================
-- 1. COMPLETE APPOINTMENT EVENT HISTORY
-- ==================================================

CREATE TABLE public.viewing_appointment_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    appointment_id uuid NOT NULL
        REFERENCES public.viewing_appointments(id)
        ON DELETE CASCADE,

    actor_id uuid,

    event_type text NOT NULL CHECK (
        event_type IN (
            'created',
            'status_changed',
            'time_changed',
            'assignment_changed'
        )
    ),

    old_status public.appointment_status,
    new_status public.appointment_status NOT NULL,

    old_preferred_start timestamptz,
    new_preferred_start timestamptz NOT NULL,

    old_proposed_start timestamptz,
    new_proposed_start timestamptz,

    old_duration_minutes integer,
    new_duration_minutes integer NOT NULL,

    old_assigned_to uuid,
    new_assigned_to uuid,

    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX viewing_appointment_events_appointment_idx
ON public.viewing_appointment_events (
    appointment_id,
    created_at
);

ALTER TABLE public.viewing_appointment_events
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.viewing_appointment_events
FROM PUBLIC, anon, authenticated, service_role;


-- ==================================================
-- 2. DEDICATED APPOINTMENT EMAIL QUEUE
-- ==================================================

CREATE TABLE public.viewing_email_notifications (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),

    event_id uuid NOT NULL
        REFERENCES public.viewing_appointment_events(id)
        ON DELETE CASCADE,

    recipient_kind text NOT NULL CHECK (
        recipient_kind IN ('customer', 'agent', 'admin')
    ),

    recipient_user_id uuid
        REFERENCES public.profiles(id)
        ON DELETE CASCADE,

    subject text NOT NULL,
    payload text NOT NULL,

    status text NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'processing',
            'sent',
            'failed',
            'suppressed'
        )
    ),

    delivery_attempts integer NOT NULL DEFAULT 0
        CHECK (delivery_attempts BETWEEN 0 AND 5),

    provider_idempotency_key uuid NOT NULL
        DEFAULT gen_random_uuid() UNIQUE,

    provider_response_id text,

    claimed_by uuid,
    claimed_at timestamptz,

    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    last_attempt_at timestamptz,
    sent_at timestamptz,

    error text,

    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT viewing_notification_recipient_valid
    CHECK (
        (
            recipient_kind = 'admin'
            AND recipient_user_id IS NULL
        )
        OR
        (
            recipient_kind IN ('customer', 'agent')
            AND recipient_user_id IS NOT NULL
        )
    ),

    CONSTRAINT viewing_notification_claim_valid
    CHECK (
        (
            status = 'processing'
            AND claimed_by IS NOT NULL
            AND claimed_at IS NOT NULL
        )
        OR
        (
            status <> 'processing'
            AND claimed_by IS NULL
            AND claimed_at IS NULL
        )
    )
);

CREATE UNIQUE INDEX viewing_email_account_event_unique
ON public.viewing_email_notifications (
    event_id,
    recipient_kind,
    recipient_user_id
)
WHERE recipient_user_id IS NOT NULL;

CREATE UNIQUE INDEX viewing_email_admin_event_unique
ON public.viewing_email_notifications (event_id)
WHERE recipient_kind = 'admin';

CREATE INDEX viewing_email_notifications_pending_idx
ON public.viewing_email_notifications (
    status,
    next_attempt_at,
    created_at
);

ALTER TABLE public.viewing_email_notifications
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.viewing_email_notifications
FROM PUBLIC, anon, authenticated, service_role;


-- ==================================================
-- 3. SECURE APPOINTMENT EVENT TRIGGER
-- ==================================================

CREATE FUNCTION public.record_viewing_appointment_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_event_id uuid;
    v_event_type text;

    v_actor uuid := auth.uid();
    v_customer_action boolean := false;
    v_assignment_changed boolean := false;

    v_title text;
    v_body text;
    v_property_reference text;
    v_viewing_time timestamptz;

BEGIN

    IF TG_OP = 'INSERT' THEN

        v_event_type := 'created';
        v_assignment_changed := NEW.assigned_to IS NOT NULL;

    ELSE

        v_assignment_changed :=
            OLD.assigned_to IS DISTINCT FROM NEW.assigned_to;

        IF OLD.status IS DISTINCT FROM NEW.status THEN

            v_event_type := 'status_changed';

        ELSIF
            OLD.preferred_start IS DISTINCT FROM NEW.preferred_start
            OR OLD.proposed_start IS DISTINCT FROM NEW.proposed_start
            OR OLD.duration_minutes IS DISTINCT FROM NEW.duration_minutes
        THEN

            v_event_type := 'time_changed';

        ELSIF v_assignment_changed THEN

            v_event_type := 'assignment_changed';

        ELSE

            -- Ignore updates that do not affect appointments.
            RETURN NEW;

        END IF;

        v_customer_action :=
            v_actor IS NOT NULL
            AND v_actor IS NOT DISTINCT FROM NEW.customer_id
            AND EXISTS (
                SELECT 1
                FROM public.profiles p
                WHERE p.id = v_actor
                  AND p.role = 'customer'
                  AND p.is_active
            );

    END IF;


    -- Record every meaningful appointment change.

    INSERT INTO public.viewing_appointment_events (
        appointment_id,
        actor_id,
        event_type,
        old_status,
        new_status,
        old_preferred_start,
        new_preferred_start,
        old_proposed_start,
        new_proposed_start,
        old_duration_minutes,
        new_duration_minutes,
        old_assigned_to,
        new_assigned_to
    )
    VALUES (
        NEW.id,
        v_actor,
        v_event_type,

        CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END,
        NEW.status,

        CASE WHEN TG_OP = 'UPDATE' THEN OLD.preferred_start END,
        NEW.preferred_start,

        CASE WHEN TG_OP = 'UPDATE' THEN OLD.proposed_start END,
        NEW.proposed_start,

        CASE WHEN TG_OP = 'UPDATE' THEN OLD.duration_minutes END,
        NEW.duration_minutes,

        CASE WHEN TG_OP = 'UPDATE' THEN OLD.assigned_to END,
        NEW.assigned_to
    )
    RETURNING id INTO v_event_id;


    SELECT p.reference
    INTO v_property_reference
    FROM public.properties p
    WHERE p.id = NEW.property_id;

    v_viewing_time :=
        coalesce(NEW.proposed_start, NEW.preferred_start);


    -- Generate notification content on the server.

    IF v_event_type = 'created' THEN

        v_title := 'New property viewing request';

    ELSIF v_event_type = 'assignment_changed' THEN

        v_title := 'Property viewing assignment updated';

    ELSIF v_event_type = 'time_changed' THEN

        v_title := 'Property viewing time updated';

    ELSE

        v_title := CASE NEW.status::text

            WHEN 'proposed' THEN
                'Alternative viewing time proposed'

            WHEN 'confirmed' THEN
                'Property viewing confirmed'

            WHEN 'cancelled' THEN
                'Property viewing cancelled'

            WHEN 'rejected' THEN
                'Property viewing declined'

            WHEN 'completed' THEN
                'Property viewing completed'

            ELSE
                'Property viewing updated'

        END;

    END IF;


    -- Exclude customer contact details and internal staff notes
    -- from notification content.

    v_body := format(
        E'%s\n\nAppointment reference: %s\nProperty reference: %s\nViewing mode: %s\nCurrent status: %s\nRecorded viewing time (CAT): %s\nDuration: %s minutes\n\nContact Hilltop Properties for assistance.',
        v_title,
        upper(left(NEW.id::text, 8)),
        coalesce(v_property_reference, 'Unavailable'),

        CASE
            WHEN NEW.mode::text = 'physical' THEN 'In person'
            ELSE 'Virtual'
        END,

        NEW.status::text,

        to_char(
            v_viewing_time AT TIME ZONE 'Africa/Lusaka',
            'DD Mon YYYY HH24:MI'
        ),

        NEW.duration_minutes
    );


    -- ==================================================
    -- 4. REGISTERED CUSTOMER NOTIFICATIONS
    -- ==================================================

    IF NEW.customer_id IS NOT NULL
       AND v_event_type <> 'assignment_changed'
       AND EXISTS (
           SELECT 1
           FROM public.profiles p
           WHERE p.id = NEW.customer_id
             AND p.role = 'customer'
             AND p.is_active
       )
    THEN

        -- In-app notification.

        INSERT INTO public.system_notifications (
            user_id,
            title,
            body
        )
        VALUES (
            NEW.customer_id,
            v_title,
            v_body
        );

        -- Email only to eligible registered accounts.
        -- Never use an arbitrary form-supplied email address.

        IF NOT v_customer_action
           AND NEW.consent IS TRUE
           AND EXISTS (
               SELECT 1
               FROM auth.users u
               WHERE u.id = NEW.customer_id
                 AND u.email IS NOT NULL
                 AND u.email_confirmed_at IS NOT NULL
           )
        THEN

            INSERT INTO public.viewing_email_notifications (
                event_id,
                recipient_kind,
                recipient_user_id,
                subject,
                payload
            )
            VALUES (
                v_event_id,
                'customer',
                NEW.customer_id,
                v_title,
                v_body
            );

        END IF;

    END IF;


    -- ==================================================
    -- 5. ASSIGNED AGENT NOTIFICATIONS
    -- ==================================================

    IF NEW.assigned_to IS NOT NULL
       AND NEW.assigned_to IS DISTINCT FROM v_actor
       AND (
           v_event_type = 'created'
           OR v_assignment_changed
           OR NEW.status IN (
               'requested',
               'proposed',
               'confirmed',
               'cancelled'
           )
       )
       AND EXISTS (
           SELECT 1
           FROM public.profiles p
           JOIN public.agents a
               ON a.profile_id = p.id
           WHERE p.id = NEW.assigned_to
             AND p.role = 'agent'
             AND p.is_active
       )
    THEN

        INSERT INTO public.system_notifications (
            user_id,
            title,
            body
        )
        VALUES (
            NEW.assigned_to,
            v_title,
            v_body
        );

        IF EXISTS (
            SELECT 1
            FROM auth.users u
            WHERE u.id = NEW.assigned_to
              AND u.email IS NOT NULL
              AND u.email_confirmed_at IS NOT NULL
        )
        THEN

            INSERT INTO public.viewing_email_notifications (
                event_id,
                recipient_kind,
                recipient_user_id,
                subject,
                payload
            )
            VALUES (
                v_event_id,
                'agent',
                NEW.assigned_to,
                v_title,
                v_body
            );

        END IF;

    END IF;


    -- ==================================================
    -- 6. ADMINISTRATOR NOTIFICATIONS
    -- ==================================================

    -- Initial request emails already use the existing
    -- enquiry email queue. Do not duplicate those emails.

    IF v_customer_action
       AND v_event_type = 'status_changed'
       AND NEW.status IN ('confirmed', 'cancelled')
    THEN

        INSERT INTO public.viewing_email_notifications (
            event_id,
            recipient_kind,
            recipient_user_id,
            subject,
            payload
        )
        VALUES (
            v_event_id,
            'admin',
            NULL,
            v_title,
            v_body
        );

        INSERT INTO public.system_notifications (
            user_id,
            title,
            body
        )
        SELECT
            p.id,
            v_title,
            v_body
        FROM public.profiles p
        WHERE p.role = 'admin'
          AND p.is_active;

    END IF;

    RETURN NEW;

END;
$function$;


REVOKE ALL ON FUNCTION
public.record_viewing_appointment_event()
FROM PUBLIC, anon, authenticated, service_role;


CREATE TRIGGER record_viewing_appointment_event

AFTER INSERT OR UPDATE
ON public.viewing_appointments

FOR EACH ROW

EXECUTE FUNCTION
public.record_viewing_appointment_event();


COMMIT;
