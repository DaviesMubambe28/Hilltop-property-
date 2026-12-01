BEGIN;

CREATE FUNCTION public.customer_list_viewing_appointments()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user uuid := auth.uid();
    v_result jsonb;
BEGIN
    -- Require an active customer account.
    IF auth.role() IS DISTINCT FROM 'authenticated'
       OR v_user IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.profiles p
           WHERE p.id = v_user
             AND p.role = 'customer'
             AND p.is_active
       )
    THEN
        RAISE EXCEPTION 'Active customer access required'
            USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'id', a.id,
                'property_reference', p.reference,
                'property_title', p.title,
                'mode', a.mode,
                'status', a.status,
                'preferred_start', a.preferred_start,
                'proposed_start', a.proposed_start,
                'duration_minutes', a.duration_minutes,
                'updated_at', a.updated_at,
                'status_history', (
                    SELECT coalesce(
                        jsonb_agg(
                            jsonb_build_object(
                                'old_status', h.old_status,
                                'new_status', h.new_status,
                                'created_at', h.created_at
                            )
                            ORDER BY h.created_at, h.id
                        ),
                        '[]'::jsonb
                    )
                    FROM public.appointment_status_history h
                    WHERE h.appointment_id = a.id
                )
            )
            ORDER BY a.created_at DESC, a.id
        ),
        '[]'::jsonb
    )
    INTO v_result
    FROM public.viewing_appointments a
    LEFT JOIN public.properties p
        ON p.id = a.property_id
    WHERE a.customer_id = v_user;

    RETURN v_result;
END;
$function$;


CREATE FUNCTION public.customer_manage_viewing_appointment(
    p_appointment_id uuid,
    p_action text,
    p_expected_updated_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_user uuid := auth.uid();
    v_old public.viewing_appointments%ROWTYPE;
    v_new public.viewing_appointments%ROWTYPE;
    v_status public.appointment_status;
BEGIN
    -- Verify the authenticated customer.
    IF auth.role() IS DISTINCT FROM 'authenticated'
       OR v_user IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.profiles p
           WHERE p.id = v_user
             AND p.role = 'customer'
             AND p.is_active
       )
    THEN
        RAISE EXCEPTION 'Active customer access required'
            USING ERRCODE = '42501';
    END IF;

    IF p_appointment_id IS NULL
       OR p_expected_updated_at IS NULL
       OR p_action IS NULL
       OR p_action NOT IN ('accept', 'cancel')
    THEN
        RAISE EXCEPTION 'Invalid appointment action'
            USING ERRCODE = '22023';
    END IF;

    -- Lock only appointments owned by this customer.
    SELECT a.*
    INTO v_old
    FROM public.viewing_appointments a
    WHERE a.id = p_appointment_id
      AND a.customer_id = v_user
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Appointment unavailable or access denied'
            USING ERRCODE = '42501';
    END IF;

    -- Prevent accepting an outdated appointment proposal.
    IF v_old.updated_at IS DISTINCT FROM
       p_expected_updated_at THEN
        RAISE EXCEPTION
            'Appointment has changed. Refresh and try again.'
            USING ERRCODE = '40001';
    END IF;

    IF v_old.status IN (
        'cancelled', 'completed', 'rejected'
    ) THEN
        RAISE EXCEPTION
            'Closed appointments cannot be modified'
            USING ERRCODE = '23514';
    END IF;

    IF p_action = 'accept' THEN

        IF v_old.status <> 'proposed' THEN
            RAISE EXCEPTION
                'There is no alternative viewing to accept'
                USING ERRCODE = '23514';
        END IF;

        IF v_old.proposed_start IS NULL
           OR NOT isfinite(v_old.proposed_start)
           OR v_old.proposed_start <= clock_timestamp()
        THEN
            RAISE EXCEPTION
                'This proposed viewing time is no longer available'
                USING ERRCODE = '22023';
        END IF;

        IF v_old.assigned_to IS NULL THEN
            RAISE EXCEPTION
                'Hilltop must assign an agent before confirmation'
                USING ERRCODE = '23514';
        END IF;

        v_status := 'confirmed';

    ELSIF p_action = 'cancel' THEN

        IF v_old.status NOT IN (
            'requested', 'proposed', 'confirmed'
        ) THEN
            RAISE EXCEPTION
                'This appointment cannot be cancelled'
                USING ERRCODE = '23514';
        END IF;

        v_status := 'cancelled';

    END IF;

    -- Only the status may be changed by the customer.
    -- Existing triggers validate the transition and assignee.
    -- Existing exclusion constraint prevents double booking.
    UPDATE public.viewing_appointments a
    SET status = v_status
    WHERE a.id = p_appointment_id
      AND a.customer_id = v_user
    RETURNING a.* INTO v_new;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Appointment update could not be confirmed'
            USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(
        'id', v_new.id,
        'status', v_new.status,
        'preferred_start', v_new.preferred_start,
        'proposed_start', v_new.proposed_start,
        'updated_at', v_new.updated_at
    );
END;
$function$;


REVOKE ALL ON FUNCTION
public.customer_list_viewing_appointments()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.customer_list_viewing_appointments()
TO authenticated;


REVOKE ALL ON FUNCTION
public.customer_manage_viewing_appointment(
    uuid,
    text,
    timestamptz
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.customer_manage_viewing_appointment(
    uuid,
    text,
    timestamptz
)
TO authenticated;

COMMIT;
