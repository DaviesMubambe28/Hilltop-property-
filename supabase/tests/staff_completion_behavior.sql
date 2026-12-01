-- STAGING ONLY. Paste the complete script into a fresh, isolated hosted project's SQL editor.
-- Requires migration 030, empty Auth and no live email workers. No email or storage calls.
begin;
do $$ begin
  if exists(select 1 from auth.users) or exists(select 1 from public.profiles) or exists(select 1 from public.enquiries) or exists(select 1 from public.agents) or exists(select 1 from public.pages) or exists(select 1 from public.articles) then
    raise exception 'Refusing synthetic staff tests on a nonempty database';
  end if;
  if exists(select 1 from cron.job where active) then raise exception 'Refusing tests with active scheduled jobs'; end if;
  if pg_get_functiondef('public.dispatch_viewing_email_notifications()'::regprocedure) like '%gqeysaqfholtxkkbvemy%' then raise exception 'Production dispatcher must be removed from staging'; end if;
end $$;
insert into auth.users(id,email,raw_user_meta_data) values
 ('61000000-0000-4000-8000-000000000001','admin@example.invalid','{"full_name":"Test Admin"}'),
 ('61000000-0000-4000-8000-000000000002','agent-a@example.invalid','{"full_name":"Test Agent A"}'),
 ('61000000-0000-4000-8000-000000000003','agent-b@example.invalid','{"full_name":"Test Agent B"}'),
 ('61000000-0000-4000-8000-000000000004','editor@example.invalid','{"full_name":"Test Editor"}'),
 ('61000000-0000-4000-8000-000000000005','customer@example.invalid','{"full_name":"Test Customer"}');
update public.profiles set role='admin' where id='61000000-0000-4000-8000-000000000001';
update public.profiles set role='agent' where id in ('61000000-0000-4000-8000-000000000002','61000000-0000-4000-8000-000000000003');
update public.profiles set role='editor' where id='61000000-0000-4000-8000-000000000004';
insert into public.branches(id,name,slug) values ('62000000-0000-4000-8000-000000000001','Synthetic branch','synthetic-branch');
insert into public.agents(id,profile_id,name,slug,is_published) values
 ('63000000-0000-4000-8000-000000000002','61000000-0000-4000-8000-000000000002','Test Agent A','test-agent-a',false),
 ('63000000-0000-4000-8000-000000000003','61000000-0000-4000-8000-000000000003','Test Agent B','test-agent-b',false);
insert into public.enquiries(type,assigned_to,name,email,message,status,consent,idempotency_key) values
 ('general','61000000-0000-4000-8000-000000000002','Synthetic A','a@example.invalid','Synthetic enquiry A','qualified',true,gen_random_uuid()),
 ('general','61000000-0000-4000-8000-000000000003','Synthetic B','b@example.invalid','Synthetic enquiry B','new',true,gen_random_uuid());
set local role authenticated;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000001',true);
do $$ declare r jsonb; begin
 r:=public.admin_reassign_agent_branch('63000000-0000-4000-8000-000000000002',null,null,'62000000-0000-4000-8000-000000000001');
 if r->>'branch_id' is distinct from '62000000-0000-4000-8000-000000000001' or r->>'is_active' is distinct from 'true' then raise exception 'Branch result mismatch'; end if;
 if not exists(select 1 from public.profiles p join public.agents a on a.profile_id=p.id where a.id='63000000-0000-4000-8000-000000000002' and p.branch_id=a.branch_id and p.branch_id='62000000-0000-4000-8000-000000000001') then raise exception 'Branch persistence mismatch'; end if;
 begin perform public.admin_reassign_agent_branch('63000000-0000-4000-8000-000000000002',null,null,null); raise exception 'Stale branch accepted'; exception when serialization_failure then null; end;
end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000002',true);
do $$ declare r jsonb; begin
 r:=public.agent_performance_report(30);
 if r->>'enquiries' is distinct from '1' or r->>'qualified' is distinct from '1' then raise exception 'Agent report isolation failed'; end if;
 begin perform public.admin_reassign_agent_branch('63000000-0000-4000-8000-000000000002',null,null,null); raise exception 'Agent reassignment permitted'; exception when insufficient_privilege then null; end;
 begin perform public.editor_create_content_draft('pages',gen_random_uuid(),'forbidden','Forbidden','','','',''); raise exception 'Agent CMS creation permitted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000003',true);
do $$ declare r jsonb; begin r:=public.agent_performance_report(30); if r->>'enquiries' is distinct from '1' or r->>'qualified' is distinct from '0' then raise exception 'Second agent report isolation failed'; end if; end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000004',true);
do $$ declare r jsonb; version timestamptz; article_id uuid:='64000000-0000-4000-8000-000000000001'; begin
 r:=public.editor_create_content_draft('articles',article_id,'synthetic-guide','Synthetic guide','Draft content','Excerpt','SEO title','SEO description');
 if r->>'is_published' is distinct from 'false' or r->>'meta_title' is distinct from 'SEO title' then raise exception 'Article creation mismatch'; end if;
 version:=(r->>'updated_at')::timestamptz;
 r:=public.editor_save_article_draft(article_id,version,'Changed title','Changed body','Excerpt','Changed SEO','SEO description');
 if r->>'meta_title' is distinct from 'Changed SEO' then raise exception 'SEO persistence mismatch'; end if;
 begin perform public.editor_save_article_draft(article_id,version-interval '1 second','Stale title','','','',''); raise exception 'Stale draft accepted'; exception when serialization_failure then null; end;
 begin update public.articles set is_published=true where id=article_id; raise exception 'Direct publication permitted'; exception when insufficient_privilege then null; end;
 begin perform public.agent_performance_report(30); raise exception 'Editor report permitted'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','61000000-0000-4000-8000-000000000005',true);
do $$ begin
 if exists(select 1 from public.articles) then raise exception 'Customer can see unpublished CMS'; end if;
 begin perform public.agent_performance_report(30); raise exception 'Customer report permitted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
select 'PASS: branch persistence, stale writes, agent isolation, CMS and SEO, role denials; all fixtures rolled back' as result;
rollback;
