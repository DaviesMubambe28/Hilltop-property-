BEGIN;

CREATE FUNCTION public.agent_list_viewing_appointments()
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
    IF auth.role() IS DISTINCT FROM 'authenticated'
       OR v_user IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.profiles p
           JOIN public.agents ag
               ON ag.profile_id = p.id
           WHERE p.id = v_user
             AND p.role = 'agent'
             AND p.is_active
       )
    THEN
        RAISE EXCEPTION 'Active agent access required'
            USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(
        jsonb_agg(
            jsonb_build_object(
                'id', a.id,
                'property_reference', p.reference,
                'property_title', p.title,
                'name', a.name,
                'email', a.email,
                'phone', a.phone,
                'mode', a.mode,
                'status', a.status,
                'preferred_start', a.preferred_start,
                'proposed_start', a.proposed_start,
                'duration_minutes', a.duration_minutes,
                'updated_at', a.updated_at
            )
            ORDER BY a.preferred_start, a.id
        ),
        '[]'::jsonb
    )
    INTO v_result
    FROM public.viewing_appointments a
    LEFT JOIN public.properties p
        ON p.id = a.property_id
    WHERE a.assigned_to = v_user;

    RETURN v_result;
END;
$function$;


CREATE FUNCTION public.agent_update_viewing_appointment(
    p_appointment_id uuid,
    p_status public.appointment_status,
    p_proposed_start timestamptz,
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
BEGIN
    -- Verify active agent identity.
    IF auth.role() IS DISTINCT FROM 'authenticated'
       OR v_user IS NULL
       OR NOT EXISTS (
           SELECT 1
           FROM public.profiles p
           JOIN public.agents ag
               ON ag.profile_id = p.id
           WHERE p.id = v_user
             AND p.role = 'agent'
             AND p.is_active
       )
    THEN
        RAISE EXCEPTION 'Active agent access required'
            USING ERRCODE = '42501';
    END IF;

    IF p_appointment_id IS NULL
       OR p_status IS NULL
       OR p_expected_updated_at IS NULL THEN
        RAISE EXCEPTION 'Invalid appointment details'
            USING ERRCODE = '22023';
    END IF;

    -- Lock only an appointment assigned to this agent.
    SELECT a.*
    INTO v_old
    FROM public.viewing_appointments a
    WHERE a.id = p_appointment_id
      AND a.assigned_to = v_user
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment unavailable or access denied'
            USING ERRCODE = '42501';
    END IF;

    -- Reject stale updates.
    IF v_old.updated_at IS DISTINCT FROM
       p_expected_updated_at THEN
        RAISE EXCEPTION
            'Appointment has changed. Refresh and try again.'
            USING ERRCODE = '40001';
    END IF;

    -- Do not write unnecessary changes.
    IF v_old.status = p_status
       AND v_old.proposed_start
           IS NOT DISTINCT FROM p_proposed_start
    THEN
        RETURN jsonb_build_object(
            'id', v_old.id,
            'status', v_old.status,
            'proposed_start', v_old.proposed_start,
            'updated_at', v_old.updated_at
        );
    END IF;

    IF v_old.status IN (
        'cancelled', 'completed', 'rejected'
    ) THEN
        RAISE EXCEPTION 'Closed appointments cannot be modified'
            USING ERRCODE = '23514';
    END IF;

    IF p_proposed_start IS NOT NULL
       AND NOT isfinite(p_proposed_start) THEN
        RAISE EXCEPTION 'Invalid proposed viewing time'
            USING ERRCODE = '22023';
    END IF;

    IF p_status = 'proposed'
       AND p_proposed_start IS NULL THEN
        RAISE EXCEPTION 'Provide an alternative viewing time'
            USING ERRCODE = '22023';
    END IF;

    IF p_status = 'requested'
       AND p_proposed_start IS NOT NULL THEN
        RAISE EXCEPTION 'Select proposed to offer a new time'
            USING ERRCODE = '22023';
    END IF;

    IF p_status IN ('confirmed', 'proposed')
       AND coalesce(
           p_proposed_start,
           v_old.preferred_start
       ) <= clock_timestamp() THEN
        RAISE EXCEPTION 'Choose a future viewing time'
            USING ERRCODE = '22023';
    END IF;

    -- A new viewing time must first be proposed.
    IF p_status = 'confirmed'
       AND p_proposed_start
           IS DISTINCT FROM v_old.proposed_start THEN
        RAISE EXCEPTION
            'Propose the alternative time before confirming'
            USING ERRCODE = '23514';
    END IF;

    -- Preserve scheduled time when closing an appointment.
    IF p_status IN ('cancelled', 'completed', 'rejected')
       AND p_proposed_start
           IS DISTINCT FROM v_old.proposed_start THEN
        RAISE EXCEPTION
            'Closing an appointment cannot change its time'
            USING ERRCODE = '23514';
    END IF;

    IF p_status = 'completed'
       AND coalesce(
           v_old.proposed_start,
           v_old.preferred_start
       ) > clock_timestamp() THEN
        RAISE EXCEPTION 'Cannot complete a future appointment'
            USING ERRCODE = '23514';
    END IF;

    -- Existing triggers enforce valid transitions,
    -- slot calculation and appointment history.
    -- Existing exclusion constraint prevents conflicts.
    UPDATE public.viewing_appointments a
    SET
        status = p_status,
        proposed_start = p_proposed_start
    WHERE a.id = p_appointment_id
      AND a.assigned_to = v_user
    RETURNING a.* INTO v_new;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment update not confirmed'
            USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(
        'id', v_new.id,
        'status', v_new.status,
        'proposed_start', v_new.proposed_start,
        'updated_at', v_new.updated_at
    );
END;
$function$;


REVOKE ALL ON FUNCTION
public.agent_list_viewing_appointments()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.agent_list_viewing_appointments()
TO authenticated;


REVOKE ALL ON FUNCTION
public.agent_update_viewing_appointment(
    uuid,
    public.appointment_status,
    timestamptz,
    timestamptz
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.agent_update_viewing_appointment(
    uuid,
    public.appointment_status,
    timestamptz,
    timestamptz
)
TO authenticated;

COMMIT;
