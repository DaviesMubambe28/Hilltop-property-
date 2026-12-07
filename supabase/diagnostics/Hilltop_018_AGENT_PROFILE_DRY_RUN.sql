-- ROLLBACK ONLY. Do not put this file into supabase/migrations.
-- Use staging where possible. Confirm no external update webhooks before testing.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- Requires owner approval. Preserve all existing RLS and profile-scope triggers.
-- Install only if version 202611270018 is unused.

-- Both the administrator and agent UI use the authenticated PostgreSQL role.
-- Protect the three admin-only fields before granting the shared role access.
create or replace function public.enforce_agent_admin_fields()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and not coalesce(public.is_admin(), false) then
    raise exception 'Only administrators may update agent email, branch or publication status'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_agent_admin_fields() from public, anon, authenticated;

drop trigger if exists enforce_agent_admin_fields on public.agents;
create trigger enforce_agent_admin_fields
before update of email, branch_id, is_published on public.agents
for each row execute function public.enforce_agent_admin_fields();

grant update (name, title, phone, bio, email, branch_id, is_published)
  on table public.agents to authenticated;

-- Save the identity of an active administrator before switching to the agent.
SELECT set_config('hilltop.test.admin_id', coalesce((
  SELECT id::text FROM public.profiles WHERE role = 'admin' AND is_active = true
  ORDER BY id LIMIT 1
), ''), true);

SELECT set_config('request.jwt.claim.sub', '19103783-083f-4dfe-8eb9-d03b77caaeb2', true);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('request.jwt.claim.sub'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_rows integer;
  v_column text;
BEGIN
  IF NOT coalesce(public.is_agent(), false) THEN
    RAISE EXCEPTION 'Expected an active agent';
  END IF;
  UPDATE public.agents SET name = name, title = title, phone = phone, bio = bio
  WHERE profile_id = auth.uid();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'Expected one agent profile update, got %', v_rows; END IF;

  FOREACH v_column IN ARRAY ARRAY['email','branch_id','is_published'] LOOP
    BEGIN
      EXECUTE format('UPDATE public.agents SET %I = %I WHERE profile_id = auth.uid()', v_column, v_column);
      RAISE EXCEPTION 'Agent was not blocked from updating protected column %', v_column;
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;
  END LOOP;
  RAISE NOTICE 'PASS: agent own-profile update and all three protected-field restrictions';
END $$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', current_setting('hilltop.test.admin_id'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('request.jwt.claim.sub'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE v_rows integer;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN RAISE EXCEPTION 'No active administrator could be simulated'; END IF;
  UPDATE public.agents SET name = name, title = title, phone = phone, bio = bio,
    email = email, branch_id = branch_id, is_published = is_published
  WHERE id = 'ace0b321-a8a1-4889-95dc-da5517855b01';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'Expected one administrator profile update, got %', v_rows; END IF;
  RAISE NOTICE 'PASS: administrator can update and manage profile publication';
END $$;

RESET ROLE;
DO $$
BEGIN
  IF has_column_privilege('anon', 'public.agents', 'name', 'UPDATE')
     OR has_column_privilege('anon', 'public.agents', 'is_published', 'UPDATE') THEN
    RAISE EXCEPTION 'Anonymous update privileges unexpectedly present';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = 'agents' AND c.relrowsecurity) THEN
    RAISE EXCEPTION 'RLS is not enabled';
  END IF;
END $$;
SELECT true AS agent_profile_update_passed, true AS protected_fields_blocked,
       true AS admin_profile_update_passed, true AS rls_and_checked_anon_permissions_passed;
ROLLBACK;
