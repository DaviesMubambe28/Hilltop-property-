import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  listener: undefined as ((event: string, session: { user: { id: string } } | null) => void) | undefined,
  unsubscribe: vi.fn(),
}));
vi.mock('../src/config', () => ({ config: { VITE_SUPABASE_URL: 'https://hilltop-test.invalid' } }));
vi.mock('../src/services/auth', () => ({ currentProfile: vi.fn() }));
vi.mock('../src/supabase', () => ({ requireSupabase: () => ({ auth: {
  onAuthStateChange: (listener: NonNullable<typeof auth.listener>) => {
    auth.listener = listener;
    return { data: { subscription: { unsubscribe: auth.unsubscribe } } };
  },
} }) }));

import { startWorkspace } from '../src/workspace-access';
import { currentProfile, type VerifiedAccountSession } from '../src/services/auth';

function session(id = 'staff-a', role = 'admin'): VerifiedAccountSession {
  return { user: { id }, profile: { id, full_name: 'Synthetic staff', role, is_active: true } } as VerifiedAccountSession;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function element() {
  return { hidden: false, inert: false, dataset: {} as Record<string, string>,
    replaceChildren: vi.fn(), removeAttribute: vi.fn(), append: vi.fn(), prepend: vi.fn(), addEventListener: vi.fn() };
}

let root: ReturnType<typeof element>;
let entry: ReturnType<typeof element>;
let listeners: Map<string, (event: { persisted?: boolean }) => void>;
const dispatch = vi.fn();
const redirect = vi.fn();
const reload = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(currentProfile).mockReset();
  auth.listener = undefined;
  root = element(); entry = element();
  listeners = new Map();
  vi.stubGlobal('document', {
    querySelector: (selector: string) => selector === '#protected-workspace' ? root : entry,
    createElement: element,
  });
  vi.stubGlobal('window', {
    addEventListener: (name: string, handler: (event: { persisted?: boolean }) => void) => listeners.set(name, handler),
    dispatchEvent: dispatch,
    setTimeout: vi.fn(),
  });
  vi.stubGlobal('location', { replace: redirect, reload });
  vi.stubGlobal('CustomEvent', class { constructor(public type: string) {} });
});
afterEach(() => vi.unstubAllGlobals());

function expectCleared() {
  expect(root.hidden).toBe(true);
  expect(root.inert).toBe(true);
  expect(root.dataset.workspaceSessionValid).toBe('false');
  expect(root.dataset.verifiedUserId).toBeUndefined();
  expect(root.replaceChildren).toHaveBeenCalled();
}

describe('shared staff workspace lifetime', () => {
  it('does not mount when sign-out precedes the first verification response', async () => {
    const pending = deferred<VerifiedAccountSession>();
    vi.mocked(currentProfile).mockReturnValueOnce(pending.promise);
    const mount = vi.fn(async () => {});
    const opening = startWorkspace('admin', mount);
    auth.listener?.('INITIAL_SESSION', { user: { id: 'staff-a' } });
    auth.listener?.('SIGNED_OUT', null);
    pending.resolve(session());
    await opening;
    expect(mount).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    expectCleared();
  });
  it('does not reopen when an account switch interrupts mounting', async () => {
    vi.mocked(currentProfile).mockResolvedValue(session());
    const entered = deferred<void>();
    const pending = deferred<void>();
    const opening = startWorkspace('admin', async () => { entered.resolve(); await pending.promise; });
    await entered.promise;
    auth.listener?.('SIGNED_IN', { user: { id: 'staff-b' } });
    pending.resolve();
    await opening;
    expect(currentProfile).toHaveBeenCalledTimes(1);
    expect(dispatch).not.toHaveBeenCalled();
    expectCleared();
  });
  it('discards a delayed second verification after a null session event', async () => {
    const entered = deferred<void>();
    const pending = deferred<VerifiedAccountSession>();
    vi.mocked(currentProfile).mockResolvedValueOnce(session('staff-a', 'agent'))
      .mockImplementationOnce(() => { entered.resolve(); return pending.promise; });
    const opening = startWorkspace('agent', async () => {});
    await entered.promise;
    auth.listener?.('TOKEN_REFRESHED', null);
    pending.resolve(session('staff-a', 'agent'));
    await opening;
    expect(dispatch).not.toHaveBeenCalled();
    expectCleared();
  });
  it('keeps an authorized workspace open during same-user token refresh', async () => {
    vi.mocked(currentProfile).mockResolvedValue(session('staff-a', 'editor'));
    await startWorkspace('editor', async () => {});
    auth.listener?.('TOKEN_REFRESHED', { user: { id: 'staff-a' } });
    expect(root.hidden).toBe(false);
    expect(root.inert).toBe(false);
    expect(root.dataset.workspaceSessionValid).toBe('true');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(root.replaceChildren).not.toHaveBeenCalled();
  });
  it('clears the protected DOM on pagehide and reloads a restored page', async () => {
    vi.mocked(currentProfile).mockResolvedValue(session());
    await startWorkspace('admin', async () => {});
    listeners.get('pagehide')?.({});
    expectCleared();
    expect(auth.unsubscribe).toHaveBeenCalledTimes(1);
    listeners.get('pageshow')?.({ persisted: true });
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('clears a mounted workspace when the second verification returns a different identity', async () => {
    vi.mocked(currentProfile).mockResolvedValueOnce(session()).mockResolvedValueOnce(session('staff-b'));
    await startWorkspace('admin', async () => {});
    expect(dispatch).not.toHaveBeenCalled();
    expectCleared();
  });
});
