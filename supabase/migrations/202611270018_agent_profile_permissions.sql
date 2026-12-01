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
