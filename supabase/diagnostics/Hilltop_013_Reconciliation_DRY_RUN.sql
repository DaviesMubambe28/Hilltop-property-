-- Hilltop Properties: migration 013 reconciliation DRY RUN ONLY.
-- Keep this file OUTSIDE supabase/migrations; do not run db push with it.
-- Migration 012 is recorded, but the three required capabilities are absent.
-- DRY RUN DEFAULT: entire transaction rolls back at the end.
-- Use SQL Editor as database administrator. Do not run in browser console.
-- This is not the installable migration. After review and backup, prepare a separate
-- canonical migration 013 and apply it through a history-aware workflow.
-- No rows, Auth accounts or Storage objects are created or deleted by this script.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $$
begin
  if not exists (select 1 from supabase_migrations.schema_migrations where version='202611270012') then
    raise exception 'Expected migration 202611270012 is not recorded; stop and reconcile history';
  end if;
  if exists (select 1 from supabase_migrations.schema_migrations where version>='202611270013') then
    raise exception 'A newer migration is recorded; stop and reconcile history';
  end if;
  if has_column_privilege('authenticated','public.properties','title','INSERT')
    or has_column_privilege('authenticated','public.properties','title','UPDATE')
    or to_regprocedure('public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)') is not null then
    raise exception 'Hosted state has changed since diagnostics; stop and reconcile before proceeding';
  end if;
  if exists (select 1 from public.properties where status='published' and review_status<>'published') then
    raise exception 'Legacy published listings must be reconciled separately';
  end if;
  if not exists (select 1 from storage.buckets where id='property-media' and not public) then
    raise exception 'Expected private property-media bucket not found';
  end if;
  if exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname in ('properties','agents','locations','property_types','amenities','property_images','property_amenities') and not c.relrowsecurity) then
    raise exception 'Expected RLS enabled on catalogue tables';
  end if;
end $$;

-- Preserve the prior read-access repair, including the review_status column
-- required by the existing private Storage SELECT policy.
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT (id,name,slug,province,parent_id,description,latitude,longitude,is_published) ON public.locations TO anon;
GRANT SELECT (id,name,slug) ON public.property_types TO anon;
GRANT SELECT (id,name,slug,icon) ON public.amenities TO anon;
GRANT SELECT (id,name,slug,title,phone,email,bio,photo_path,is_published) ON public.agents TO anon;
GRANT SELECT (id,reference,slug,title,summary,description,listing_type,status,category_id,property_type_id,location_id,agent_id,price,price_period,currency,bedrooms,bathrooms,parking_spaces,land_size,land_unit,floor_size,furnished_status,condition,verification_status,verified_at,is_available,is_featured,latitude,longitude,address,published_at,search_document,review_status) ON public.properties TO anon;
GRANT SELECT (id,property_id,storage_path,alt_text,is_primary,position) ON public.property_images TO anon;
GRANT SELECT (property_id,amenity_id) ON public.property_amenities TO anon;
GRANT SELECT ON public.locations,public.property_types,public.amenities,public.agents,public.properties,public.property_images,public.property_amenities TO authenticated;

-- Do not evaluate staff-only helper functions under the anonymous role.
ALTER POLICY properties_admin_all ON public.properties TO authenticated;
ALTER POLICY properties_agent_read ON public.properties TO authenticated;
ALTER POLICY properties_agent_insert ON public.properties TO authenticated;
ALTER POLICY properties_agent_update ON public.properties TO authenticated;
ALTER POLICY properties_editor_read ON public.properties TO authenticated;
ALTER POLICY properties_editor_update ON public.properties TO authenticated;
ALTER POLICY property_images_admin_all ON public.property_images TO authenticated;
ALTER POLICY property_images_agent_all ON public.property_images TO authenticated;
ALTER POLICY property_images_editor_all ON public.property_images TO authenticated;
ALTER POLICY property_amenities_staff_all ON public.property_amenities TO authenticated;
ALTER POLICY agents_admin_all ON public.agents TO authenticated;
ALTER POLICY agents_self_update ON public.agents TO authenticated;
ALTER POLICY locations_staff_write ON public.locations TO authenticated;
ALTER POLICY property_types_staff_write ON public.property_types TO authenticated;
ALTER POLICY amenities_staff_write ON public.amenities TO authenticated;

