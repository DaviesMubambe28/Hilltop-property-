begin;
select plan(5);
select is(has_column_privilege('authenticated','public.profiles','full_name','UPDATE'),true,'name writable');
select is(has_column_privilege('authenticated','public.profiles','role','UPDATE'),false,'role protected');
select is(has_column_privilege('authenticated','public.profiles','is_active','UPDATE'),false,'activation protected');
select is(has_column_privilege('authenticated','public.profiles','branch_id','UPDATE'),false,'branch protected');
select is(has_column_privilege('authenticated','public.system_notifications','body','UPDATE'),false,'notification body immutable');
select * from finish();
rollback;
