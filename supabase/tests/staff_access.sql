begin;
select plan(3);
select is(has_function_privilege('authenticated','public.set_staff_access(uuid,public.app_role,uuid,boolean)','EXECUTE'),true,'staff RPC executable');
select is(has_function_privilege('authenticated','public.set_staff_activation(uuid,boolean)','EXECUTE'),true,'activation RPC executable');
select is(has_function_privilege('authenticated','public.set_staff_role(uuid,public.app_role,boolean)','EXECUTE'),false,'legacy role RPC revoked');
select * from finish();
rollback;