ALTER POLICY locations_public_read ON public.locations USING (is_published);
ALTER POLICY properties_public_read ON public.properties USING (status='published' AND review_status='published' AND is_available);
ALTER POLICY property_images_public_read ON public.property_images USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id=property_images.property_id AND p.status='published' AND p.review_status='published' AND p.is_available));
ALTER POLICY property_amenities_public_read ON public.property_amenities USING (EXISTS (SELECT 1 FROM public.properties p WHERE p.id=property_amenities.property_id AND p.status='published' AND p.review_status='published' AND p.is_available));

-- Keep draft writes disabled until replacement workflow and RPC are installed.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.properties FROM PUBLIC, anon, authenticated;

create or replace function public.can_manage_property(target public.properties)
returns boolean language sql stable security definer set search_path='' as $$
  select public.is_admin() or (public.is_agent() and target.created_by=auth.uid()
    and target.status='draft' and target.review_status in ('draft','changes_requested'))
$$;
revoke all on function public.can_manage_property(public.properties) from public,anon,authenticated;
grant execute on function public.can_manage_property(public.properties) to authenticated;

create or replace function public.valid_listing_transition(actor text, old_state text, new_state text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(case
    when old_state=new_state then actor in ('agent','editor','admin')
    when actor='agent' then old_state in ('draft','changes_requested') and new_state='submitted'
    when actor='editor' then (old_state='submitted' and new_state in ('under_review','changes_requested'))
      or (old_state='under_review' and new_state='changes_requested')
    when actor='admin' then case old_state
      when 'draft' then new_state='submitted'
      when 'submitted' then new_state in ('under_review','approved','changes_requested','rejected')
      when 'under_review' then new_state in ('approved','changes_requested','rejected')
      when 'changes_requested' then new_state in ('submitted','under_review','rejected')
      when 'approved' then new_state in ('published','changes_requested')
      when 'published' then new_state='changes_requested'
      else false end
    else false end,false)
$$;
revoke all on function public.valid_listing_transition(text,text,text) from public,anon,authenticated;
grant execute on function public.valid_listing_transition(text,text,text) to authenticated;

create or replace function public.enforce_property_review_workflow()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  actor_role text;
  changed boolean;
  content_fields constant text[] := array[
    'reference','slug','title','summary','description','listing_type','category_id',
    'property_type_id','location_id','branch_id','agent_id','price','price_period',
    'currency','bedrooms','bathrooms','parking_spaces','land_size','land_unit',
    'floor_size','latitude','longitude','address','furnished_status','condition'
  ];
  managed_fields constant text[] := array['updated_at','updated_by','search_document'];
  agent_fields constant text[] := array[
    'reference','slug','title','summary','description','listing_type','category_id',
    'property_type_id','location_id','price','price_period','currency','bedrooms',
    'bathrooms','parking_spaces','land_size','land_unit','floor_size','latitude',
    'longitude','address','furnished_status','condition','review_status'
  ];
  editor_fields constant text[] := array['title','summary','description','review_status','review_feedback'];
begin
  select role::text into actor_role from public.profiles
    where id=auth.uid() and is_active;
  if actor_role is null or actor_role not in ('agent','editor','admin') then
    raise exception 'active staff profile required' using errcode='42501';
  end if;
  if tg_op='INSERT' then
    if actor_role not in ('admin','agent') or new.status <> 'draft' or new.review_status <> 'draft' then
      raise exception 'only draft creation is permitted' using errcode='42501';
    end if;
    if actor_role='agent' and not exists (
      select 1 from public.agents where profile_id=auth.uid() and id=new.agent_id
    ) then raise exception 'own agent record required' using errcode='42501'; end if;
    if actor_role='agent' then
      select branch_id into new.branch_id from public.agents where id=new.agent_id;
    end if;
    new.created_by:=auth.uid(); new.updated_by:=auth.uid();
    new.is_available:=false; new.is_featured:=false;
    new.published_at:=null; new.submitted_at:=null;
    new.reviewed_at:=null; new.reviewed_by:=null; new.review_feedback:=null;
    new.verification_status:='unverified'; new.verified_at:=null;
    return new;
  end if;
  if new.created_by is distinct from old.created_by or new.id is distinct from old.id
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable identity' using errcode='42501';
  end if;
  if not public.valid_listing_transition(actor_role,old.review_status,new.review_status) then
    raise exception 'invalid review transition' using errcode='23514';
  end if;
  if actor_role='agent' then
    if old.created_by is distinct from auth.uid() or old.status <> 'draft'
      or old.review_status not in ('draft','changes_requested')
      or new.status <> 'draft' or new.is_available
      or (to_jsonb(new)-(agent_fields||managed_fields)) is distinct from
         (to_jsonb(old)-(agent_fields||managed_fields)) then
      raise exception 'agent scope exceeded' using errcode='42501';
    end if;
  elsif actor_role='editor' then
    if old.status <> 'draft' or old.review_status not in ('submitted','under_review')
      or (to_jsonb(new)-(editor_fields||managed_fields)) is distinct from
         (to_jsonb(old)-(editor_fields||managed_fields)) then
      raise exception 'editor scope exceeded' using errcode='42501';
    end if;
  end if;
  select exists(select 1 from unnest(content_fields) as f(k)
    where to_jsonb(new)->f.k is distinct from to_jsonb(old)->f.k) into changed;
  if changed and (old.review_status in ('approved','published','rejected')
    or new.review_status in ('approved','published')) then
    raise exception 'reopen review before changing approved content' using errcode='23514';
  end if;
  if new.review_status in ('submitted','approved','published') and old.review_status is distinct from new.review_status then
    if new.property_type_id is null or new.location_id is null
      or char_length(trim(new.title))<5 or char_length(trim(new.description))<20
      or char_length(trim(new.reference))<3 or new.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or new.currency not in ('ZMW','USD') then
      raise exception 'listing details incomplete' using errcode='23514';
    end if;
  end if;
  if old.review_status is distinct from new.review_status then
    if new.review_status in ('submitted','approved','published') then
      if not exists (select 1 from public.property_images i where i.property_id=new.id and i.is_primary)
        or (select count(*) from public.property_images i where i.property_id=new.id)>30 then
        raise exception 'listing needs a primary photograph (maximum 30)' using errcode='23514';
      end if;
    end if;
    if new.review_status='published' then
      if new.agent_id is null or not exists (
        select 1 from public.agents a join public.profiles p on p.id=a.profile_id
        where a.id=new.agent_id and p.role='agent' and p.is_active
      ) then raise exception 'assign an active responsible agent before publication' using errcode='23514'; end if;
    end if;
    if new.review_status in ('changes_requested','rejected')
      and nullif(btrim(new.review_feedback),'') is null then
      raise exception 'review feedback required' using errcode='23514';
    end if;
  end if;
  new.updated_by:=auth.uid();
  new.submitted_at:=old.submitted_at; new.reviewed_at:=old.reviewed_at;
  new.reviewed_by:=old.reviewed_by; new.published_at:=old.published_at;
  if old.review_status is distinct from new.review_status then
    if new.review_status='submitted' then
      new.submitted_at:=now(); new.reviewed_at:=null; new.reviewed_by:=null;
    elsif new.review_status in ('approved','rejected','changes_requested') then
      new.reviewed_at:=now(); new.reviewed_by:=auth.uid();
    elsif new.review_status='published' then
      if actor_role<> 'admin' or old.review_status<> 'approved' then
        raise exception 'only approved listings may be published' using errcode='23514';
      end if;
      new.status:='published'; new.is_available:=true;
      new.published_at:=coalesce(old.published_at,now());
    end if;
    if new.review_status='changes_requested' then
      new.status:='draft'; new.is_available:=false;
    end if;
  end if;
  if new.status='published' and new.review_status<>'published' then
    raise exception 'published listing requires published review' using errcode='23514';
  end if;
  if new.status<>'published' then new.is_available:=false; end if;
  if new.review_status='published' and new.status='draft' then
    raise exception 'reopen review before returning to draft' using errcode='23514';
  end if;
  return new;
end $$;
drop trigger if exists enforce_property_review_workflow on public.properties;
create trigger enforce_property_review_workflow
before insert or update on public.properties
for each row execute function public.enforce_property_review_workflow();

drop policy if exists properties_editor_insert on public.properties;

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
  if not found or not coalesce(public.is_admin() or (public.is_agent() and target.created_by=auth.uid()), false) then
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
  if (p_submit and n=0) or (n>0 and primary_count<>1) then raise exception 'one primary image required' using errcode='22023'; end if;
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
  if not found then raise exception 'draft update failed' using errcode='42501'; end if;
  return query select target.id,target.updated_at,target.review_status;
end $$;
revoke all on function public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean) from public,anon,authenticated;
grant execute on function public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean) to authenticated;

