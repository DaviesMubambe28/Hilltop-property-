-- Hilltop Properties: forward-only administrator publication and homepage placement.
-- This migration is prepared but not executed on any hosted project.

alter table public.properties
  add column if not exists show_on_homepage boolean not null default true;

grant select (show_on_homepage) on public.properties to anon, authenticated;
grant insert (is_featured, show_on_homepage) on public.properties to authenticated;
grant update (is_featured, show_on_homepage) on public.properties to authenticated;

create or replace function public.admin_publish_property(
  p_property_id uuid,
  p_expected_updated_at timestamptz,
  p_show_on_homepage boolean,
  p_is_featured boolean
) returns table(
  id uuid,
  status text,
  review_status text,
  is_available boolean,
  is_featured boolean,
  show_on_homepage boolean,
  published_at timestamptz,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path=''
as $$
declare
  target public.properties;
  primary_count integer;
  photo_count integer;
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode='42501';
  end if;
  if not public.is_admin() then
    raise exception 'administrator required' using errcode='42501';
  end if;
  if p_property_id is null or p_expected_updated_at is null
    or p_show_on_homepage is null or p_is_featured is null then
    raise exception 'invalid publication request' using errcode='22023';
  end if;

  select * into target
  from public.properties
  where public.properties.id=p_property_id
  for update;

  if not found then
    raise exception 'property not found' using errcode='P0002';
  end if;
  if target.updated_at is distinct from p_expected_updated_at then
    raise exception 'property version conflict' using errcode='40001';
  end if;

  if target.review_status='published' and target.status='published' then
    update public.properties
    set is_featured=p_is_featured,
        show_on_homepage=p_show_on_homepage
    where public.properties.id=p_property_id
    returning * into target;

    return query
    select target.id,target.status::text,target.review_status::text,
           target.is_available,target.is_featured,target.show_on_homepage,
           target.published_at,target.updated_at;
    return;
  end if;

  if char_length(trim(target.title)) < 5
    or char_length(trim(target.description)) < 20
    or char_length(trim(target.reference)) < 3
    or target.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or target.property_type_id is null
    or target.location_id is null
    or target.currency not in ('ZMW','USD') then
    raise exception 'listing details incomplete' using errcode='23514';
  end if;

  if target.agent_id is null
    or not exists (
      select 1
      from public.agents a
      join public.profiles p on p.id=a.profile_id
      where a.id=target.agent_id
        and p.role='agent'
        and p.is_active
    ) then
    raise exception 'assign an active responsible agent before publication' using errcode='23514';
  end if;

  select count(*) into photo_count
  from public.property_images
  where property_id=p_property_id;
  select count(*) into primary_count
  from public.property_images
  where property_id=p_property_id and is_primary=true;

  if photo_count < 1 or photo_count > 30 or primary_count <> 1 then
    raise exception 'listing needs exactly one primary photograph (maximum 30)' using errcode='23514';
  end if;

  if exists (
    select 1
    from public.property_images i
    where i.property_id=p_property_id
      and (
        split_part(i.storage_path,'/',1)<>p_property_id::text
        or not exists (
          select 1
          from storage.objects o
          where o.bucket_id='property-media'
            and o.name=i.storage_path
            and o.owner_id::text=auth.uid()::text
        )
      )
  ) then
    raise exception 'photograph ownership could not be verified' using errcode='23514';
  end if;

  if target.status='draft' and target.review_status='draft' then
    update public.properties
    set review_status='submitted',
        is_featured=p_is_featured,
        show_on_homepage=p_show_on_homepage
    where public.properties.id=p_property_id;
  elsif target.status='draft' and target.review_status='changes_requested' then
    update public.properties
    set review_status='submitted',
        status='draft',
        is_featured=p_is_featured,
        show_on_homepage=p_show_on_homepage
    where public.properties.id=p_property_id;
  elsif target.status='draft' and target.review_status='submitted' then
    update public.properties
    set is_featured=p_is_featured,
        show_on_homepage=p_show_on_homepage
    where public.properties.id=p_property_id;
  else
    raise exception 'property cannot be published from its current review state' using errcode='23514';
  end if;

  if (select review_status from public.properties where id=p_property_id)='submitted' then
    update public.properties
    set review_status='approved'
    where public.properties.id=p_property_id;
  end if;

  update public.properties
  set review_status='published',
      status='published',
      is_available=true,
      is_featured=p_is_featured,
      show_on_homepage=p_show_on_homepage
  where public.properties.id=p_property_id
  returning * into target;

  if target.status<>'published'
    or target.review_status<>'published'
    or target.is_available<>true then
    raise exception 'publication could not be confirmed' using errcode='23514';
  end if;

  return query
  select target.id,target.status::text,target.review_status::text,
         target.is_available,target.is_featured,target.show_on_homepage,
         target.published_at,target.updated_at;
end
$$;

revoke all on function public.admin_publish_property(uuid,timestamptz,boolean,boolean)
  from public, anon;
revoke all on function public.admin_publish_property(uuid,timestamptz,boolean,boolean)
  from authenticated;
grant execute on function public.admin_publish_property(uuid,timestamptz,boolean,boolean)
  to authenticated;

-- Public catalogue and homepage queries remain independent.
alter policy properties_public_read on public.properties
  using (status='published' and review_status='published' and is_available);
