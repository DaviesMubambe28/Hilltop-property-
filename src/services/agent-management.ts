export interface AgentDirectoryRow {
  id: string;
  profile_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  is_published: boolean;
  branch: { name: string } | null;
  profile: { is_active: boolean } | null;
}

export function filterAgents(rows: AgentDirectoryRow[], search: string, access: string) {
  const term = search.trim().toLowerCase();
  return rows.filter(row => {
    const state = row.profile?.is_active;
    const matchesAccess = access === 'all' || (access === 'active' && state === true) || (access === 'inactive' && state === false) || (access === 'unknown' && typeof state !== 'boolean');
    return matchesAccess && [row.name,row.email,row.phone,row.title,row.branch?.name].some(value => String(value??'').toLowerCase().includes(term));
  });
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isInvitationReceipt(value: unknown): value is { userId: string; agentId: string } {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string,unknown>;
  return !row.error && typeof row.userId === 'string' && uuid.test(row.userId) && typeof row.agentId === 'string' && uuid.test(row.agentId);
}

type AgentDetails = { name: string; title: string|null; email: string|null; phone: string|null; bio: string|null };
export function matchesAgentDetails(value: unknown, id: string, expected: AgentDetails): boolean {
  if (!value || typeof value !== 'object') return false;
  const row=value as Record<string,unknown>;
  return row.id === id && Object.entries(expected).every(([key, val])=>row[key]===val);
}