revoke insert,update,delete,truncate on public.property_images,public.property_amenities from public,anon,authenticated;
grant select on public.property_images,public.property_amenities to authenticated;

create or replace function public.search_property_ids_v2(
  p_query text default null,p_location_id uuid default null,p_province text default null,
  p_city_id uuid default null,p_neighborhood_id uuid default null,p_property_type_id uuid default null,
  p_listing_type public.listing_type default null,p_currency char(3) default null,
  p_min_price numeric default null,p_max_price numeric default null,p_bedrooms integer default null,
  p_bathrooms integer default null,p_min_land_size_sqm numeric default null,p_min_floor_size numeric default null,
  p_furnished_status text default null,p_condition text default null,p_verification_status text default null,
  p_amenities text[] default '{}',p_sort text default 'newest',p_limit integer default 8,p_offset integer default 0
) returns table(property_id uuid,total_count bigint)
language sql stable set search_path='' as $$
  select p.id,count(*) over()
  from public.properties p
  left join public.locations location on location.id=p.location_id
  where p.status='published' and p.review_status='published' and p.is_available
    and (p.currency = coalesce(p_currency, case when p_min_price is not null or p_max_price is not null
      or p_sort in ('priceAsc','priceDesc') then 'ZMW'::character(3) end)
      or (p_currency is null and p_min_price is null and p_max_price is null
        and coalesce(p_sort,'newest') not in ('priceAsc','priceDesc')))
    and (p_min_price is null or p.price>=p_min_price)
    and (p_max_price is null or p.price<=p_max_price)
    and (p_min_land_size_sqm is null or public.land_area_sqm(p.land_size,p.land_unit)>=p_min_land_size_sqm)
    and (p_min_floor_size is null or p.floor_size>=p_min_floor_size)
    and (p_location_id is null or p.location_id=p_location_id)
    and (p_property_type_id is null or p.property_type_id=p_property_type_id)
    and (p_listing_type is null or p.listing_type=p_listing_type)
    and (p_province is null or lower(location.province)=lower(p_province))
    and (p_city_id is null or coalesce(location.parent_id,location.id)=p_city_id)
    and (p_neighborhood_id is null or location.id=p_neighborhood_id)
    and (p_bedrooms is null or p.bedrooms>=p_bedrooms)
    and (p_bathrooms is null or p.bathrooms>=p_bathrooms)
    and (p_furnished_status is null or p.furnished_status=p_furnished_status)
    and (p_condition is null or p.condition=p_condition)
    and (p_verification_status is null or p.verification_status=p_verification_status)
    and (p_query is null or btrim(p_query)='' or lower(p.reference)=lower(btrim(p_query)) or p.search_document@@websearch_to_tsquery('english',p_query))
    and not exists (
      select 1 from unnest(coalesce(p_amenities,array[]::text[])) as required(slug)
      where not exists (select 1 from public.property_amenities pa
        join public.amenities m on m.id=pa.amenity_id
        where pa.property_id=p.id and m.slug=required.slug)
    )
  order by
    case when p_sort='priceAsc' then p.price end asc nulls last,
    case when p_sort='priceDesc' then p.price end desc nulls last,
    case when p_sort='sizeDesc' then public.land_area_sqm(p.land_size,p.land_unit) end desc nulls last,
    case when coalesce(p_sort,'newest')='newest' or p_sort not in ('priceAsc','priceDesc','sizeDesc') then p.published_at end desc nulls last,p.id
  limit least(greatest(p_limit,1),50) offset greatest(p_offset,0)
