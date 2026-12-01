import { config } from './config';
import { currentProfile, type VerifiedAccountSession } from './services/auth';
import { isAccountRole, type AccountRole } from './role-navigation';
import { ROLE_HOME } from './role-navigation';
import { requireSupabase } from './supabase';
import { AccountAccessError, reportAccountFailure } from './account-access';
import { createAccountSessionScope } from './account-session';

export async function requireWorkspaceRole(expected: AccountRole) {
  if (!config) return { state: 'unconfigured' as const };
  try {
    const session = await currentProfile();
    if (!session) return { state: 'unauthenticated' as const };
    if (!session.profile.is_active) return { state: 'inactive' as const };
    if (!isAccountRole(session.profile.role) || session.profile.role !== expected) {
      return { state: 'forbidden' as const, role: session.profile.role };
    }
    return { state: 'authorized' as const, session };
  } catch (error) {
    const stage = error instanceof AccountAccessError && error.stage === 'auth-user'
      ? 'auth-user' as const
      : 'profile-read' as const;
    reportAccountFailure(stage, error);
    return {
      state: 'unavailable' as const,
      stage,
    };
  }
}

export function renderAccessState(
  entry: HTMLElement,
  state: 'forbidden'|'inactive'|'unavailable'|'unconfigured',
  stage?: 'auth-user'|'profile-read'|'workspace-init',
): void {
  entry.hidden=false;
  entry.removeAttribute('aria-busy');
  entry.replaceChildren();
  const heading=document.createElement('h1');
  heading.textContent=state==='forbidden'?'Access denied.'
    :state==='inactive'?'This account is unavailable.'
    :state==='unconfigured'?'Configuration unavailable.'
    :stage==='workspace-init'?'The workspace could not be initialized.'
      :stage==='auth-user'?'Sign-in could not be verified.'
        :'Your account profile could not be loaded.';
  const copy=document.createElement('p');
  copy.textContent=state==='unconfigured'
    ?'Authentication services are not configured.'
    :state==='forbidden'
      ?'Use an account with the required workspace role.'
      :'Please retry or contact Hilltop for assistance.';
  const actions=document.createElement('div');
  const home=document.createElement('a');
  home.className='button button-dark';
  home.href='/';
  home.textContent='Return to website';
  actions.append(home);
  if(state==='unavailable'){
    const retry=document.createElement('button');
    retry.type='button';
    retry.className='button button-yellow';
    retry.textContent='Try again';
    retry.addEventListener('click',()=>location.reload());
    actions.prepend(retry);
  }
  entry.append(heading,copy,actions);
}

export async function startWorkspace(
  expected: AccountRole,
  mount: (session: VerifiedAccountSession) => Promise<void>,
): Promise<void> {
  const root = document.querySelector<HTMLElement>('#protected-workspace');
  const entry = document.querySelector<HTMLElement>('#workspace-entry-state');
  if (!root || !entry) return;
  root.hidden = true;
  root.inert = true;
  root.dataset.workspaceSessionValid = 'false';
  const scope = createAccountSessionScope();
  const signIn = () => `/sign-in.html?${new URLSearchParams({ returnTo: ROLE_HOME[expected] })}`;

  function clearWorkspace(): void {
    if (!root) return;
    scope.invalidate();
    root.dataset.workspaceSessionValid = 'false';
    delete root.dataset.verifiedUserId;
    root.hidden = true;
    root.inert = true;
    root.replaceChildren();
  }

  function sessionChanged(): void {
    clearWorkspace();
    if (entry) renderAccessState(entry, 'unavailable', 'auth-user');
    // Do not invoke auth methods inside the Supabase auth callback.
    window.setTimeout(() => location.replace(signIn()), 0);
  }

  if (!config) {
    clearWorkspace();
    renderAccessState(entry, 'unconfigured');
    return;
  }

  const subscription = requireSupabase().auth.onAuthStateChange((event, session) => {
    if (scope.signal.aborted) return;
    if (event === 'SIGNED_OUT' || !scope.observe(session?.user?.id ?? null)) {
      sessionChanged();
    }
  });
  window.addEventListener('pagehide', () => {
    clearWorkspace();
    subscription.data.subscription.unsubscribe();
  }, { once: true });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });

  try {
    const access = await requireWorkspaceRole(expected);
    if (scope.signal.aborted) return;
    if (access.state === 'unauthenticated') {
      clearWorkspace();
      location.replace(signIn());
      return;
    }
    if (access.state !== 'authorized') {
      clearWorkspace();
      renderAccessState(entry, access.state, access.state === 'unavailable' ? access.stage : undefined);
      return;
    }
    if (!scope.bind(access.session.user.id)) {
      sessionChanged();
      return;
    }
    root.dataset.verifiedUserId = access.session.user.id;
    await mount(access.session);
    if (scope.signal.aborted) return;
    const check = await requireWorkspaceRole(expected);
    if (scope.signal.aborted) return;
    if (check.state === 'authorized' && check.session.user.id !== access.session.user.id) {
      sessionChanged();
      return;
    }
    if (check.state !== 'authorized') {
      clearWorkspace();
      if (check.state === 'unauthenticated') {
        location.replace(signIn());
        return;
      }
      renderAccessState(entry, check.state,
        check.state === 'unavailable' ? check.stage : undefined);
      return;
    }
    entry.hidden = true;
    root.dataset.workspaceSessionValid = 'true';
    root.inert = false;
    root.hidden = false;
    window.dispatchEvent(new CustomEvent('workspace:ready'));
  } catch (error) {
    if (scope.signal.aborted) return;
    clearWorkspace();
    reportAccountFailure('account-initialize', error);
    renderAccessState(entry, 'unavailable', 'workspace-init');
  }
}
