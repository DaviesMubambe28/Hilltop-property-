/** Accept only a single, explicit invite token. Never infer the type from a session. */
export function readInviteToken(search: string): string | null {
  const params = new URLSearchParams(search);
  const tokens = params.getAll('token_hash');
  const types = params.getAll('type');
  if (tokens.length !== 1 || types.length !== 1 || types[0] !== 'invite') return null;
  const token = tokens[0];
  return token && !/\s/.test(token) ? token : null;
}

type InviteIdentity = {
  user: { id: string };
  profile: { id: string; role: string; is_active: boolean };
};

/** Both the authenticated user and the active agent profile must match the OTP user. */
export function isActiveInvitedAgent(identity: InviteIdentity | null, expectedId: string): boolean {
  return Boolean(expectedId && identity && identity.user.id === expectedId &&
    identity.profile.id === expectedId && identity.profile.role === 'agent' &&
    identity.profile.is_active === true);
}
