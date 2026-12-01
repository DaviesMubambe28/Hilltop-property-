export function matchesWorkspaceSearch(values: unknown[], query: string): boolean {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const text = values.map(value => String(value ?? '').toLowerCase()).join(' ');
  return tokens.every(token => text.includes(token));
}
export function matchesSavedFields(value: unknown, expected: Record<string, unknown>): boolean {
  return !!value && typeof value === 'object' && Object.entries(expected).every(([key, field]) => (value as Record<string, unknown>)[key] === field);
}
export function invitationEvidence(value: {invited_at?: string|null; email_confirmed_at?: string|null; last_sign_in_at?: string|null} | undefined): string {
  if (!value) return 'Unavailable';
  if (value.last_sign_in_at) return 'Sign-in recorded';
  if (value.email_confirmed_at) return 'Email confirmed';
  return value.invited_at ? 'Invitation recorded' : 'No invitation recorded';
}
export function followUpState(completed: string|null, due: string, now = Date.now()): string {
  if (completed) return 'Completed';
  const timestamp = Date.parse(due);
  return !Number.isFinite(timestamp) ? 'Date unavailable' : timestamp < now ? 'Overdue' : 'Scheduled';
}

export function requireEditorProfile(value: unknown, expectedId: string): { id: string; full_name: string; phone: string | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Profile identity could not be verified.');
  }
  const row = value as Record<string, unknown>;
  if (!expectedId || row.id !== expectedId || typeof row.full_name !== 'string' ||
      (row.phone !== null && typeof row.phone !== 'string')) {
    throw new Error('Profile identity could not be verified.');
  }
  return { id: expectedId, full_name: row.full_name, phone: row.phone };
}
