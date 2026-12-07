-- Hilltop migration 015-017 rollback-only verification.
-- Uses reviewed correction to 015 and the uploaded 016/017 unchanged.
-- Run on a staging copy if possible. On production only with owner authorization,
-- backup, quiet maintenance window, and no external side-effecting triggers.
-- Do NOT put this file in supabase/migrations. Run whole script, never a selection.
-- No calls to Resend, Storage HTTP APIs, or scheduler are included.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '90s';
DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version='202611270014') OR
     EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version>'202611270014') THEN
    RAISE EXCEPTION 'Expected remote migration history ending at 014; stop and reconcile';
  END IF;
  IF to_regclass('public.enquiry_email_notifications') IS NOT NULL THEN
    RAISE EXCEPTION 'Notification queue already exists; stop and reconcile actual schema';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id='property-media' AND NOT public) THEN
    RAISE EXCEPTION 'Expected private property-media bucket';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE role='admin' AND is_active) THEN
    RAISE EXCEPTION 'No active administrator';
  END IF;
END $preflight$;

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

-- Forward-only durable enquiry email notification queue.
-- Prepared only; do not execute on hosted Supabase without authorization.

create table if not exists public.enquiry_email_notifications (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references public.enquiries(id) on delete cascade,
  notification_type text not null check (notification_type in ('general','valuation','property','viewing')),
  recipient text not null,
  reply_to text not null,
  subject text not null,
  payload text not null,
  status text not null default 'pending' check (status in ('pending','processing','sent','failed')),
  delivery_attempts integer not null default 0,
  last_attempt_at timestamptz,
  sent_at timestamptz,
  error text,
  claimed_at timestamptz,
  claimed_by uuid,
  next_attempt_at timestamptz not null default now(),
  provider_idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(enquiry_id,notification_type)
);

create index if not exists enquiry_email_queue_status
  on public.enquiry_email_notifications(status,created_at);

alter table public.enquiry_email_notifications enable row level security;
revoke all on public.enquiry_email_notifications from public, anon, authenticated;
grant select on public.enquiry_email_notifications to authenticated;

create or replace function public.submit_enquiry_with_notification(
  p_type text,
  p_property_id uuid,
  p_customer_id uuid,
  p_name text,
  p_email text,
  p_phone text,
  p_message text,
  p_preferred_date timestamptz,
  p_idempotency_key uuid
) returns table(id uuid, created boolean)
language plpgsql
security definer
set search_path=''
as $$
declare
  v_enquiry public.enquiries%rowtype;
  v_subject text;
  v_payload text;
  v_recipient text := 'admin@hilltopproperties.co.zm';
  v_created boolean := true;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode='42501';
  end if;
  if p_type not in ('property','general','viewing','valuation') then
    raise exception 'invalid enquiry type' using errcode='22023';
  end if;
  if char_length(trim(p_name)) not between 2 and 120
    or char_length(trim(p_message)) not between 10 and 4000
    or char_length(trim(p_email)) > 254 then
    raise exception 'invalid enquiry details' using errcode='22023';
  end if;

  select enquiry.*
  into v_enquiry
  from public.enquiries as enquiry
  where enquiry.idempotency_key=p_idempotency_key
  for update;

  if found then
    v_created:=false;
  else
    begin
      insert into public.enquiries(
        type,property_id,customer_id,name,email,phone,message,
        preferred_date,consent,idempotency_key,source
      ) values(
        p_type::public.enquiry_type,p_property_id,p_customer_id,
        trim(p_name),lower(trim(p_email)),nullif(trim(coalesce(p_phone,'')), ''),
        trim(p_message),p_preferred_date,true,p_idempotency_key,'website'
      )
      returning * into v_enquiry;
    exception when unique_violation then
      select enquiry.*
      into v_enquiry
      from public.enquiries as enquiry
      where enquiry.idempotency_key=p_idempotency_key
      for update;
      v_created:=false;
    end;
  end if;

  if v_enquiry.type::text<>p_type
    or v_enquiry.property_id is distinct from p_property_id
    or v_enquiry.name<>trim(p_name)
    or v_enquiry.email::text<>lower(trim(p_email))
    or v_enquiry.phone is distinct from nullif(trim(coalesce(p_phone,'')), '')
    or v_enquiry.message<>trim(p_message)
    or v_enquiry.preferred_date is distinct from p_preferred_date then
    raise exception 'idempotency key belongs to conflicting enquiry details'
      using errcode='P0001';
  end if;

  v_subject := case
    when p_type='valuation' then 'New Hilltop property valuation request'
    else 'New Hilltop website enquiry'
  end;
  v_payload := array_to_string(array[
    'Enquiry reference: '||v_enquiry.id::text,
    'Enquiry type: '||p_type,
    '',
    'Name: '||v_enquiry.name,
    'Email: '||v_enquiry.email,
    'Phone: '||coalesce(v_enquiry.phone,'Not supplied'),
    '',
    'Message:',
    v_enquiry.message
  ], E'\n');

  insert into public.enquiry_email_notifications(
    enquiry_id,notification_type,recipient,reply_to,subject,payload,
    status,next_attempt_at,provider_idempotency_key
  ) values(
    v_enquiry.id,p_type,v_recipient,v_enquiry.email,v_subject,v_payload,
    'pending',now(),'hilltop-enquiry-'||v_enquiry.id::text
  )
  on conflict(enquiry_id,notification_type) do nothing;

  return query select v_enquiry.id,v_created;
