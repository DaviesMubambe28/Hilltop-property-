begin;
revoke insert, update, delete, truncate, references, trigger on table public.profiles from public, anon, authenticated;
revoke update (id, full_name, phone, role, is_active, branch_id, created_at, updated_at) on public.profiles from public, anon, authenticated;
revoke insert (id, full_name, phone, role, is_active, branch_id, created_at, updated_at) on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

drop policy if exists profiles_self_read on public.profiles;
drop policy if exists profiles_self_update on public.profiles;
drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_self_read on public.profiles for select to authenticated
using (id = auth.uid() or public.is_admin());
create policy profiles_self_update on public.profiles for update to authenticated
using (id = auth.uid() and is_active)
with check (id = auth.uid() and is_active);

create or replace function public.has_active_profile()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles p where p.id=auth.uid() and p.is_active)
$$;
revoke all on function public.has_active_profile() from public, anon, authenticated;
grant execute on function public.has_active_profile() to authenticated;

create or replace function public.set_staff_access(
  target_user uuid, target_role public.app_role, target_branch uuid, active boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare existing public.profiles;
begin
  perform pg_catalog.pg_advisory_xact_lock(812047001);
  if not public.is_admin() then raise exception 'administrator required' using errcode='42501'; end if;
  if target_user is null or target_role is null or active is null then raise exception 'invalid access parameters' using errcode='22023'; end if;
  if target_user=auth.uid() then raise exception 'another administrator must manage your access' using errcode='42501'; end if;
  select * into existing from public.profiles where id=target_user for update;
  if not found then raise exception 'profile not found' using errcode='P0002'; end if;
  if target_branch is not null and not exists(select 1 from public.branches where id=target_branch and is_active) then raise exception 'invalid active branch' using errcode='22023'; end if;
  if existing.role='admin' and existing.is_active and (target_role<>'admin' or not active)
    and (select count(*) from public.profiles where role='admin' and is_active)<=1 then raise exception 'last administrator cannot be removed' using errcode='42501'; end if;
  if target_role='agent' and not exists(select 1 from public.agents where profile_id=target_user) then raise exception 'agent record required' using errcode='22023'; end if;
  if existing.role='agent' and target_role<>'agent' then raise exception 'agent offboarding required' using errcode='42501'; end if;
  update public.profiles set role=target_role,branch_id=target_branch,is_active=active where id=target_user;
  if target_role='agent' then
    update public.agents set branch_id=target_branch,is_published=case when active then is_published else false end where profile_id=target_user;
  end if;
  if existing.branch_id is distinct from target_branch then
    insert into public.audit_logs(actor_id,action,table_name,record_id,old_data,new_data)
    values(auth.uid(),'staff_branch_update','profiles',target_user,jsonb_build_object('branch_id',existing.branch_id),jsonb_build_object('branch_id',target_branch));
  end if;
end $$;
revoke all on function public.set_staff_access(uuid,public.app_role,uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_staff_access(uuid,public.app_role,uuid,boolean) to authenticated;
revoke all on function public.set_staff_role(uuid,public.app_role,boolean) from public,anon,authenticated;
create or replace function public.set_staff_activation(target_user uuid, active boolean)
returns void language plpgsql security definer set search_path='' as $$
declare target public.profiles;
begin
  perform pg_catalog.pg_advisory_xact_lock(812047001);
  if not public.is_admin() or active is null then
    raise exception 'administrator required' using errcode='42501';
  end if;
  select * into target from public.profiles where id=target_user for update;
  if not found then raise exception 'profile not found' using errcode='P0002'; end if;
  perform public.set_staff_access(target.id,target.role,target.branch_id,active);
end $$;
revoke all on function public.set_staff_activation(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_staff_activation(uuid,boolean) to authenticated;
commit;
