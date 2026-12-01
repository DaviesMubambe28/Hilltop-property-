BEGIN;

-- Keep existing customer intake, email queues and agent read policies intact.
-- This first CRM slice exposes only administrator mutations.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('enquiries','enquiry_notes','follow_ups') AND NOT c.relrowsecurity
  ) THEN RAISE EXCEPTION 'CRM row security must remain enabled'; END IF;
END $$;

-- Embedded note reads currently have no SELECT grant. The restrictive policy
-- prevents the existing broad editor policy from expanding access on grant.
CREATE POLICY enquiry_notes_admin_read_only ON public.enquiry_notes
  AS RESTRICTIVE FOR SELECT TO authenticated USING (public.is_admin());
GRANT SELECT ON public.enquiry_notes TO authenticated;

CREATE FUNCTION public.admin_update_enquiry(
  p_enquiry_id uuid, p_expected_updated_at timestamptz, p_changes jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v public.enquiries%ROWTYPE;
  v_status public.enquiry_status;
  v_assignee uuid;
  v_branch uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';
  END IF;
  IF p_enquiry_id IS NULL OR p_expected_updated_at IS NULL OR p_changes IS NULL
     OR jsonb_typeof(p_changes) IS DISTINCT FROM 'object' OR p_changes='{}'::jsonb THEN
    RAISE EXCEPTION 'invalid enquiry update' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_changes) AS k(key)
             WHERE k.key NOT IN ('status','assigned_to','branch_id')) THEN
    RAISE EXCEPTION 'unsupported enquiry field' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v FROM public.enquiries WHERE id=p_enquiry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'enquiry not found' USING ERRCODE='P0002'; END IF;
  IF v.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'enquiry version conflict' USING ERRCODE='40001';
  END IF;
  v_status:=v.status; v_assignee:=v.assigned_to; v_branch:=v.branch_id;
  IF p_changes ? 'status' THEN
    IF jsonb_typeof(p_changes->'status') IS DISTINCT FROM 'string'
       OR p_changes->>'status' NOT IN ('new','contacted','qualified','closed','spam') THEN
      RAISE EXCEPTION 'invalid enquiry status' USING ERRCODE='22023';
    END IF;
    v_status:=(p_changes->>'status')::public.enquiry_status;
  END IF;
  IF p_changes ? 'assigned_to' THEN
    IF jsonb_typeof(p_changes->'assigned_to') NOT IN ('string','null') THEN
      RAISE EXCEPTION 'invalid staff assignment' USING ERRCODE='22023';
    END IF;
    v_assignee:=(p_changes->>'assigned_to')::uuid;
    IF v_assignee IS NOT NULL THEN
      PERFORM 1 FROM public.profiles p WHERE p.id=v_assignee AND p.is_active
        AND p.role IN ('admin','editor','agent')
        AND (p.role<>'agent' OR EXISTS (SELECT 1 FROM public.agents a WHERE a.profile_id=p.id))
        FOR SHARE OF p;
      IF NOT FOUND THEN RAISE EXCEPTION 'assign an active eligible staff member' USING ERRCODE='22023'; END IF;
    END IF;
  END IF;
  IF p_changes ? 'branch_id' THEN
    IF jsonb_typeof(p_changes->'branch_id') NOT IN ('string','null') THEN
      RAISE EXCEPTION 'invalid branch' USING ERRCODE='22023';
    END IF;
    v_branch:=(p_changes->>'branch_id')::uuid;
    IF v_branch IS NOT NULL THEN
      PERFORM 1 FROM public.branches b WHERE b.id=v_branch AND b.is_active FOR SHARE OF b;
      IF NOT FOUND THEN RAISE EXCEPTION 'choose an active branch' USING ERRCODE='22023'; END IF;
    END IF;
  END IF;
  IF (v.status,v.assigned_to,v.branch_id) IS DISTINCT FROM (v_status,v_assignee,v_branch) THEN
    UPDATE public.enquiries SET status=v_status,assigned_to=v_assignee,branch_id=v_branch
      WHERE id=p_enquiry_id RETURNING * INTO v;
  END IF;
  RETURN jsonb_build_object('id',v.id,'status',v.status,'assigned_to',v.assigned_to,'branch_id',v.branch_id,'updated_at',v.updated_at);
END $$;

