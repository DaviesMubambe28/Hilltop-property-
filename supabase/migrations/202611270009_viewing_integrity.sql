begin;
revoke update (appointment_slot) on public.viewing_appointments from public,anon,authenticated;
drop trigger if exists set_viewing_appointment_slot on public.viewing_appointments;
create trigger set_viewing_appointment_slot before insert or update on public.viewing_appointments
for each row execute function public.set_appointment_slot();
alter table public.viewing_appointments add constraint confirmed_viewing_requires_assignee
check (status<>'confirmed' or assigned_to is not null) not valid;

drop trigger if exists validate_viewing_assignment on public.viewing_appointments;
create or replace function public.validate_viewing_assignment()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.status='proposed' and new.proposed_start is null then
    raise exception 'proposed viewing requires proposed time' using errcode='23514';
  end if;
  if new.status='confirmed' and coalesce(new.proposed_start,new.preferred_start)<=now()
    and (tg_op='INSERT' or old.status is distinct from new.status
      or new.proposed_start is distinct from old.proposed_start
      or new.preferred_start is distinct from old.preferred_start) then
    raise exception 'confirmed viewing time must be in the future' using errcode='23514';
  end if;
  if new.status='confirmed' and new.assigned_to is null then
    raise exception 'confirmed viewing requires assignee' using errcode='23514';
  end if;
  if new.assigned_to is not null and (tg_op='INSERT' or new.assigned_to is distinct from old.assigned_to
      or (new.status='confirmed' and old.status is distinct from new.status)) then
    if not exists(select 1 from public.profiles p where p.id=new.assigned_to and p.is_active
      and (p.role='admin' or (p.role='agent' and exists(select 1 from public.agents a where a.profile_id=p.id)))) then
      raise exception 'invalid active viewing assignee' using errcode='23514';
    end if;
  end if;
  if tg_op='UPDATE' and new.status is distinct from old.status and not (
    (old.status='requested' and new.status in ('confirmed','proposed','rejected','cancelled')) or
    (old.status='proposed' and new.status in ('confirmed','rejected','cancelled')) or
    (old.status='confirmed' and new.status in ('proposed','cancelled','completed'))
  ) then raise exception 'invalid viewing transition' using errcode='23514'; end if;
  return new;
end $$;
create trigger validate_viewing_assignment before insert or update on public.viewing_appointments
for each row execute function public.validate_viewing_assignment();
commit;
