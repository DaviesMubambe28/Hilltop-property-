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