CREATE FUNCTION public.admin_add_enquiry_note(p_enquiry_id uuid,p_request_id uuid,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v public.enquiry_notes%ROWTYPE; v_body text:=btrim(p_body);
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';
  END IF;
  IF p_enquiry_id IS NULL OR p_request_id IS NULL OR v_body IS NULL OR char_length(v_body) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'invalid internal note' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.enquiries WHERE id=p_enquiry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'enquiry not found' USING ERRCODE='P0002'; END IF;
  INSERT INTO public.enquiry_notes(id,enquiry_id,author_id,body,is_internal)
    VALUES(p_request_id,p_enquiry_id,auth.uid(),v_body,true) ON CONFLICT(id) DO NOTHING;
  SELECT * INTO v FROM public.enquiry_notes WHERE id=p_request_id;
  IF NOT FOUND OR v.enquiry_id IS DISTINCT FROM p_enquiry_id OR v.author_id IS DISTINCT FROM auth.uid()
    OR v.body IS DISTINCT FROM v_body OR v.is_internal IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'note request conflicts with an existing record' USING ERRCODE='23505';
  END IF;
  RETURN jsonb_build_object('id',v.id,'enquiry_id',v.enquiry_id,'author_id',v.author_id,'body',v.body,'is_internal',v.is_internal,'created_at',v.created_at);
END $$;

CREATE FUNCTION public.admin_add_enquiry_follow_up(p_enquiry_id uuid,p_request_id uuid,p_due_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v public.follow_ups%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';
  END IF;
  IF p_enquiry_id IS NULL OR p_request_id IS NULL OR p_due_at IS NULL OR NOT isfinite(p_due_at) THEN
    RAISE EXCEPTION 'invalid follow-up request' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.enquiries WHERE id=p_enquiry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'enquiry not found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v FROM public.follow_ups WHERE id=p_request_id;
  IF NOT FOUND THEN
    IF p_due_at<=clock_timestamp() THEN RAISE EXCEPTION 'choose a future follow-up time' USING ERRCODE='22023'; END IF;
    INSERT INTO public.follow_ups(id,enquiry_id,staff_id,due_at)
      VALUES(p_request_id,p_enquiry_id,auth.uid(),p_due_at) ON CONFLICT(id) DO NOTHING;
    SELECT * INTO v FROM public.follow_ups WHERE id=p_request_id;
  END IF;
  IF NOT FOUND OR v.enquiry_id IS DISTINCT FROM p_enquiry_id OR v.staff_id IS DISTINCT FROM auth.uid()
     OR v.due_at IS DISTINCT FROM p_due_at THEN
    RAISE EXCEPTION 'follow-up request conflicts with an existing record' USING ERRCODE='23505';
  END IF;
  RETURN jsonb_build_object('id',v.id,'enquiry_id',v.enquiry_id,'staff_id',v.staff_id,'due_at',v.due_at,'completed_at',v.completed_at,'outcome',v.outcome);
END $$;

CREATE FUNCTION public.admin_complete_enquiry_follow_up(p_enquiry_id uuid,p_follow_up_id uuid,p_outcome text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v public.follow_ups%ROWTYPE; v_outcome text:=btrim(p_outcome);
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'administrator required' USING ERRCODE='42501';
  END IF;
  IF p_enquiry_id IS NULL OR p_follow_up_id IS NULL OR v_outcome IS NULL OR char_length(v_outcome) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'invalid follow-up completion' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.enquiries WHERE id=p_enquiry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'enquiry not found' USING ERRCODE='P0002'; END IF;
  SELECT * INTO v FROM public.follow_ups WHERE id=p_follow_up_id AND enquiry_id=p_enquiry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'follow-up not found' USING ERRCODE='P0002'; END IF;
  IF v.completed_at IS NULL THEN
    UPDATE public.follow_ups SET completed_at=clock_timestamp(),outcome=v_outcome
      WHERE id=p_follow_up_id RETURNING * INTO v;
  ELSIF v.outcome IS DISTINCT FROM v_outcome THEN
    RAISE EXCEPTION 'follow-up already completed with a different outcome' USING ERRCODE='40001';
  END IF;
  RETURN jsonb_build_object('id',v.id,'enquiry_id',v.enquiry_id,'staff_id',v.staff_id,'due_at',v.due_at,'completed_at',v.completed_at,'outcome',v.outcome);
END $$;

REVOKE ALL ON FUNCTION public.admin_update_enquiry(uuid,timestamptz,jsonb),
  public.admin_add_enquiry_note(uuid,uuid,text),public.admin_add_enquiry_follow_up(uuid,uuid,timestamptz),
  public.admin_complete_enquiry_follow_up(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_enquiry(uuid,timestamptz,jsonb),
  public.admin_add_enquiry_note(uuid,uuid,text),public.admin_add_enquiry_follow_up(uuid,uuid,timestamptz),
  public.admin_complete_enquiry_follow_up(uuid,uuid,text) TO authenticated;

COMMIT;
