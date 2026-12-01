begin;
select plan(11);

select has_column('public','properties','show_on_homepage','homepage placement column exists');
select is((select show_on_homepage from public.properties limit 0), null,'homepage placement defaults are queryable');
select has_function('public','admin_publish_property','administrator publication RPC exists');
select is(
  has_function_privilege('anon','public.admin_publish_property(uuid,timestamptz,boolean,boolean)','EXECUTE'),
  false,
  'anonymous publication is revoked'
);
select is(
  has_function_privilege('authenticated','public.admin_publish_property(uuid,timestamptz,boolean,boolean)','EXECUTE'),
  true,
  'authenticated role can invoke guarded publication RPC'
);
select is(
  has_column_privilege('authenticated','public.properties','show_on_homepage','INSERT'),
  true,
  'authenticated draft insert can preserve homepage placement'
);
select is(
  has_column_privilege('authenticated','public.properties','show_on_homepage','UPDATE'),
  true,
  'authenticated placement update is allowed through authorization'
);
select is(
  has_column_privilege('authenticated','public.properties','is_featured','INSERT'),
  true,
  'featured placement insert privilege exists'
);
select is(
  has_column_privilege('authenticated','public.properties','is_featured','UPDATE'),
  true,
  'featured placement update privilege exists'
);
select is(
  has_column_privilege('authenticated','public.properties','title','INSERT'),
  true,
  'title draft creation remains authorized'
);
select is(
  has_table_privilege('authenticated','public.properties','DELETE'),
  false,
  'direct property deletion remains prohibited'
);

select * from finish();
rollback;
