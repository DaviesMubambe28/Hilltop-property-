begin;
select plan(3);
select is(has_function_privilege('anon','public.finalize_property_draft(uuid,timestamptz,uuid[],jsonb,boolean)','EXECUTE'),false,'anonymous draft RPC denied');
select is(has_table_privilege('authenticated','public.property_images','INSERT'),false,'direct image insert denied');
select is(has_table_privilege('authenticated','public.property_amenities','DELETE'),false,'direct amenities delete denied');
select * from finish();
rollback;