end $$;

create or replace function public.claim_enquiry_email_notifications(
  p_claimant uuid,
  p_limit integer default 10
) returns table(
  id uuid,
  enquiry_id uuid,
  recipient text,
  reply_to text,
  subject text,
  payload text,
  delivery_attempts integer,
  provider_idempotency_key text
)
language plpgsql
security definer
set search_path=''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode='42501';
  end if;
  return query
  with claimed as (
    select notification.id
    from public.enquiry_email_notifications as notification
    where notification.status='pending'
      and notification.next_attempt_at<=now()
      and notification.delivery_attempts<5
    order by notification.created_at
    for update skip locked
    limit greatest(least(coalesce(p_limit,10),50),1)
  )
  update public.enquiry_email_notifications as notification
  set status='processing',
      claimed_at=now(),
      claimed_by=p_claimant,
      delivery_attempts=notification.delivery_attempts+1,
      last_attempt_at=now()
  from claimed
  where notification.id=claimed.id
  returning
    notification.id,
    notification.enquiry_id,
    notification.recipient,
    notification.reply_to,
    notification.subject,
    notification.payload,
    notification.delivery_attempts,
    notification.provider_idempotency_key;
end $$;

create or replace function public.resolve_enquiry_email_notification(
  p_notification_id uuid,
  p_success boolean,
  p_error text default null
) returns boolean
language plpgsql
security definer
set search_path=''
as $$
declare
  v_attempts integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode='42501';
  end if;
  select notification.delivery_attempts
  into v_attempts
  from public.enquiry_email_notifications as notification
  where notification.id=p_notification_id
  for update;
  if not found then return false; end if;

  if p_success then
    update public.enquiry_email_notifications as notification
    set status='sent',sent_at=now(),error=null,claimed_at=null,claimed_by=null
    where notification.id=p_notification_id;
  elsif v_attempts>=5 then
    update public.enquiry_email_notifications as notification
    set status='failed',error=nullif(left(coalesce(p_error,''),500),''),
        next_attempt_at=now(),claimed_at=null,claimed_by=null
    where notification.id=p_notification_id;
  else
    update public.enquiry_email_notifications as notification
    set status='pending',
        error=nullif(left(coalesce(p_error,''),500),''),
        next_attempt_at=now()+power(2,v_attempts::integer)*interval '1 minute',
        claimed_at=null,claimed_by=null
    where notification.id=p_notification_id;
  end if;
  return true;
end $$;

