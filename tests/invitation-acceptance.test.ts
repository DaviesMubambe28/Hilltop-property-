import { describe, it, expect } from 'vitest';
import { readInviteToken, isActiveInvitedAgent } from '../src/invitation-acceptance';

describe('invitation acceptance contract', () => {
  it('accepts a single explicit invite token', () => expect(readInviteToken('?token_hash=synthetic-token&type=invite')).toBe('synthetic-token'));
  it('does not treat ordinary confirmation as invite', () => expect(readInviteToken('?token_hash=synthetic-token&type=signup')).toBeNull());
  it.each(['', '?type=invite', '?token_hash=x', '?type=invite&token_hash=', '?type=invite&token_hash=%20x', '?type=invite&type=invite&token_hash=x', '?type=invite&token_hash=x&token_hash=y'])('rejects ambiguous or invalid query %s', query => expect(readInviteToken(query)).toBeNull());
  const identity = { user: { id: 'agent-a' }, profile: { id: 'agent-a', role: 'agent', is_active: true } };
  it('accepts the matching active agent', () => expect(isActiveInvitedAgent(identity, 'agent-a')).toBe(true));
  it('rejects an absent profile', () => expect(isActiveInvitedAgent(null, 'agent-a')).toBe(false));
  it('rejects a changed session', () => expect(isActiveInvitedAgent(identity, 'agent-b')).toBe(false));
  it('rejects a mismatched profile', () => expect(isActiveInvitedAgent({ ...identity, profile: { ...identity.profile, id: 'agent-b' } }, 'agent-a')).toBe(false));
  it('rejects a deactivated agent', () => expect(isActiveInvitedAgent({ ...identity, profile: { ...identity.profile, is_active: false } }, 'agent-a')).toBe(false));
  it.each(['customer', 'admin', 'editor'])('rejects non-agent role %s', role => expect(isActiveInvitedAgent({ ...identity, profile: { ...identity.profile, role } }, 'agent-a')).toBe(false));
});
