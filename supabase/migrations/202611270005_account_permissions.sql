begin;
revoke update on public.system_notifications from public,anon,authenticated;
revoke update (id,user_id,title,body,read_at,created_at) on public.system_notifications from public,anon,authenticated;
grant select on public.system_notifications to authenticated;
grant update (read_at) on public.system_notifications to authenticated;
drop policy if exists notifications_owner_update on public.system_notifications;
create policy notifications_owner_update on public.system_notifications for update to authenticated
using (user_id=auth.uid() and public.has_active_profile())
with check (user_id=auth.uid() and public.has_active_profile());

do $$ declare t text; begin
  foreach t in array array[
    'saved_properties','saved_searches','system_notifications','property_alert_matches',
    'property_submissions','property_submission_documents','property_ownerships',
    'leases','maintenance_requests','property_offers','transaction_milestones',
    'property_service_requests','enquiries','enquiry_notes','follow_ups',
    'viewing_appointments','appointment_status_history','property_verification_requests',
    'property_verification_documents','property_verification_history','audit_logs'
  ] loop
    execute format('drop policy if exists active_profile_required on public.%I',t);
    execute format('create policy active_profile_required on public.%I as restrictive for all to authenticated using (public.has_active_profile()) with check (public.has_active_profile())',t);
  end loop;
end $$;
commit;
