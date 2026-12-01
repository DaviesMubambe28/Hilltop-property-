-- Local acceptance and owner approval required before hosted application.
begin;

-- Hosted permission diagnostics: direct agent branch edits bypass the synchronized RPC.
-- Keep the other contact/publication column grants from migration 018 intact.
revoke update (branch_id) on public.agents from public, anon, authenticated;

-- Staff branch lookups need only these columns. Do not open public contact
-- fields or anonymous access as part of a staff migration.
grant select (id, name, is_active) on public.branches to authenticated;
create policy branches_staff_lookup_scope on public.branches as restrictive
for select to authenticated using (public.is_staff());

-- The editor currently reads whole draft rows. Restrict the new read grant
-- to active admin/editor profiles, including when a row is published.
-- Public CMS read APIs are intentionally outside this staff change.
grant select on public.pages, public.articles to authenticated;
create policy pages_staff_read_scope on public.pages as restrictive
for select to authenticated using (public.is_staff());
create policy articles_staff_read_scope on public.articles as restrictive
for select to authenticated using (public.is_staff());

-- The admin activity list needs metadata and actor relation, not audit JSON.
-- Existing audit_admin_read and active_profile_required policies remain in force.
grant select (id, actor_id, action, table_name, created_at)
  on public.audit_logs to authenticated;

