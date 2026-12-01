begin;
select plan(2);
select is((select public from storage.buckets where id='property-media'),false,'property media private');
select is(has_function_privilege('anon','public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)','EXECUTE'),false,'anonymous storage finalization denied');
select * from finish();
rollback;
