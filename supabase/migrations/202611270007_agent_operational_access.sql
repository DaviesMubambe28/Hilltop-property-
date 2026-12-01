begin;
grant select on public.enquiries to authenticated;
drop policy if exists enquiries_agent_assigned_read on public.enquiries;
create policy enquiries_agent_assigned_read on public.enquiries for select to authenticated
using (public.is_agent() and assigned_to=auth.uid());

grant select on public.property_amenities to authenticated;
drop policy if exists property_amenities_agent_read on public.property_amenities;
create policy property_amenities_agent_read on public.property_amenities for select to authenticated
using (public.is_agent() and exists(select 1 from public.properties p
  where p.id=property_id and p.created_by=auth.uid()));

create or replace function public.finalize_property_draft(
  p_property_id uuid, p_expected_updated_at timestamptz,
  p_amenities uuid[], p_images jsonb, p_submit boolean
) returns table(saved_property_id uuid, version timestamptz, review_state text)
language plpgsql security definer set search_path='' as $$
declare
  target public.properties;
  photo jsonb;
  n integer;
  primary_count integer;
  photo_index integer:=0;
  path text;
begin
  if p_property_id is null or p_expected_updated_at is null or p_submit is null
    or p_images is null or jsonb_typeof(p_images)<>'array' then
    raise exception 'invalid draft request' using errcode='22023';
  end if;
  select * into target from public.properties where id=p_property_id for update;
  if not found or not (public.is_admin() or (public.is_agent() and target.created_by=auth.uid())) then
    raise exception 'property access denied' using errcode='42501';
  end if;
  if target.status<>'draft' or target.review_status not in ('draft','changes_requested') then
    raise exception 'draft is not editable' using errcode='42501';
  end if;
  if target.updated_at is distinct from p_expected_updated_at then
    raise exception 'draft version conflict' using errcode='40001';
  end if;
  n:=jsonb_array_length(p_images);
  if n>30 or coalesce(cardinality(p_amenities),0)>100 then
    raise exception 'draft collection too large' using errcode='22023';
  end if;
  select count(*) into primary_count from jsonb_array_elements(p_images) x
    where x->'primary'='true'::jsonb;
  if n>0 and primary_count<>1 then raise exception 'one primary image required' using errcode='22023'; end if;
  if (select count(distinct x->>'path') from jsonb_array_elements(p_images) x)<>n then
    raise exception 'duplicate or missing photograph path' using errcode='22023';
  end if;
  for photo in select value from jsonb_array_elements(p_images) loop
    path:=photo->>'path';
    if jsonb_typeof(photo) is distinct from 'object' or path is null
      or split_part(path,'/',1)<>p_property_id::text or position('..' in path)>0
      or char_length(path)>512 or jsonb_typeof(photo->'primary') is distinct from 'boolean'
      or nullif(trim(photo->>'alt'),'') is null or char_length(photo->>'alt')>300
      or not exists(select 1 from storage.objects o where o.bucket_id='property-media' and o.name=path) then
      raise exception 'invalid photograph metadata' using errcode='22023';
    end if;
  end loop;
  if exists(select 1 from unnest(coalesce(p_amenities,array[]::uuid[])) as a(id)
    where a.id is null or not exists(select 1 from public.amenities m where m.id=a.id)) then
    raise exception 'unknown amenity' using errcode='22023';
  end if;
  delete from public.property_amenities where property_id=p_property_id;
  insert into public.property_amenities(property_id,amenity_id)
    select distinct p_property_id,id from unnest(coalesce(p_amenities,array[]::uuid[])) as a(id);
  update public.property_images set is_primary=false where property_id=p_property_id;
  delete from public.property_images i where i.property_id=p_property_id and not exists(
    select 1 from jsonb_array_elements(p_images) x where x->>'path'=i.storage_path);
  for photo in select value from jsonb_array_elements(p_images) loop
    insert into public.property_images(property_id,storage_path,alt_text,position,is_primary)
      values(p_property_id,photo->>'path',photo->>'alt',photo_index,(photo->>'primary')::boolean)
      on conflict(property_id,storage_path) do update set alt_text=excluded.alt_text,
        position=excluded.position,is_primary=excluded.is_primary;
    photo_index:=photo_index+1;
  end loop;
  update public.properties p set review_status=case when p_submit then 'submitted' else p.review_status end
    where p.id=p_property_id returning * into target;
  return query select target.id,target.updated_at,target.review_status;
end $$;
revoke all on function public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean) from public,anon,authenticated;
grant execute on function public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean) to authenticated;

revoke insert,update,delete,truncate on public.property_images,public.property_amenities from public,anon,authenticated;
grant select on public.property_images,public.property_amenities to authenticated;
commit;
