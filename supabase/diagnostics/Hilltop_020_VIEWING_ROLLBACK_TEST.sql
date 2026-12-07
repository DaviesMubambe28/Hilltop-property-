-- Run in the hosted SQL editor after migration 020, before deploying the function.
-- All inserted rows are rolled back inside the DO block, including email outbox rows.
DO $test$
DECLARE
  v_property uuid;
  v_expected_assignee uuid;
  v_key uuid := gen_random_uuid();
  v_time timestamptz := now() + interval '2 days';
  v_first record;
  v_repeat record;
  v_conflict boolean := false;
  v_past_rejected boolean := false;
  v_enquiry_count integer;
  v_notification_count integer;
  v_history_count integer;
  v_assignment_ok boolean;
  v_fn text := 'public.submit_viewing_with_notification(uuid,uuid,text,text,text,timestamptz,text,uuid)';
BEGIN
  IF has_function_privilege('anon',v_fn,'EXECUTE')
    OR has_function_privilege('authenticated',v_fn,'EXECUTE')
    OR NOT has_function_privilege('service_role',v_fn,'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: RPC execution permissions';
  END IF;
  SELECT p.id, pr.id INTO v_property,v_expected_assignee
  FROM public.properties p
  LEFT JOIN public.agents a ON a.id=p.agent_id
  LEFT JOIN public.profiles pr ON pr.id=a.profile_id AND pr.is_active AND pr.role='agent'
  WHERE p.status='published' AND p.is_available
  ORDER BY (pr.id IS NOT NULL) DESC,p.id LIMIT 1;
  IF v_property IS NULL THEN RAISE EXCEPTION 'FAIL: no eligible published property'; END IF;
  BEGIN
    PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
    PERFORM set_config('request.jwt.claim.role','service_role',true);
    PERFORM set_config('request.jwt.claim.sub','',true);
    SELECT * INTO v_first FROM public.submit_viewing_with_notification(
      v_property,NULL,'Hilltop rollback test','viewing-test@example.com',NULL,v_time,'physical',v_key);
    IF v_first.id IS NULL OR v_first.created IS DISTINCT FROM true OR v_first.status::text IS DISTINCT FROM 'requested' THEN
      RAISE EXCEPTION 'FAIL: new appointment result';
    END IF;
    SELECT * INTO v_repeat FROM public.submit_viewing_with_notification(
      v_property,NULL,'Hilltop rollback test','viewing-test@example.com',NULL,v_time,'physical',v_key);
    IF v_repeat.id IS DISTINCT FROM v_first.id OR v_repeat.created IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'FAIL: duplicate response';
    END IF;
    BEGIN
      PERFORM public.submit_viewing_with_notification(v_property,NULL,'Different name','viewing-test@example.com',NULL,v_time,'physical',v_key);
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      IF SQLERRM <> 'conflicting viewing submission key' THEN RAISE; END IF;
      v_conflict := true;
    END;
    IF NOT v_conflict THEN RAISE EXCEPTION 'FAIL: conflicting key accepted'; END IF;
    BEGIN
      PERFORM public.submit_viewing_with_notification(v_property,NULL,'Hilltop rollback test','viewing-test@example.com',NULL,now()-interval '1 day','virtual',gen_random_uuid());
    EXCEPTION WHEN SQLSTATE '22023' THEN v_past_rejected := true;
    END;
    IF NOT v_past_rejected THEN RAISE EXCEPTION 'FAIL: past time accepted'; END IF;
    SELECT count(*) INTO v_enquiry_count FROM public.enquiries e WHERE e.idempotency_key=v_key AND e.type='viewing';
    SELECT count(*) INTO v_notification_count FROM public.enquiry_email_notifications n JOIN public.enquiries e ON e.id=n.enquiry_id
      WHERE e.idempotency_key=v_key AND n.notification_type='viewing' AND n.status='pending' AND n.recipient='admin@hilltopproperties.co.zm';
    SELECT count(*) INTO v_history_count FROM public.appointment_status_history h WHERE h.appointment_id=v_first.id AND h.new_status='requested';
    SELECT assigned_to IS NOT DISTINCT FROM v_expected_assignee INTO v_assignment_ok FROM public.viewing_appointments WHERE id=v_first.id;
    IF v_enquiry_count<>1 OR v_notification_count<>1 OR v_history_count<>1 OR v_assignment_ok IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'FAIL: atomic enquiry, outbox, history or assignment';
    END IF;
    RAISE EXCEPTION USING ERRCODE='PZ001', MESSAGE='intentional rollback of successful test';
  EXCEPTION WHEN SQLSTATE 'PZ001' THEN
    RAISE NOTICE 'PASS: create, replay, conflict, past time rejection, assignment, CRM, outbox and history; test data rolled back.';
  END;
  IF EXISTS(SELECT 1 FROM public.viewing_appointments WHERE idempotency_key=v_key)
    OR EXISTS(SELECT 1 FROM public.enquiries WHERE idempotency_key=v_key) THEN
    RAISE EXCEPTION 'FAIL: test data was not rolled back';
  END IF;
END;
$test$;