revoke all on function public.submit_enquiry_with_notification(text,uuid,uuid,text,text,text,text,timestamptz,uuid) from public,anon,authenticated;
revoke all on function public.claim_enquiry_email_notifications(uuid,integer) from public,anon,authenticated;
revoke all on function public.resolve_enquiry_email_notification(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.submit_enquiry_with_notification(text,uuid,uuid,text,text,text,text,timestamptz,uuid) to service_role;
grant execute on function public.claim_enquiry_email_notifications(uuid,integer) to service_role;
grant execute on function public.resolve_enquiry_email_notification(uuid,boolean,text) to service_role;

-- Forward-only reconciliation. 015/016 remain applied migrations and are not amended.

alter table public.enquiry_email_notifications
  add constraint enquiry_email_notifications_approved_recipient
  check (recipient='admin@hilltopproperties.co.zm');

alter table public.enquiry_email_notifications
  add column if not exists provider_response_id text;

create or replace function public.claim_enquiry_email_notifications(
  p_claimant uuid,
  p_limit integer default 10
) returns table(
  id uuid,
  enquiry_id uuid,
  recipient text,
  reply_to text,
  subject text,
  payload text,
  delivery_attempts integer,
  provider_idempotency_key text
) language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode='42501';
  end if;
  if p_claimant is null then
    raise exception 'claimant required' using errcode='22023';
  end if;

  update public.enquiry_email_notifications notification
  set status=case
        when notification.delivery_attempts>=5 then 'failed'
        else 'pending'
      end,
      claimed_at=null,
      claimed_by=null,
      next_attempt_at=case
        when notification.delivery_attempts>=5 then notification.next_attempt_at
        else now()
      end,
      error=case
        when notification.delivery_attempts>=5 then 'Delivery attempts exhausted'
        else 'Interrupted delivery claim recovered'
      end
  where notification.status='processing'
    and notification.claimed_at is not null
    and notification.claimed_at<now()-interval '15 minutes';

  return query
  with claimed as (
    select notification.id
    from public.enquiry_email_notifications notification
    where notification.status='pending'
      and notification.next_attempt_at<=now()
      and notification.delivery_attempts<5
    order by notification.created_at
    for update skip locked
    limit greatest(least(coalesce(p_limit,10),50),1)
  )
  update public.enquiry_email_notifications notification
  set status='processing',
      claimed_at=now(),
      claimed_by=p_claimant,
      delivery_attempts=notification.delivery_attempts+1,
      last_attempt_at=now()
  from claimed
  where notification.id=claimed.id
  returning notification.id,notification.enquiry_id,notification.recipient,
            notification.reply_to,notification.subject,notification.payload,
            notification.delivery_attempts,notification.provider_idempotency_key;
end $$;

drop function if exists public.resolve_enquiry_email_notification(uuid,boolean,text);

create or replace function public.resolve_enquiry_email_notification(
  p_notification_id uuid,
  p_claimant uuid,
  p_success boolean,
  p_error text default null
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_attempts integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode='42501';
  end if;
  if p_claimant is null then
    raise exception 'claimant required' using errcode='22023';
  end if;
  select delivery_attempts into v_attempts
  from public.enquiry_email_notifications notification
  where notification.id=p_notification_id
    and notification.status='processing'
    and notification.claimed_by=p_claimant
  for update;
  if not found then return false; end if;

  if p_success then
    update public.enquiry_email_notifications
    set status='sent',sent_at=now(),error=null,claimed_at=null,claimed_by=null
    where id=p_notification_id;
  elsif v_attempts>=5 then
    update public.enquiry_email_notifications
    set status='failed',error='Delivery attempts exhausted',next_attempt_at=now(),
        claimed_at=null,claimed_by=null
    where id=p_notification_id;
  else
    update public.enquiry_email_notifications
    set status='pending',error='Provider delivery failed',
        next_attempt_at=now()+power(2,v_attempts::integer)*interval '1 minute',
        claimed_at=null,claimed_by=null
    where id=p_notification_id;
  end if;
  return true;
end $$;

revoke all on function public.claim_enquiry_email_notifications(uuid,integer) from public,anon,authenticated;
revoke all on function public.resolve_enquiry_email_notification(uuid,uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.claim_enquiry_email_notifications(uuid,integer) to service_role;
grant execute on function public.resolve_enquiry_email_notification(uuid,uuid,boolean,text) to service_role;

-- Preserve the uploader/property relationship during publication.
create or replace function public.admin_publish_property(
  p_property_id uuid,
  p_expected_updated_at timestamptz,
  p_show_on_homepage boolean,
  p_is_featured boolean
) returns table(
  id uuid,status text,review_status text,is_available boolean,is_featured boolean,
  show_on_homepage boolean,published_at timestamptz,updated_at timestamptz
) language plpgsql security definer set search_path='' as $$
declare v_property public.properties%rowtype;
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode='42501'; end if;
  if not public.is_admin() then raise exception 'administrator required' using errcode='42501'; end if;
  if p_property_id is null or p_expected_updated_at is null or p_show_on_homepage is null or p_is_featured is null then
    raise exception 'invalid publication request' using errcode='22023';
  end if;
  select prop.* into v_property from public.properties prop where prop.id=p_property_id for update;
  if not found then raise exception 'property not found' using errcode='P0002'; end if;
  if v_property.updated_at is distinct from p_expected_updated_at then
    raise exception 'property version conflict' using errcode='40001';
  end if;
  if v_property.review_status='published' and v_property.status='published' then
    update public.properties prop set is_featured=p_is_featured,show_on_homepage=p_show_on_homepage
    where prop.id=p_property_id returning prop.* into v_property;
  else
    if char_length(trim(v_property.title))<5 or char_length(trim(v_property.description))<20
      or char_length(trim(v_property.reference))<3 or v_property.slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      or v_property.property_type_id is null or v_property.location_id is null
      or v_property.currency not in ('ZMW','USD') then
      raise exception 'listing details incomplete' using errcode='23514';
    end if;
    if v_property.agent_id is null or not exists (
      select 1 from public.agents agent join public.profiles profile on profile.id=agent.profile_id
      where agent.id=v_property.agent_id and profile.role='agent' and profile.is_active
    ) then raise exception 'assign an active responsible agent before publication' using errcode='23514'; end if;
    if not exists(select 1 from public.property_images photo where photo.property_id=p_property_id)
      or (select count(*) from public.property_images photo where photo.property_id=p_property_id)>30
      or (select count(*) from public.property_images photo where photo.property_id=p_property_id and photo.is_primary)<>1
    then raise exception 'listing needs exactly one primary photograph (maximum 30)' using errcode='23514'; end if;
    if exists (
      select 1 from public.property_images photo
      where photo.property_id=p_property_id
        and (
          split_part(photo.storage_path,'/',1)<>p_property_id::text
          or not exists (
            select 1 from storage.objects object
            where object.bucket_id='property-media'
              and object.name=photo.storage_path
              and (
                object.owner_id::text=v_property.created_by::text
                or object.owner_id::text=auth.uid()::text
              )
          )
        )
    ) then raise exception 'photograph ownership could not be verified' using errcode='23514'; end if;
    if v_property.status='draft' and v_property.review_status in ('draft','changes_requested','submitted','under_review','approved') then
      if v_property.status<> 'draft' then
        raise exception 'Property is not an eligible draft'
          using errcode='23514';
      end if;

      if v_property.review_status in ('draft','changes_requested') then
        update public.properties prop
        set review_status='submitted',
            is_featured=p_is_featured,
            show_on_homepage=p_show_on_homepage
        where prop.id=p_property_id
        returning prop.* into v_property;
      end if;

      if v_property.review_status in ('submitted','under_review') then
        update public.properties prop
        set review_status='approved'
        where prop.id=p_property_id
        returning prop.* into v_property;
      end if;

      if v_property.review_status<> 'approved' then
        raise exception 'Property is not approved'
          using errcode='23514';
      end if;

      update public.properties prop
      set review_status='published',
          status='published',
          is_available=true,
          is_featured=p_is_featured,
          show_on_homepage=p_show_on_homepage,
          published_at=coalesce(prop.published_at,now())
      where prop.id=p_property_id
      returning prop.* into v_property;
    else
      raise exception 'property cannot be published from its current review state' using errcode='23514';
    end if;
  end if;
  if v_property.status<> 'published' or v_property.review_status<> 'published' or v_property.is_available<>true then
    raise exception 'publication could not be confirmed' using errcode='23514';
  end if;
  return query select prop.id,prop.status::text,prop.review_status::text,prop.is_available,
    prop.is_featured,prop.show_on_homepage,prop.published_at,prop.updated_at
  from public.properties prop where prop.id=p_property_id;
end $$;

revoke all on function public.admin_publish_property(uuid,timestamptz,boolean,boolean) from public,anon;
revoke all on function public.admin_publish_property(uuid,timestamptz,boolean,boolean) from authenticated;
grant execute on function public.admin_publish_property(uuid,timestamptz,boolean,boolean) to authenticated;


-- Runtime assertions; any unexpected result aborts the transaction.
CREATE TEMP TABLE hilltop_diagnostic_results(test text primary key, result text not null) ON COMMIT DROP;
GRANT INSERT, SELECT ON hilltop_diagnostic_results TO authenticated, service_role;

SELECT set_config('hilltop.diag_admin', (SELECT id::text FROM public.profiles WHERE role='admin' AND is_active ORDER BY id LIMIT 1), true);
SELECT set_config('hilltop.diag_agent', coalesce((SELECT a.profile_id::text FROM public.agents a JOIN public.profiles p ON p.id=a.profile_id WHERE p.role='agent' AND p.is_active ORDER BY a.id LIMIT 1), ''), true);
-- Prefer an existing draft with real uploaded photographs and an active responsible agent.
-- No fake Storage rows are inserted. Existing draft updates are rolled back.
SELECT set_config('hilltop.diag_draft', coalesce((
  SELECT p.id::text FROM public.properties p
  JOIN public.agents a ON a.id=p.agent_id JOIN public.profiles ap ON ap.id=a.profile_id
  WHERE p.status='draft' AND p.review_status IN ('draft','changes_requested','submitted','under_review','approved')
    AND ap.role='agent' AND ap.is_active
    AND p.property_type_id IS NOT NULL AND p.location_id IS NOT NULL
    AND char_length(trim(p.title))>=5 AND char_length(trim(p.description))>=20
    AND char_length(trim(p.reference))>=3 AND p.slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    AND p.currency IN ('ZMW','USD')
    AND (SELECT count(*) FROM public.property_images i WHERE i.property_id=p.id AND i.is_primary)=1
    AND (SELECT count(*) FROM public.property_images i WHERE i.property_id=p.id)<=30
    AND NOT EXISTS (SELECT 1 FROM public.property_images i WHERE i.property_id=p.id AND
      (split_part(i.storage_path,'/',1)<>p.id::text OR NOT EXISTS (SELECT 1 FROM storage.objects o
        WHERE o.bucket_id='property-media' AND o.name=i.storage_path AND
        (o.owner_id::text=p.created_by::text OR o.owner_id::text=current_setting('hilltop.diag_admin')))))
  ORDER BY p.updated_at DESC LIMIT 1), ''), true);

SELECT set_config('request.jwt.claim.sub',current_setting('hilltop.diag_admin'),true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('hilltop.diag_admin'),'role','authenticated')::text,true);
SET LOCAL ROLE authenticated;
DO $publication$
DECLARE
  v_id uuid := gen_random_uuid();
  v_type uuid;
  v_location uuid;
  v_agent uuid;
  v_version timestamptz;
  v_existing uuid := nullif(current_setting('hilltop.diag_draft'),'')::uuid;
  v_result record;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Simulated administrator not recognized'; END IF;
  SELECT id INTO v_type FROM public.property_types ORDER BY id LIMIT 1;
  SELECT id INTO v_location FROM public.locations WHERE is_published ORDER BY id LIMIT 1;
  SELECT a.id INTO v_agent FROM public.agents a WHERE a.profile_id=nullif(current_setting('hilltop.diag_agent'),'')::uuid LIMIT 1;
  IF v_type IS NULL OR v_location IS NULL OR v_agent IS NULL THEN
    RAISE EXCEPTION 'Need configured property type, published location, and active agent';
  END IF;
  INSERT INTO public.properties(id,created_by,reference,slug,title,summary,description,listing_type,property_type_id,location_id,agent_id,price,currency,status,review_status,is_available,is_featured,show_on_homepage)
  VALUES(v_id,auth.uid(),'DIAG-'||v_id::text,'diagnostic-'||v_id::text,'Rollback diagnostic property','Temporary diagnostic','Temporary private listing for rollback-only verification.','sale',v_type,v_location,v_agent,500000,'ZMW','draft','draft',false,true,false)
  RETURNING updated_at INTO v_version;
  IF NOT EXISTS (SELECT 1 FROM public.properties p WHERE p.id=v_id AND p.status='draft' AND p.review_status='draft' AND NOT p.is_available AND p.is_featured AND NOT p.show_on_homepage) THEN
    RAISE EXCEPTION 'Draft placement or private status not preserved';
  END IF;
  INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('administrator draft and placement','PASS');
  BEGIN
    PERFORM public.admin_publish_property(v_id,v_version,true,true);
    RAISE EXCEPTION 'Unexpected publication without photographs';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE '%primary photograph%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.properties p WHERE p.id=v_id AND p.status='draft' AND p.review_status='draft' AND NOT p.is_available) THEN
    RAISE EXCEPTION 'Failed publication altered draft';
  END IF;
  INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('reject missing photograph and retain draft','PASS');
  BEGIN
    PERFORM public.admin_publish_property(v_id,v_version-interval '1 day',true,true);
    RAISE EXCEPTION 'Unexpected publication with stale version';
  EXCEPTION WHEN serialization_failure THEN
    IF SQLERRM NOT LIKE '%version conflict%' THEN RAISE; END IF;
  END;
  INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('reject stale version','PASS');
  IF v_existing IS NULL THEN
    INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('actual publication using existing photographs','SKIPPED: no eligible existing private draft');
    INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('approved content immutability and reopen','SKIPPED: publication fixture missing');
  ELSE
    SELECT p.updated_at INTO v_version FROM public.properties p WHERE p.id=v_existing;
    SELECT * INTO v_result FROM public.admin_publish_property(v_existing,v_version,false,true);
    IF v_result.id IS DISTINCT FROM v_existing OR v_result.status IS DISTINCT FROM 'published' OR v_result.review_status IS DISTINCT FROM 'published' OR v_result.is_available IS DISTINCT FROM true OR v_result.is_featured IS DISTINCT FROM true OR v_result.show_on_homepage IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'Unexpected publication result';
    END IF;
    INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('actual publication using existing photographs','PASS: within rollback transaction');
    BEGIN
      UPDATE public.properties SET title=title||' diagnostic' WHERE id=v_existing;
      RAISE EXCEPTION 'Unexpected approved-content edit';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM NOT LIKE '%reopen review%' THEN RAISE; END IF;
    END;
    BEGIN
      UPDATE public.properties SET status='draft' WHERE id=v_existing;
      RAISE EXCEPTION 'Unexpected published-to-draft status-only change';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM NOT LIKE '%reopen review%' THEN RAISE; END IF;
    END;
    INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('approved content immutability and reopen','PASS');
  END IF;
  PERFORM set_config('hilltop.diag_test_property',v_id::text,true);
END $publication$;
RESET ROLE;

-- Check real RPC authorization using an active linked agent.
SELECT set_config('request.jwt.claim.sub',current_setting('hilltop.diag_agent'),true);
SELECT set_config('request.jwt.claims',jsonb_build_object('sub',current_setting('hilltop.diag_agent'),'role','authenticated')::text,true);
SET LOCAL ROLE authenticated;
DO $agent$
BEGIN
  IF NOT public.is_agent() THEN RAISE EXCEPTION 'Simulated agent not recognized'; END IF;
  BEGIN
    PERFORM public.admin_publish_property(current_setting('hilltop.diag_test_property')::uuid,now(),true,true);
    RAISE EXCEPTION 'Unexpected agent publication permission';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT LIKE '%administrator required%' THEN RAISE; END IF;
  END;
  INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('agent direct publication denied','PASS');
END $agent$;
RESET ROLE;

-- Exercise service-role enqueue/duplicate/claim/resolve. The queue was newly created
-- in this transaction; no existing jobs are claimed and no HTTP emails are sent.
SELECT set_config('request.jwt.claim.sub','',true);
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SET LOCAL ROLE service_role;
DO $enquiry$
DECLARE
  v_key uuid := gen_random_uuid();
  v_valuation_key uuid := gen_random_uuid();
  v_enquiry record;
  v_retry record;
  v_valuation record;
  v_claim record;
  v_claimant uuid := gen_random_uuid();
  v_wrong uuid := gen_random_uuid();
  v_claim_count integer := 0;
BEGIN
  SELECT * INTO v_enquiry FROM public.submit_enquiry_with_notification('general',null,null,'Diagnostic User','diagnostic@example.invalid',null,'Rollback-only general enquiry diagnostic.',null,v_key);
  IF v_enquiry.id IS NULL OR v_enquiry.created IS DISTINCT FROM true THEN RAISE EXCEPTION 'General enquiry creation failed'; END IF;
  SELECT * INTO v_retry FROM public.submit_enquiry_with_notification('general',null,null,'Diagnostic User','diagnostic@example.invalid',null,'Rollback-only general enquiry diagnostic.',null,v_key);
  IF v_retry.id IS DISTINCT FROM v_enquiry.id OR v_retry.created IS DISTINCT FROM false THEN RAISE EXCEPTION 'Duplicate enquiry not recovered'; END IF;
  BEGIN
    PERFORM public.submit_enquiry_with_notification('general',null,null,'Diagnostic User','diagnostic@example.invalid',null,'Different diagnostic message.',null,v_key);
    RAISE EXCEPTION 'Unexpected conflicting duplicate accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE '%conflicting enquiry details%' THEN RAISE; END IF;
  END;
  SELECT * INTO v_valuation FROM public.submit_enquiry_with_notification('valuation',null,null,'Diagnostic User','diagnostic@example.invalid','', 'Rollback-only valuation enquiry diagnostic.',null,v_valuation_key);
  IF v_valuation.id IS NULL OR v_valuation.created IS DISTINCT FROM true THEN RAISE EXCEPTION 'Valuation enquiry creation failed'; END IF;
  INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('general and valuation RPC; duplicate and conflict','PASS');
  FOR v_claim IN SELECT * FROM public.claim_enquiry_email_notifications(v_claimant,10) LOOP
    v_claim_count:=v_claim_count+1;
    IF v_claim.enquiry_id NOT IN (v_enquiry.id,v_valuation.id) OR v_claim.recipient<>'admin@hilltopproperties.co.zm' OR v_claim.delivery_attempts<>1 THEN
      RAISE EXCEPTION 'Unexpected queue job or recipient';
    END IF;
    IF public.resolve_enquiry_email_notification(v_claim.id,v_wrong,true,null) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Stale claimant accepted'; END IF;
    -- Simulate provider failure, not a real delivery.
    IF public.resolve_enquiry_email_notification(v_claim.id,v_claimant,false,'diagnostic') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Valid claimant could not resolve'; END IF;
  END LOOP;
  IF v_claim_count<>2 THEN RAISE EXCEPTION 'Expected exactly two queued jobs, got %',v_claim_count; END IF;
  IF EXISTS (SELECT 1 FROM public.claim_enquiry_email_notifications(gen_random_uuid(),10)) THEN RAISE EXCEPTION 'Backoff not respected'; END IF;
  INSERT INTO pg_temp.hilltop_diagnostic_results VALUES ('queue claims, stale claimant rejection and retry backoff','PASS');
END $enquiry$;
RESET ROLE;

-- No real inbox delivery, external storage access, or multi-session concurrency tested.
INSERT INTO pg_temp.hilltop_diagnostic_results
SELECT 'schema and function access', CASE WHEN
  to_regprocedure('public.resolve_enquiry_email_notification(uuid,boolean,text)') IS NULL
  AND NOT has_function_privilege('anon','public.admin_publish_property(uuid,timestamptz,boolean,boolean)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.claim_enquiry_email_notifications(uuid,integer)','EXECUTE')
  AND has_function_privilege('service_role','public.resolve_enquiry_email_notification(uuid,uuid,boolean,text)','EXECUTE')
  AND (SELECT relrowsecurity FROM pg_class WHERE oid='public.properties'::regclass)
  AND (SELECT relrowsecurity FROM pg_class WHERE oid='public.enquiry_email_notifications'::regclass)
  THEN 'PASS' ELSE 'FAIL' END;
DO $final$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.hilltop_diagnostic_results WHERE result='FAIL') THEN RAISE EXCEPTION 'Diagnostic privilege check failed'; END IF;
END $final$;
SELECT test,result FROM pg_temp.hilltop_diagnostic_results ORDER BY test;
ROLLBACK;
