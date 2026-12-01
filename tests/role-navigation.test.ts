import { describe, it, expect } from 'vitest';
import { roleDestination, isAccountRole } from '../src/role-navigation';

describe('role-aware destinations', () => {
  it.each([
    ['customer', '/account.html'],
    ['agent', '/agent.html'],
    ['editor', '/editor.html'],
    ['admin', '/admin.html'],
  ] as const)('routes %s', (role, path) => {
    expect(roleDestination(role, '/account.html')).toBe(path);
  });
  it('customer cannot choose admin', () => expect(roleDestination('customer', '/admin.html')).toBe('/account.html'));
  it('agent cannot choose editor', () => expect(roleDestination('agent', '/editor.html')).toBe('/agent.html'));
  it('handles encoded private route', () => expect(roleDestination('customer', '/%61dmin.html')).toBe('/account.html'));
  it('preserves property destination', () => expect(roleDestination('customer', '/property/example')).toBe('/property/example'));
  it('rejects unknown roles', () => {
    for (const role of [null, 'constructor', 'superuser', '']) expect(isAccountRole(role)).toBe(false);
  });
});
