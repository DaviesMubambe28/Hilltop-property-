BEGIN;

-- New uploads for a currently public listing are allowed only for admins.
-- Existing public read policy still requires a committed image metadata row.
-- No UPDATE/DELETE policy is introduced; uploads must use fresh paths.
CREATE POLICY property_media_published_admin_insert
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'property-media'
  AND public.is_admin()
  AND owner_id::text = auth.uid()::text
  AND char_length(name) <= 512
  AND position('..' IN name) = 0
  AND split_part(name, '/', 2) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[A-Za-z0-9._-]+$'
  AND split_part(name, '/', 3) = ''
  AND name = split_part(name, '/', 1) || '/' || split_part(name, '/', 2)
  AND EXISTS (
    SELECT 1 FROM public.properties p
    WHERE p.id::text = split_part(objects.name, '/', 1)
      AND p.status = 'published'
      AND p.review_status = 'published'
      AND p.is_available
  )
);

CREATE FUNCTION public.admin_update_published_property(
  p_property_id uuid,
  p_expected_updated_at timestamptz,
  p_changes jsonb,
  p_amenities uuid[],
  p_images jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_old public.properties%ROWTYPE;
  v_changes public.properties%ROWTYPE;
  v_work public.properties%ROWTYPE;
  v_final record;
  v_published record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated'
     OR NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_property_id IS NULL OR p_expected_updated_at IS NULL
     OR jsonb_typeof(p_changes) IS DISTINCT FROM 'object'
     OR p_amenities IS NULL
     OR jsonb_typeof(p_images) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid published property update' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_changes) AS k(key)
    WHERE k.key NOT IN (
      'reference', 'slug', 'title', 'summary', 'description', 'listing_type',
      'property_type_id', 'location_id', 'agent_id', 'price', 'currency',
      'bedrooms', 'bathrooms', 'parking_spaces', 'floor_size', 'land_size',
      'land_unit', 'is_featured', 'show_on_homepage'
    )
  ) THEN
    RAISE EXCEPTION 'Unsupported published property field' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_images) NOT BETWEEN 1 AND 30
     OR cardinality(p_amenities) > 100 THEN
    RAISE EXCEPTION 'Invalid photograph or amenity count' USING ERRCODE = '22023';
  END IF;

  SELECT p.* INTO v_old FROM public.properties p
  WHERE p.id = p_property_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Property not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'Property version conflict' USING ERRCODE = '40001';
  END IF;
  IF v_old.status <> 'published' OR v_old.review_status <> 'published'
     OR NOT v_old.is_available THEN
    RAISE EXCEPTION 'Property is not an available published listing' USING ERRCODE = '23514';
  END IF;

  -- Preserve every unspecified field. The explicit UPDATE below is the
  -- only content-write surface; managed fields cannot be supplied by callers.
  SELECT * INTO v_changes FROM jsonb_populate_record(v_old, p_changes);
  IF v_changes.reference IS DISTINCT FROM v_old.reference
     OR v_changes.slug IS DISTINCT FROM v_old.slug THEN
    RAISE EXCEPTION 'Published property identity and URL must remain unchanged' USING ERRCODE = '22023';
  END IF;
  IF v_changes.is_featured IS NULL OR v_changes.show_on_homepage IS NULL THEN
    RAISE EXCEPTION 'Invalid homepage placement' USING ERRCODE = '22023';
  END IF;
  -- Do not silently carry a verification badge to a different property type
  -- or location. Such edits require an explicit verification workflow decision.
  IF v_old.verification_status <> 'unverified' AND (
    v_changes.property_type_id IS DISTINCT FROM v_old.property_type_id
    OR v_changes.location_id IS DISTINCT FROM v_old.location_id
  ) THEN
    RAISE EXCEPTION 'Review property verification before changing type or location' USING ERRCODE = '23514';
  END IF;

  -- Reopen without changing approved content. All intermediate states are
  -- transaction-local; the existing triggers and audit log remain enabled.
  UPDATE public.properties p SET
    review_status = 'changes_requested',
    review_feedback = 'Administrator published listing update'
  WHERE p.id = p_property_id RETURNING p.* INTO v_work;

  UPDATE public.properties p SET
    title = v_changes.title,
    summary = v_changes.summary,
    description = v_changes.description,
    listing_type = v_changes.listing_type,
    property_type_id = v_changes.property_type_id,
    location_id = v_changes.location_id,
    agent_id = v_changes.agent_id,
    price = v_changes.price,
    currency = v_changes.currency,
    bedrooms = v_changes.bedrooms,
    bathrooms = v_changes.bathrooms,
    parking_spaces = v_changes.parking_spaces,
    floor_size = v_changes.floor_size,
    land_size = v_changes.land_size,
    land_unit = v_changes.land_unit,
    is_featured = v_changes.is_featured,
    show_on_homepage = v_changes.show_on_homepage,
    review_feedback = v_old.review_feedback
  WHERE p.id = p_property_id RETURNING p.* INTO v_work;

  SELECT * INTO STRICT v_final
  FROM public.finalize_property_draft(
    p_property_id, v_work.updated_at, p_amenities, p_images, false
  );

  SELECT * INTO STRICT v_published
  FROM public.admin_publish_property(
    p_property_id, v_final.version,
    v_changes.show_on_homepage, v_changes.is_featured
  );

  IF v_published.id IS DISTINCT FROM p_property_id
     OR v_published.status IS DISTINCT FROM 'published'
     OR v_published.review_status IS DISTINCT FROM 'published'
     OR v_published.is_available IS DISTINCT FROM true
     OR v_published.published_at IS DISTINCT FROM v_old.published_at
     OR v_published.is_featured IS DISTINCT FROM v_changes.is_featured
     OR v_published.show_on_homepage IS DISTINCT FROM v_changes.show_on_homepage THEN
    RAISE EXCEPTION 'Published update could not be confirmed' USING ERRCODE = '23514';
  END IF;
  RETURN to_jsonb(v_published);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_update_published_property(uuid,timestamptz,jsonb,uuid[],jsonb)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_published_property(uuid,timestamptz,jsonb,uuid[],jsonb)
TO authenticated;

COMMIT;
