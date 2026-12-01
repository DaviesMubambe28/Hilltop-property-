BEGIN;

CREATE FUNCTION public.admin_update_viewing_appointment(
    p_appointment_id uuid,
    p_status public.appointment_status,
    p_assigned_to uuid,
    p_proposed_start timestamptz,
    p_expected_updated_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    v_old public.viewing_appointments%ROWTYPE;
    v_new public.viewing_appointments%ROWTYPE;
BEGIN
    -- Only active administrators may use this RPC.
    IF auth.role() IS DISTINCT FROM 'authenticated'
       OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator access required'
            USING ERRCODE = '42501';
    END IF;

    IF p_appointment_id IS NULL
       OR p_status IS NULL
       OR p_expected_updated_at IS NULL THEN
        RAISE EXCEPTION 'Invalid appointment details'
            USING ERRCODE = '22023';
    END IF;

    SELECT a.*
    INTO v_old
    FROM public.viewing_appointments a
    WHERE a.id = p_appointment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment not found'
            USING ERRCODE = 'P0002';
    END IF;

    -- Prevent overwriting another administrator's changes.
    IF v_old.updated_at IS DISTINCT FROM
       p_expected_updated_at THEN
        RAISE EXCEPTION
            'Appointment has changed. Refresh and try again.'
            USING ERRCODE = '40001';
    END IF;

    -- Return unchanged appointments without modifying them.
    IF v_old.status = p_status
       AND v_old.assigned_to IS NOT DISTINCT FROM p_assigned_to
       AND v_old.proposed_start IS NOT DISTINCT FROM p_proposed_start
    THEN
        RETURN jsonb_build_object(
            'id', v_old.id,
            'status', v_old.status,
            'assigned_to', v_old.assigned_to,
            'proposed_start', v_old.proposed_start,
            'updated_at', v_old.updated_at
        );
    END IF;

    -- Closed appointments cannot be modified.
    IF v_old.status IN (
        'rejected', 'cancelled', 'completed'
    ) THEN
        RAISE EXCEPTION 'Closed appointments cannot be modified'
            USING ERRCODE = '23514';
    END IF;

    -- Validate eligible assignees.
    IF p_assigned_to IS NOT NULL
       AND p_status IN ('requested', 'proposed', 'confirmed')
       AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = p_assigned_to
          AND p.is_active
          AND (
            p.role = 'admin'
            OR (
                p.role = 'agent'
                AND EXISTS (
                    SELECT 1
                    FROM public.agents a
                    WHERE a.profile_id = p.id
                )
            )
          )
    ) THEN
        RAISE EXCEPTION 'Choose an eligible active assignee'
            USING ERRCODE = '23514';
    END IF;

    IF p_status = 'confirmed'
       AND p_assigned_to IS NULL THEN
        RAISE EXCEPTION 'Assign an agent before confirming'
            USING ERRCODE = '23514';
    END IF;

    IF p_status = 'proposed'
       AND p_proposed_start IS NULL THEN
        RAISE EXCEPTION 'Provide an alternative viewing time'
            USING ERRCODE = '22023';
    END IF;

    IF p_status = 'requested'
       AND p_proposed_start IS NOT NULL THEN
        RAISE EXCEPTION 'Select proposed to offer an alternative time'
            USING ERRCODE = '22023';
    END IF;

    IF p_proposed_start IS NOT NULL
       AND NOT isfinite(p_proposed_start) THEN
        RAISE EXCEPTION 'Invalid proposed viewing time'
            USING ERRCODE = '22023';
    END IF;

    IF p_status IN ('proposed', 'confirmed')
       AND coalesce(
           p_proposed_start,
           v_old.preferred_start
       ) <= clock_timestamp() THEN
        RAISE EXCEPTION 'Choose a future viewing time'
            USING ERRCODE = '22023';
    END IF;

    -- Rescheduling a confirmed appointment requires
    -- returning it to proposed status first.
    IF v_old.status = 'confirmed'
       AND p_status = 'confirmed'
       AND p_proposed_start IS DISTINCT FROM v_old.proposed_start
    THEN
        RAISE EXCEPTION 'Propose the new time before confirming'
            USING ERRCODE = '23514';
    END IF;

    IF v_old.status = 'proposed'
       AND p_status = 'confirmed'
       AND p_proposed_start IS DISTINCT FROM v_old.proposed_start
    THEN
        RAISE EXCEPTION 'Confirm the existing proposed time'
            USING ERRCODE = '23514';
    END IF;

    IF p_status IN ('rejected', 'cancelled', 'completed')
       AND (
           p_assigned_to IS DISTINCT FROM v_old.assigned_to
           OR p_proposed_start IS DISTINCT FROM v_old.proposed_start
       )
    THEN
        RAISE EXCEPTION 'Closing an appointment cannot change its assignment or time'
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

    -- Existing triggers enforce transitions and history.
    -- Existing exclusion constraint prevents double booking.
    UPDATE public.viewing_appointments a
    SET
        status = p_status,
        assigned_to = p_assigned_to,
        proposed_start = p_proposed_start
    WHERE a.id = p_appointment_id
    RETURNING a.* INTO v_new;

    RETURN jsonb_build_object(
        'id', v_new.id,
        'status', v_new.status,
        'assigned_to', v_new.assigned_to,
        'proposed_start', v_new.proposed_start,
        'updated_at', v_new.updated_at
    );
END;
$function$;

REVOKE ALL ON FUNCTION
public.admin_update_viewing_appointment(
    uuid,
    public.appointment_status,
    uuid,
    timestamptz,
    timestamptz
)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
public.admin_update_viewing_appointment(
    uuid,
    public.appointment_status,
    uuid,
    timestamptz,
    timestamptz
)
TO authenticated;

COMMIT;
