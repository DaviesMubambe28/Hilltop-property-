-- Phase A: atomic viewing request, CRM enquiry and administrator outbox.
-- No changes to existing RLS, table grants, notification worker or Cron.
BEGIN;
CREATE OR REPLACE FUNCTION public.submit_viewing_with_notification(
  p_property_id uuid, p_customer_id uuid, p_name text, p_email text,
  p_phone text, p_preferred_start timestamptz, p_mode text,
  p_idempotency_key uuid
) RETURNS TABLE(id uuid, status public.appointment_status, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  v_appointment public.viewing_appointments%ROWTYPE;
  v_property public.properties%ROWTYPE;
  v_assignee uuid;
  v_enquiry_id uuid;
  v_name text := trim(p_name);
  v_email text := lower(trim(p_email));
  v_phone text := nullif(trim(coalesce(p_phone,'')), '');
  v_message text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service role required' USING ERRCODE = '42501';
  END IF;
  IF p_property_id IS NULL OR p_idempotency_key IS NULL
    OR v_name IS NULL OR char_length(v_name) NOT BETWEEN 2 AND 120
    OR v_email IS NULL OR char_length(v_email) > 254
    OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    OR char_length(v_phone) > 30
    OR p_mode IS NULL OR p_mode NOT IN ('physical','virtual')
    OR p_preferred_start IS NULL OR NOT isfinite(p_preferred_start) THEN
    RAISE EXCEPTION 'invalid viewing details' USING ERRCODE = '22023';
  END IF;
  -- Serialize concurrent retries of the same submission key.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotency_key::text, 0));
  SELECT a.* INTO v_appointment FROM public.viewing_appointments a
    WHERE a.idempotency_key = p_idempotency_key FOR UPDATE;
  IF FOUND THEN
    IF v_appointment.property_id IS DISTINCT FROM p_property_id
      OR v_appointment.customer_id IS DISTINCT FROM p_customer_id
      OR v_appointment.name IS DISTINCT FROM v_name
      OR lower(v_appointment.email::text) IS DISTINCT FROM v_email
      OR v_appointment.phone IS DISTINCT FROM v_phone
      OR v_appointment.preferred_start IS DISTINCT FROM p_preferred_start
      OR v_appointment.mode::text IS DISTINCT FROM p_mode THEN
      RAISE EXCEPTION 'conflicting viewing submission key' USING ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT v_appointment.id, v_appointment.status, false;
    RETURN;
  END IF;
  IF p_preferred_start <= clock_timestamp() + interval '30 minutes' THEN
    RAISE EXCEPTION 'choose a future viewing time' USING ERRCODE = '22023';
  END IF;
  IF p_customer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id=p_customer_id AND p.is_active
  ) THEN
    RAISE EXCEPTION 'active profile required' USING ERRCODE = '42501';
  END IF;
  SELECT p.* INTO v_property FROM public.properties p
    WHERE p.id=p_property_id AND p.status='published' AND p.is_available
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'property unavailable for viewing' USING ERRCODE = '22023';
  END IF;
  SELECT pr.id INTO v_assignee FROM public.agents a
    JOIN public.profiles pr ON pr.id=a.profile_id
    WHERE a.id=v_property.agent_id AND pr.is_active AND pr.role='agent';
  -- The original appointment triggers maintain its slot and initial history.
  INSERT INTO public.viewing_appointments(
    property_id,customer_id,assigned_to,name,email,phone,mode,
    preferred_start,consent,idempotency_key
  ) VALUES (
    p_property_id,p_customer_id,v_assignee,v_name,v_email,v_phone,
    p_mode::public.viewing_mode,p_preferred_start,true,p_idempotency_key
  ) RETURNING * INTO v_appointment;
  v_message := concat('Viewing appointment: ',v_appointment.id::text,
    E'\nProperty: ',v_property.reference,' — ',v_property.title,
    E'\nMode: ',p_mode,E'\nPreferred time (Africa/Lusaka): ',
    to_char(p_preferred_start AT TIME ZONE 'Africa/Lusaka','YYYY-MM-DD HH24:MI'),
    E'\nStatus: requested');
  -- A viewing also creates a CRM lead; the shared submission key links it.
  -- If that key is already used by another enquiry, the whole transaction fails.
  INSERT INTO public.enquiries(type,property_id,customer_id,assigned_to,
    name,email,phone,message,preferred_date,consent,idempotency_key,source)
  VALUES ('viewing',p_property_id,p_customer_id,v_assignee,
    v_name,v_email,v_phone,v_message,p_preferred_start,true,p_idempotency_key,'website')
  RETURNING enquiries.id INTO v_enquiry_id;
  INSERT INTO public.enquiry_email_notifications(
    enquiry_id,notification_type,recipient,reply_to,subject,payload,
    status,next_attempt_at,provider_idempotency_key
  ) VALUES (v_enquiry_id,'viewing','admin@hilltopproperties.co.zm',v_email,
    'New Hilltop property viewing request',
    concat('Enquiry reference: ',v_enquiry_id::text,E'\n',v_message,
      E'\n\nName: ',v_name,E'\nEmail: ',v_email,E'\nPhone: ',coalesce(v_phone,'Not supplied')),
    'pending',now(),'hilltop-enquiry-'||v_enquiry_id::text);
  RETURN QUERY SELECT v_appointment.id,v_appointment.status,true;
END;
$fn$;
REVOKE ALL ON FUNCTION public.submit_viewing_with_notification(uuid,uuid,text,text,text,timestamptz,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_viewing_with_notification(uuid,uuid,text,text,text,timestamptz,text,uuid) TO service_role;
COMMIT;
