BEGIN;
SELECT plan(4);

SELECT ok(
  (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.properties'::regclass),
  'properties row-level security is enabled'
);

SELECT ok(
  has_column_privilege('anon', 'public.properties', 'updated_at', 'SELECT'),
  'anonymous catalogue reads may select the public updated_at field'
);

SELECT ok(
  EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'properties'
      AND policyname = 'properties_public_read'
      AND cmd = 'SELECT'
      AND 'anon' = ANY(roles)
      AND qual LIKE '%status%'
      AND qual LIKE '%review_status%'
      AND qual LIKE '%is_available%'
  ),
  'anonymous read policy is restricted to published and available listings'
);

SELECT ok(
  NOT has_column_privilege('anon', 'public.properties', 'created_by', 'SELECT'),
  'anonymous readers do not receive unrelated property columns'
);

SELECT * FROM finish();
ROLLBACK;
