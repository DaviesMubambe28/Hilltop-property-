select version from supabase_migrations.schema_migrations order by version;
select has_schema_privilege('authenticated','public','USAGE') as schema_access,
  has_table_privilege('authenticated','public.profiles','SELECT') as profile_select,
  has_column_privilege('authenticated','public.profiles','full_name','UPDATE') as name_update,
  has_column_privilege('authenticated','public.profiles','phone','UPDATE') as phone_update,
  has_column_privilege('authenticated','public.profiles','role','UPDATE') as role_update,
  has_column_privilege('authenticated','public.profiles','is_active','UPDATE') as active_update,
  has_column_privilege('authenticated','public.profiles','branch_id','UPDATE') as branch_update;
select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check
from pg_policies where schemaname in ('public','storage') order by schemaname,tablename,policyname;
select table_schema,table_name,grantee,privilege_type from information_schema.table_privileges
where table_schema in ('public','storage') and grantee in ('PUBLIC','anon','authenticated') order by table_name,grantee,privilege_type;
select table_schema,table_name,column_name,grantee,privilege_type from information_schema.column_privileges
where table_schema='public' and grantee in ('PUBLIC','anon','authenticated') order by table_name,column_name,grantee;
select id,public,file_size_limit,allowed_mime_types from storage.buckets
where id in ('property-media','verification-documents','owner-submission-documents');
select status,review_status,is_available,count(*) from public.properties group by status,review_status,is_available order by status,review_status,is_available;
select count(*) as confirmed_without_assignee from public.viewing_appointments where status='confirmed' and assigned_to is null;
select count(*) as active_administrators from public.profiles where role='admin' and is_active;
select count(*) as mismatched_image_paths from public.property_images where split_part(storage_path,'/',1)<>property_id::text;