$$;
revoke all on function public.search_property_ids_v2(text,uuid,text,uuid,uuid,uuid,public.listing_type,char(3),numeric,numeric,integer,integer,numeric,numeric,text,text,text,text[],text,integer,integer) from public;
grant execute on function public.search_property_ids_v2(text,uuid,text,uuid,uuid,uuid,public.listing_type,char(3),numeric,numeric,integer,integer,numeric,numeric,text,text,text,text[],text,integer,integer) to anon,authenticated;


-- Only columns currently sent by the verified admin/agent draft forms and review controls.
-- RLS plus the replacement trigger distinguish active admin, agent and editor.
GRANT INSERT (id,created_by,reference,slug,title,summary,description,listing_type,property_type_id,location_id,agent_id,price,currency,bedrooms,bathrooms,parking_spaces,floor_size,land_size,land_unit,status,is_available,review_status) ON public.properties TO authenticated;
GRANT UPDATE (reference,slug,title,summary,description,listing_type,property_type_id,location_id,agent_id,price,currency,bedrooms,bathrooms,parking_spaces,floor_size,land_size,land_unit,status,is_available,review_status,review_feedback) ON public.properties TO authenticated;
-- No DELETE or direct writes to verification, review timestamps, or child metadata.
-- Child changes must be made using the authorized finalization RPC above.
-- Prevent a browser from deleting a storage object concurrently with finalization.
-- Orphan cleanup is a separate administrator-maintenance task.
DROP POLICY IF EXISTS property_media_draft_cleanup ON storage.objects;

