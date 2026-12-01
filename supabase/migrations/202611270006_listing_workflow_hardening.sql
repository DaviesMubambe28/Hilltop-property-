begin;
drop policy if exists agents_self_read on public.agents;
create policy agents_self_read on public.agents for select to authenticated
using (profile_id=auth.uid() and public.is_agent());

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
commit;
