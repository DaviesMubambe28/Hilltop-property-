-- Forward-only correction for the ambiguous admin_publish_property references.
-- Prepare and review only; do not execute on hosted Supabase without explicit authorization.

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
  v_property public.properties%rowtype;
  v_primary_count integer;
  v_photo_count integer;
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

  select prop.*
  into v_property
  from public.properties as prop
  where prop.id = p_property_id
  for update;

  if not found then
    raise exception 'property not found' using errcode='P0002';
  end if;
  if v_property.updated_at is distinct from p_expected_updated_at then
    raise exception 'property version conflict' using errcode='40001';
  end if;

  if v_property.review_status='published' and v_property.status='published' then
    update public.properties as prop
    set is_featured=p_is_featured,
        show_on_homepage=p_show_on_homepage
    where prop.id=p_property_id
    returning prop.* into v_property;

    return query
    select prop.id,prop.status::text,prop.review_status::text,
           prop.is_available,prop.is_featured,prop.show_on_homepage,
           prop.published_at,prop.updated_at
    from public.properties as prop
    where prop.id=p_property_id;
    return;
  end if;

  if char_length(trim(v_property.title)) < 5
    or char_length(trim(v_property.description)) < 20
    or char_length(trim(v_property.reference)) < 3
    or v_property.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or v_property.property_type_id is null
    or v_property.location_id is null
    or v_property.currency not in ('ZMW','USD') then
    raise exception 'listing details incomplete' using errcode='23514';
  end if;

  if v_property.agent_id is null
    or not exists (
      select 1
      from public.agents as agent
      join public.profiles as profile on profile.id=agent.profile_id
      where agent.id=v_property.agent_id
        and profile.role='agent'
        and profile.is_active
    ) then
    raise exception 'assign an active responsible agent before publication' using errcode='23514';
  end if;

  select count(*) into v_photo_count
  from public.property_images as photo
  where photo.property_id=p_property_id;
  select count(*) into v_primary_count
  from public.property_images as photo
  where photo.property_id=p_property_id and photo.is_primary=true;

  if v_photo_count < 1 or v_photo_count > 30 or v_primary_count <> 1 then
    raise exception 'listing needs exactly one primary photograph (maximum 30)' using errcode='23514';
  end if;

  if exists (
    select 1
    from public.property_images as photo
    where photo.property_id=p_property_id
      and (
        split_part(photo.storage_path,'/',1)<>p_property_id::text
        or not exists (
          select 1
          from storage.objects as object
          where object.bucket_id='property-media'
            and object.name=photo.storage_path
            and (
              object.owner_id::text=v_property.created_by::text
              or object.owner_id::text=auth.uid()::text
            )
        )
      )
  ) then
    raise exception 'photograph ownership could not be verified' using errcode='23514';
  end if;

  if v_property.status='draft' and v_property.review_status in ('draft','changes_requested','submitted','under_review','approved') then
    if v_property.review_status in ('draft','changes_requested') then
      update public.properties as prop
      set review_status='submitted',
          is_featured=p_is_featured,
          show_on_homepage=p_show_on_homepage
      where prop.id=p_property_id
      returning prop.* into v_property;
    end if;
    if v_property.review_status in ('submitted','under_review') then
      update public.properties as prop
      set review_status='approved'
      where prop.id=p_property_id
      returning prop.* into v_property;
    end if;
    if v_property.review_status='approved' then
      update public.properties as prop
      set review_status='published',
          status='published',
          is_available=true,
          is_featured=p_is_featured,
          show_on_homepage=p_show_on_homepage,
          published_at=coalesce(prop.published_at,now())
      where prop.id=p_property_id
      returning prop.* into v_property;
    else
      raise exception 'Property is not approved' using errcode='23514';
    end if;
  else
    raise exception 'Property is not an eligible draft' using errcode='23514';
  end if;

  if v_property.status<>'published'
    or v_property.review_status<>'published'
    or v_property.is_available<>true then
    raise exception 'publication could not be confirmed' using errcode='23514';
  end if;

  return query
  select prop.id,prop.status::text,prop.review_status::text,
         prop.is_available,prop.is_featured,prop.show_on_homepage,
         prop.published_at,prop.updated_at
  from public.properties as prop
  where prop.id=p_property_id;
end
$$;

revoke all on function public.admin_publish_property(uuid,timestamptz,boolean,boolean) from public, anon;
revoke all on function public.admin_publish_property(uuid,timestamptz,boolean,boolean) from authenticated;
grant execute on function public.admin_publish_property(uuid,timestamptz,boolean,boolean) to authenticated;

-- Preserve placement preferences on draft INSERT. Drafts remain unavailable and private.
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
    new.is_available:=false;
    if actor_role='agent' then
      new.is_featured:=false; new.show_on_homepage:=false;
    end if;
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
