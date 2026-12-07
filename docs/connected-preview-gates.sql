-- Read-only inspection. Run in Supabase SQL Editor for the existing project.
SELECT count(*) AS public_tables,
 count(*) FILTER (WHERE NOT c.relrowsecurity) AS tables_without_rls,
 count(*) FILTER (WHERE has_table_privilege('anon',c.oid,'TRUNCATE') OR has_table_privilege('authenticated',c.oid,'TRUNCATE')) AS tables_with_client_truncate
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p');

SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
WHERE table_schema='public' AND grantee IN ('anon','authenticated') AND privilege_type='TRUNCATE'
ORDER BY table_name,grantee;
