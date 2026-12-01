-- Hilltop V1.0: narrowly scoped least-privilege correction.
-- Apply only after production change approval. Safe to repeat.
-- Does not change rows, RLS policies, normal CRUD grants, or migration 030.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public
FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
REVOKE TRUNCATE ON TABLES FROM anon, authenticated;

DO $hardening$
BEGIN
    BEGIN
        ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public
        REVOKE TRUNCATE ON TABLES FROM anon, authenticated;
    EXCEPTION WHEN insufficient_privilege THEN
        RAISE WARNING 'Managed supabase_admin default privileges could not be changed; review separately.';
    END;

    IF EXISTS (
        SELECT 1 FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
        AND (has_table_privilege('anon', c.oid, 'TRUNCATE')
             OR has_table_privilege('authenticated', c.oid, 'TRUNCATE'))
    ) THEN
        RAISE EXCEPTION 'Client TRUNCATE privilege remains; rolling back security correction';
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_default_acl d
        JOIN pg_namespace n ON n.oid = d.defaclnamespace
        CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE d.defaclrole = 'postgres'::regrole
          AND n.nspname = 'public' AND d.defaclobjtype = 'r'
          AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole)
          AND a.privilege_type = 'TRUNCATE'
    ) THEN
        RAISE EXCEPTION 'postgres public default TRUNCATE grants remain';
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_default_acl d
        JOIN pg_namespace n ON n.oid = d.defaclnamespace
        CROSS JOIN LATERAL aclexplode(d.defaclacl) a
        WHERE d.defaclrole = 'supabase_admin'::regrole
          AND n.nspname = 'public' AND d.defaclobjtype = 'r'
          AND a.grantee IN ('anon'::regrole, 'authenticated'::regrole)
          AND a.privilege_type = 'TRUNCATE'
    ) THEN
        RAISE WARNING 'Managed supabase_admin public default TRUNCATE grants remain; future managed tables require review.';
    END IF;
END;
$hardening$;
COMMIT;
