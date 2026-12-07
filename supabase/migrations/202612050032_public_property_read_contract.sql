-- Restore the public listing read contract without exposing drafts or inactive listings.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS properties_public_read ON public.properties;
CREATE POLICY properties_public_read ON public.properties
  FOR SELECT TO anon, authenticated
  USING (
    status = 'published'
    AND review_status = 'published'
    AND is_available = true
  );

-- Public listing queries render the "Updated on" date. Grant only that missing
-- column; the remaining public property columns are granted by prior migrations.
GRANT SELECT (updated_at) ON public.properties TO anon;

COMMIT;
