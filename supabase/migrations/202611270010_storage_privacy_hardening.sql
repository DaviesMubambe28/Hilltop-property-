begin;
drop policy if exists owner_submission_storage_read on storage.objects;
drop policy if exists owner_submission_storage_insert on storage.objects;
drop policy if exists owner_submission_storage_delete on storage.objects;
drop policy if exists owner_submission_storage_read on storage.objects;
create policy owner_submission_storage_read on storage.objects for select to authenticated
using (bucket_id='owner-submission-documents' and public.has_active_profile()
  and (public.is_admin() or exists(
    select 1 from public.property_submissions s
    where s.owner_id=auth.uid()
      and split_part(storage.objects.name,'/',1)=s.owner_id::text
      and split_part(storage.objects.name,'/',2)=s.id::text)));
drop policy if exists owner_submission_storage_insert on storage.objects;
create policy owner_submission_storage_insert on storage.objects for insert to authenticated
with check (bucket_id='owner-submission-documents' and public.has_active_profile()
  and exists(
    select 1 from public.property_submissions s
    where s.owner_id=auth.uid() and s.status='draft'
      and split_part(storage.objects.name,'/',1)=s.owner_id::text
      and split_part(storage.objects.name,'/',2)=s.id::text));
drop policy if exists owner_submission_storage_delete on storage.objects;
create policy owner_submission_storage_delete on storage.objects for delete to authenticated
using (bucket_id='owner-submission-documents' and public.has_active_profile()
  and exists(
    select 1 from public.property_submissions s
    where s.owner_id=auth.uid() and s.status='draft'
      and split_part(storage.objects.name,'/',1)=s.owner_id::text
      and split_part(storage.objects.name,'/',2)=s.id::text)
  and not exists(
    select 1 from public.property_submission_documents d
    where d.storage_path=storage.objects.name));

drop policy if exists verification_storage_staff_read on storage.objects;
drop policy if exists verification_storage_staff_insert on storage.objects;
drop policy if exists verification_storage_staff_delete on storage.objects;
drop policy if exists verification_storage_admin_read on storage.objects;
create policy verification_storage_admin_read on storage.objects for select to authenticated
using (bucket_id='verification-documents' and public.has_active_profile() and public.is_admin());
drop policy if exists verification_storage_admin_insert on storage.objects;
create policy verification_storage_admin_insert on storage.objects for insert to authenticated
with check (bucket_id='verification-documents' and public.has_active_profile() and public.is_admin());
drop policy if exists verification_storage_admin_delete on storage.objects;
create policy verification_storage_admin_delete on storage.objects for delete to authenticated
using (bucket_id='verification-documents' and public.has_active_profile() and public.is_admin());

drop policy if exists verification_staff_read on public.property_verification_requests;
drop policy if exists verification_staff_insert on public.property_verification_requests;
drop policy if exists verification_requester_cleanup on public.property_verification_requests;
drop policy if exists verification_admin_read on public.property_verification_requests;
create policy verification_admin_read on public.property_verification_requests for select to authenticated
using (public.is_admin());
drop policy if exists verification_admin_insert on public.property_verification_requests;
create policy verification_admin_insert on public.property_verification_requests for insert to authenticated
with check (public.is_admin() and requested_by=auth.uid() and status='submitted'
  and reviewer_id is null and reviewed_at is null and review_notes is null);
drop policy if exists verification_admin_update on public.property_verification_requests;
create policy verification_admin_update on public.property_verification_requests for update to authenticated
using (public.is_admin()) with check (public.is_admin());
drop policy if exists verification_admin_delete on public.property_verification_requests;
create policy verification_admin_delete on public.property_verification_requests for delete to authenticated
using (public.is_admin() and status='submitted');

drop policy if exists verification_documents_staff_read on public.property_verification_documents;
drop policy if exists verification_documents_staff_insert on public.property_verification_documents;
drop policy if exists verification_documents_admin_delete on public.property_verification_documents;
drop policy if exists verification_documents_admin_read on public.property_verification_documents;
create policy verification_documents_admin_read on public.property_verification_documents for select to authenticated
using (public.is_admin());
drop policy if exists verification_documents_admin_insert on public.property_verification_documents;
create policy verification_documents_admin_insert on public.property_verification_documents for insert to authenticated
with check (public.is_admin() and uploaded_by=auth.uid());
drop policy if exists verification_documents_admin_delete on public.property_verification_documents;
create policy verification_documents_admin_delete on public.property_verification_documents for delete to authenticated
using (public.is_admin());
commit;
