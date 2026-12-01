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
