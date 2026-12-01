import { safeReturnPath } from './auth-navigation';

export type AccountRole = 'customer' | 'agent' | 'editor' | 'admin';
export const ROLE_HOME: Readonly<Record<AccountRole, string>> = Object.freeze({
  customer: '/account.html', agent: '/agent.html', editor: '/editor.html', admin: '/admin.html',
});

export function isAccountRole(value: unknown): value is AccountRole {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_HOME, value);
}

export function roleDestination(role: AccountRole, requested?: string | null): string {
  const safe = safeReturnPath(requested);
  const pathname = decodeURIComponent(new URL(safe, 'https://hilltop-return.invalid').pathname).toLowerCase();
  const required = (['agent', 'editor', 'admin'] as const).find(r => ROLE_HOME[r] === pathname);
  if (required && required !== role) return ROLE_HOME[role];
  if (pathname === '/' || pathname === '/account.html') return ROLE_HOME[role];
  return safe;
}