create function public.admin_reassign_agent_branch(p_agent uuid,p_expected_profile_branch uuid,p_expected_agent_branch uuid,p_branch uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.agents; p public.profiles;
begin
  perform pg_catalog.pg_advisory_xact_lock(812047001);
  if not public.is_admin() then raise exception 'administrator required' using errcode='42501'; end if;
  select * into a from public.agents where id=p_agent;
  if not found or a.profile_id is null then raise exception 'agent not found' using errcode='P0002'; end if;
  select * into p from public.profiles where id=a.profile_id for update;
  if not found or p.role <> 'agent' then raise exception 'agent profile required' using errcode='42501'; end if;
  select * into a from public.agents where id=p_agent and profile_id=p.id for update;
  if not found or p.branch_id is distinct from p_expected_profile_branch or a.branch_id is distinct from p_expected_agent_branch then raise exception 'branch changed; refresh' using errcode='40001'; end if;
  if p_branch is not null then
    perform 1 from public.branches where id=p_branch and is_active for share;
    if not found then raise exception 'active branch required' using errcode='22023'; end if;
  end if;
  update public.profiles set branch_id=p_branch where id=p.id;
  update public.agents set branch_id=p_branch where id=a.id;
  insert into public.audit_logs(actor_id,action,table_name,record_id,old_data,new_data) values(auth.uid(),'staff_branch_update','profiles',p.id,jsonb_build_object('branch_id',p.branch_id,'agent_branch_id',a.branch_id),jsonb_build_object('branch_id',p_branch));
  return jsonb_build_object('id',a.id,'profile_id',p.id,'branch_id',p_branch,'is_active',p.is_active);
end $$;
revoke all on function public.admin_reassign_agent_branch(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_reassign_agent_branch(uuid,uuid,uuid,uuid) to authenticated;

-- Assigned properties are readable by their active responsible agent; draft editing remains creator-scoped.
create policy properties_agent_assigned_read on public.properties for select to authenticated
using(public.is_agent() and exists(select 1 from public.agents a where a.id=properties.agent_id and a.profile_id=auth.uid()));

-- Agents may read only follow-ups assigned to them on their assigned enquiries.
create policy follow_ups_agent_assigned_read on public.follow_ups for select to authenticated
using(public.is_agent() and staff_id=auth.uid() and exists(select 1 from public.enquiries e where e.id=follow_ups.enquiry_id and e.assigned_to=auth.uid()));

-- Invitation timestamps are authentication evidence, not email delivery or password setup evidence.
create function public.admin_agent_invitation_overview()
returns table(agent_id uuid, invited_at timestamptz, email_confirmed_at timestamptz,last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'administrator required' using errcode='42501'; end if;
  return query select a.id,u.invited_at,u.email_confirmed_at,u.last_sign_in_at from public.agents a join auth.users u on u.id=a.profile_id order by u.invited_at desc nulls last,a.id limit 1000;
end $$;
revoke all on function public.admin_agent_invitation_overview() from public,anon,authenticated;
grant execute on function public.admin_agent_invitation_overview() to authenticated;

-- Only admins can publish, delete or create CMS entries; editors may update existing drafts.
create policy pages_editor_draft_update on public.pages as restrictive for update to authenticated using(public.is_admin() or (public.is_staff() and not is_published)) with check(public.is_admin() or (public.is_staff() and not is_published));
create policy articles_editor_draft_update on public.articles as restrictive for update to authenticated using(public.is_admin() or (public.is_staff() and not is_published)) with check(public.is_admin() or (public.is_staff() and not is_published));
create policy pages_admin_insert on public.pages as restrictive for insert to authenticated with check(public.is_admin());
create policy articles_admin_insert on public.articles as restrictive for insert to authenticated with check(public.is_admin());
create policy pages_admin_delete on public.pages as restrictive for delete to authenticated using(public.is_admin());
create policy articles_admin_delete on public.articles as restrictive for delete to authenticated using(public.is_admin());

create function public.editor_save_content_draft(p_kind text,p_id uuid,p_version timestamptz,p_title text,p_body text,p_extra text,p_meta_description text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='editor' and is_active) then raise exception 'editor required' using errcode='42501'; end if;
  if p_version is null or p_title is null or char_length(btrim(p_title)) not between 2 and 180 or p_body is null or char_length(p_body)>50000 or char_length(coalesce(p_extra,''))>500 or char_length(coalesce(p_meta_description,''))>160 then raise exception 'invalid content' using errcode='22023'; end if;
  if p_kind='pages' then
    if char_length(coalesce(p_extra,''))>70 then raise exception 'invalid meta title' using errcode='22023'; end if;
    update public.pages p set title=btrim(p_title),body=p_body,meta_title=nullif(btrim(p_extra),''),meta_description=nullif(btrim(p_meta_description),'') where p.id=p_id and not p.is_published and p.updated_at=p_version returning to_jsonb(p) into result;
  elsif p_kind='articles' then
    update public.articles a set title=btrim(p_title),body=p_body,excerpt=coalesce(p_extra,'') where a.id=p_id and not a.is_published and a.updated_at=p_version returning to_jsonb(a) into result;
  else raise exception 'invalid content kind' using errcode='22023'; end if;
  if result is null then raise exception 'draft changed or unavailable' using errcode='40001'; end if;
  insert into public.audit_logs(actor_id,action,table_name,record_id,new_data) values(auth.uid(),'editor_draft_update',p_kind,p_id,jsonb_build_object('updated_at',result->'updated_at'));
  return result;
end $$;
revoke all on function public.editor_save_content_draft(text,uuid,timestamptz,text,text,text,text) from public,anon,authenticated;
grant execute on function public.editor_save_content_draft(text,uuid,timestamptz,text,text,text,text) to authenticated;

create function public.editor_update_image_alt(p_image uuid,p_expected_alt text,p_alt text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare img public.property_images; parent public.properties;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='editor' and is_active) then raise exception 'editor required' using errcode='42501'; end if;
  if p_alt is null or char_length(btrim(p_alt)) not between 1 and 250 then raise exception 'invalid alternative text' using errcode='22023'; end if;
  select * into img from public.property_images where id=p_image;
  if not found then raise exception 'image unavailable' using errcode='P0002'; end if;
  select * into parent from public.properties where id=img.property_id for update;
  if not found or parent.status='published' or parent.review_status not in ('submitted','under_review','changes_requested') then raise exception 'review image required' using errcode='42501'; end if;
  update public.property_images i set alt_text=btrim(p_alt) where i.id=p_image and i.property_id=parent.id and i.alt_text is not distinct from p_expected_alt returning * into img;
  if not found then raise exception 'image changed; refresh' using errcode='40001'; end if;
  insert into public.audit_logs(actor_id,action,table_name,record_id,new_data) values(auth.uid(),'editor_image_alt_update','property_images',p_image,jsonb_build_object('alt_text',img.alt_text));
  return jsonb_build_object('id',img.id,'alt_text',img.alt_text);
end $$;
revoke all on function public.editor_update_image_alt(uuid,text,text) from public,anon,authenticated;
grant execute on function public.editor_update_image_alt(uuid,text,text) to authenticated;
create function public.editor_recent_activity()
returns table(action text,table_name text,record_id uuid,created_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='editor' and is_active) then raise exception 'editor required' using errcode='42501'; end if;
  return query select l.action,l.table_name,l.record_id,l.created_at from public.audit_logs l where l.actor_id=auth.uid() and l.action in ('editor_draft_update','editor_image_alt_update','editor_draft_create','editor_image_reorder') order by l.created_at desc limit 50;
end $$;
revoke all on function public.editor_recent_activity() from public,anon,authenticated;
grant execute on function public.editor_recent_activity() to authenticated;
-- Staff completion candidate: no new direct writes or publication grants.
alter table public.articles add column meta_title text check (char_length(meta_title)<=70),
  add column meta_description text check (char_length(meta_description)<=160);

create function public.agent_performance_report(p_days integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); since_at timestamptz; result jsonb;
begin
  if not public.is_agent() then raise exception 'active agent required' using errcode='42501'; end if;
  if p_days is null or p_days not in (30,90,365) then raise exception 'invalid report period' using errcode='22023'; end if;
  since_at:=now()-make_interval(days=>p_days);
  select jsonb_build_object('days',p_days,'portfolio',
    (select count(*) from public.properties p where p.created_by=uid or exists(select 1 from public.agents a where a.id=p.agent_id and a.profile_id=uid)),
    'published',(select count(*) from public.properties p where (p.created_by=uid or exists(select 1 from public.agents a where a.id=p.agent_id and a.profile_id=uid)) and p.status='published' and p.review_status='published' and p.is_available),
    'enquiries', count(*), 'qualified',count(*) filter(where e.status='qualified'), 'closed',count(*) filter(where e.status='closed'),
    'spam',count(*) filter(where e.status='spam'),
    'viewings',(select count(*) from public.viewing_appointments v where v.assigned_to=uid and v.created_at>=since_at),
    'completed_viewings',(select count(*) from public.viewing_appointments v where v.assigned_to=uid and v.created_at>=since_at and v.status='completed'),
    'follow_ups',(select count(*) from public.follow_ups f join public.enquiries x on x.id=f.enquiry_id where f.staff_id=uid and x.assigned_to=uid and f.created_at>=since_at),
    'completed_follow_ups',(select count(*) from public.follow_ups f join public.enquiries x on x.id=f.enquiry_id where f.staff_id=uid and x.assigned_to=uid and f.created_at>=since_at and f.completed_at is not null))
  into result from public.enquiries e where e.assigned_to=uid and e.created_at>=since_at;
  return result;
end $$;
revoke all on function public.agent_performance_report(integer) from public,anon,authenticated;
grant execute on function public.agent_performance_report(integer) to authenticated;

create function public.editor_create_content_draft(p_kind text,p_id uuid,p_slug text,p_title text,p_body text,p_excerpt text,p_meta_title text,p_meta_description text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform 1 from public.profiles where id=auth.uid() and role='editor' and is_active for share;
  if not found then raise exception 'editor required' using errcode='42501'; end if;
  if p_kind is null or p_kind not in ('pages','articles') or p_id is null or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug)>100 or p_title is null or char_length(btrim(p_title)) not between 2 and 180 or p_body is null or char_length(p_body)>50000 or char_length(coalesce(p_excerpt,''))>500 or char_length(coalesce(p_meta_title,''))>70 or char_length(coalesce(p_meta_description,''))>160 then raise exception 'invalid draft' using errcode='22023'; end if;
  if p_kind='pages' then
    insert into public.pages as p(id,slug,title,body,meta_title,meta_description,is_published) values(p_id,p_slug,btrim(p_title),p_body,nullif(btrim(p_meta_title),''),nullif(btrim(p_meta_description),''),false) returning to_jsonb(p) into result;
  else
    insert into public.articles as a(id,author_id,slug,title,body,excerpt,meta_title,meta_description,is_published) values(p_id,auth.uid(),p_slug,btrim(p_title),p_body,coalesce(p_excerpt,''),nullif(btrim(p_meta_title),''),nullif(btrim(p_meta_description),''),false) returning to_jsonb(a) into result;
  end if;
  insert into public.audit_logs(actor_id,action,table_name,record_id) values(auth.uid(),'editor_draft_create',p_kind,p_id);
  return result;
end $$;
revoke all on function public.editor_create_content_draft(text,uuid,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.editor_create_content_draft(text,uuid,text,text,text,text,text,text) to authenticated;

create function public.editor_save_article_draft(p_id uuid,p_version timestamptz,p_title text,p_body text,p_excerpt text,p_meta_title text,p_meta_description text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform 1 from public.profiles where id=auth.uid() and role='editor' and is_active for share;
  if not found then raise exception 'editor required' using errcode='42501'; end if;
  if p_version is null or p_title is null or char_length(btrim(p_title)) not between 2 and 180 or p_body is null or char_length(p_body)>50000 or char_length(coalesce(p_excerpt,''))>500 or char_length(coalesce(p_meta_title,''))>70 or char_length(coalesce(p_meta_description,''))>160 then raise exception 'invalid article' using errcode='22023'; end if;
  update public.articles a set title=btrim(p_title),body=p_body,excerpt=coalesce(p_excerpt,''),meta_title=nullif(btrim(p_meta_title),''),meta_description=nullif(btrim(p_meta_description),'') where a.id=p_id and not a.is_published and a.updated_at=p_version returning to_jsonb(a) into result;
  if result is null then raise exception 'draft changed or unavailable' using errcode='40001'; end if;
  insert into public.audit_logs(actor_id,action,table_name,record_id) values(auth.uid(),'editor_draft_update','articles',p_id);
  return result;
end $$;
revoke all on function public.editor_save_article_draft(uuid,timestamptz,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.editor_save_article_draft(uuid,timestamptz,text,text,text,text,text) to authenticated;

-- Reorder only an entire unpublished review gallery. Keep the existing primary image unchanged.
create function public.editor_reorder_review_images(p_property uuid,p_expected uuid[],p_order uuid[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare parent public.properties; current_ids uuid[]; sorted_ids uuid[]; sorted_requested uuid[];
begin
  perform 1 from public.profiles where id=auth.uid() and role='editor' and is_active for share;
  if not found then raise exception 'editor required' using errcode='42501'; end if;
  select * into parent from public.properties where id=p_property for update;
  if not found or parent.status='published' or parent.review_status not in ('submitted','under_review','changes_requested') then raise exception 'review gallery required' using errcode='42501'; end if;
  perform 1 from public.property_images where property_id=p_property order by id for update;
  select array_agg(id order by position,id),array_agg(id order by id) into current_ids,sorted_ids from public.property_images where property_id=p_property;
  if current_ids is null or cardinality(current_ids)>100 or p_expected is distinct from current_ids then raise exception 'gallery changed; refresh' using errcode='40001'; end if;
  select array_agg(x order by x) into sorted_requested from unnest(p_order) as t(x);
  if sorted_requested is distinct from sorted_ids then raise exception 'invalid image order' using errcode='22023'; end if;
  update public.property_images i set position=(o.n-1)::integer from unnest(p_order) with ordinality as o(id,n) where i.property_id=p_property and i.id=o.id;
  insert into public.audit_logs(actor_id,action,table_name,record_id) values(auth.uid(),'editor_image_reorder','properties',p_property);
  return jsonb_build_object('property_id',p_property,'order',p_order);
end $$;
revoke all on function public.editor_reorder_review_images(uuid,uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.editor_reorder_review_images(uuid,uuid[],uuid[]) to authenticated;
commit;
