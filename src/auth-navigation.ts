const AUTH_ROUTES = new Set([
  '/sign-in.html', '/sign-up.html', '/forgot-password.html',
  '/reset-password.html', '/sign-out.html', '/accept-invite.html',
]);
const VALIDATION_ORIGIN = 'https://hilltop-return.invalid';

function validateReturnPath(value: string | null | undefined): string | null {
  if (!value || value !== value.trim() || !value.startsWith('/') || value.startsWith('//')) return null;
  if (Array.from(value).some(c => c.charCodeAt(0) <= 32 || c.charCodeAt(0) === 127 || c === '\\')) return null;
  try {
    const url = new URL(value, VALIDATION_ORIGIN);
    if (url.origin !== VALIDATION_ORIGIN || url.username || url.password) return null;
    if (!url.pathname.startsWith('/') || url.pathname.startsWith('//') || /%(?:2f|5c|00|0a|0d|25)/i.test(url.pathname)) return null;
    const decoded = decodeURIComponent(url.pathname).toLowerCase();
    if (decoded.startsWith('//') || AUTH_ROUTES.has(decoded) ||
        /^\/+((auth|login|logout)(\.html)?)(\/|$)/i.test(decoded)) return null;
    const destination = `${url.pathname}${url.search}${url.hash}`;
    if (new URL(destination, VALIDATION_ORIGIN).origin !== VALIDATION_ORIGIN) return null;
    return destination;
  } catch { return null; }
}

export function safeReturnPath(value: string | null | undefined, fallback = '/account.html'): string {
  return validateReturnPath(value) ?? validateReturnPath(fallback) ?? '/account.html';
}

export function buildSignInUrl(destination?: string | null): string {
  const returnTo = safeReturnPath(destination);
  return `/sign-in.html?${new URLSearchParams({ returnTo }).toString()}`;
}

export function buildAccountSignInUrl(): string {
  return buildSignInUrl('/account.html');
}

export function resolveAuthReturnPath(destination?: string | null): string {
  const safeDestination = safeReturnPath(destination, '/account.html');
  if (safeDestination === '/') return '/account.html';
  return safeDestination;
}

export type RegistrationNotice = 'complete' | 'check-email';

export function buildSignUpUrl(destination?: string | null): string {
  const returnTo = safeReturnPath(destination);
  return `/sign-up.html?${new URLSearchParams({ returnTo }).toString()}`;
}

export function buildRegistrationSignInUrl(
  destination: string | null | undefined,
  notice: RegistrationNotice,
): string {
  const params = new URLSearchParams({
    returnTo: safeReturnPath(destination),
    registration: notice,
  });
  return `/sign-in.html?${params.toString()}`;
}