-- Verify the three capabilities that motivated the repair before rollback.
DO $$
begin
  if not has_column_privilege('authenticated','public.properties','title','INSERT')
    or not has_column_privilege('authenticated','public.properties','title','UPDATE')
    or to_regprocedure('public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)') is null then
    raise exception 'Required property workflow capabilities are still missing';
  end if;
end $$;

-- Fail closed if protected privileges somehow remain (e.g. inherited/column grants).
DO $$
begin
  if has_any_column_privilege('anon','public.properties','INSERT')
    or has_any_column_privilege('anon','public.properties','UPDATE')
    or has_table_privilege('anon','public.properties','DELETE')
    or has_table_privilege('authenticated','public.properties','DELETE')
    or has_column_privilege('authenticated','public.properties','verification_status','UPDATE')
    or has_column_privilege('authenticated','public.properties','reviewed_by','UPDATE')
    or has_column_privilege('authenticated','public.properties','published_at','UPDATE')
    or has_any_column_privilege('authenticated','public.property_images','INSERT')
    or has_any_column_privilege('authenticated','public.property_images','UPDATE')
    or has_table_privilege('authenticated','public.property_images','DELETE')
    or has_any_column_privilege('authenticated','public.property_amenities','INSERT')
    or has_any_column_privilege('authenticated','public.property_amenities','UPDATE')
    or has_table_privilege('authenticated','public.property_amenities','DELETE')
    or has_function_privilege('anon','public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)','EXECUTE')
    or not has_function_privilege('authenticated','public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)','EXECUTE') then
    raise exception 'Unexpected privilege state; transaction must roll back';
  end if;
end $$;

-- Actual anonymous role smoke check, not the SQL Editor owner's privileges.
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims','{}',true);
SELECT set_config('request.jwt.claim.sub','',true);
SELECT (SELECT count(id) FROM public.property_types) AS property_types,
       (SELECT count(id) FROM public.locations WHERE is_published) AS published_locations,
       (SELECT count(id) FROM public.agents WHERE is_published) AS published_agents,
       (SELECT count(id) FROM public.properties WHERE status='published' AND is_available) AS published_properties,
       (SELECT count(property_id) FROM public.search_property_ids_v2(p_limit=>8)) AS search_matches;
RESET ROLE;
NOTIFY pgrst, 'reload schema';
SELECT has_column_privilege('authenticated','public.properties','title','INSERT') AS can_create_property,
       has_column_privilege('authenticated','public.properties','title','UPDATE') AS can_update_property,
       to_regprocedure('public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)') IS NOT NULL AS finalization_rpc_ready;
-- DRY RUN ONLY. No migration history row is added and all changes are rolled back.
ROLLBACK;
