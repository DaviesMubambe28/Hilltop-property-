BEGIN;

-- Create a protected schema for ownership checks.

CREATE SCHEMA hilltop_offer_security;

REVOKE ALL ON SCHEMA hilltop_offer_security
FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON SCHEMA hilltop_offer_security
TO authenticated;


-- Check ownership without exposing ownership records.

CREATE FUNCTION
hilltop_offer_security.is_current_property_owner(
    p_property_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$

    SELECT EXISTS (
        SELECT 1
        FROM public.property_ownerships o
        JOIN public.profiles p
            ON p.id = o.owner_id
        WHERE o.property_id = p_property_id
          AND o.owner_id = auth.uid()
          AND p.is_active = true
    );

$function$;


-- Restrict helper execution.

REVOKE ALL ON FUNCTION
hilltop_offer_security.is_current_property_owner(uuid)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
hilltop_offer_security.is_current_property_owner(uuid)
TO authenticated;


-- Repair offer visibility.

ALTER POLICY offers_parties_read
ON public.property_offers
TO authenticated
USING (
    buyer_id = auth.uid()
    OR public.is_staff()
    OR hilltop_offer_security.is_current_property_owner(
        property_id
    )
);


-- Repair transaction milestone visibility.

ALTER POLICY milestones_parties_read
ON public.transaction_milestones
TO authenticated
USING (
    EXISTS (
        SELECT 1
        FROM public.property_offers o
        WHERE o.id = transaction_milestones.offer_id
          AND (
              o.buyer_id = auth.uid()
              OR public.is_staff()
              OR hilltop_offer_security
                  .is_current_property_owner(o.property_id)
          )
    )
);


-- Verify that security boundaries remain intact.

DO $verification$
BEGIN

    IF has_any_column_privilege(
        'authenticated',
        'public.property_ownerships',
        'SELECT'
    ) THEN
        RAISE EXCEPTION
            'Direct ownership access must remain blocked';
    END IF;

    IF has_function_privilege(
        'anon',
        'hilltop_offer_security.is_current_property_owner(uuid)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'Anonymous execution must remain blocked';
    END IF;

    IF NOT has_function_privilege(
        'authenticated',
        'hilltop_offer_security.is_current_property_owner(uuid)',
        'EXECUTE'
    ) THEN
        RAISE EXCEPTION
            'Authenticated helper execution is missing';
    END IF;

END;
$verification$;

COMMIT;
