begin;
update storage.buckets set public=false where id='property-media';

drop policy if exists property_media_public_read on storage.objects;
drop policy if exists property_media_authorised_insert on storage.objects;
drop policy if exists property_media_authorised_update on storage.objects;
drop policy if exists property_media_authorised_delete on storage.objects;

create policy property_media_published_read on storage.objects for select to anon,authenticated
using (bucket_id='property-media' and exists(
  select 1 from public.property_images i join public.properties p on p.id=i.property_id
  where i.storage_path=storage.objects.name and split_part(storage.objects.name,'/',1)=p.id::text
    and p.status='published' and p.review_status='published' and p.is_available));

create policy property_media_staff_read on storage.objects for select to authenticated
using (bucket_id='property-media' and exists(
  select 1 from public.properties p where p.id::text=split_part(storage.objects.name,'/',1)
    and (public.is_admin() or public.is_staff() or (public.is_agent() and p.created_by=auth.uid()))));

create policy property_media_draft_insert on storage.objects for insert to authenticated
with check (bucket_id='property-media' and exists(
  select 1 from public.properties p where p.id::text=split_part(storage.objects.name,'/',1)
    and p.status='draft' and p.review_status in ('draft','changes_requested')
    and (public.is_admin() or (public.is_agent() and p.created_by=auth.uid()))));

create policy property_media_draft_cleanup on storage.objects for delete to authenticated
using (bucket_id='property-media' and not exists(
  select 1 from public.property_images i where i.storage_path=storage.objects.name
) and exists(select 1 from public.properties p where p.id::text=split_part(storage.objects.name,'/',1)
    and p.status='draft' and p.review_status in ('draft','changes_requested')
    and (public.is_admin() or (public.is_agent() and p.created_by=auth.uid()))));
commit;
