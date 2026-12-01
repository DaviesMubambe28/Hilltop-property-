begin;
select plan(3);
select is(has_table_privilege('authenticated','public.saved_properties','SELECT'),true,'saved property select available');
select is(has_column_privilege('authenticated','public.system_notifications','body','UPDATE'),false,'notification body immutable');
select is(has_column_privilege('authenticated','public.profiles','role','UPDATE'),false,'customer role protected');
select * from finish();
rollback;
