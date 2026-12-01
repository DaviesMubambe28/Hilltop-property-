import { config } from './config';
import { buildSignInUrl } from './auth-navigation';
import { currentProfile } from './services/auth';
import {
  AccountAccessError,
  reportAccountFailure,
  type AccountAccessStage,
} from './account-access';
import { requireSupabase } from './supabase';
import { createAccountSessionScope } from './account-session';

const main = document.querySelector<HTMLElement>('.account-main');
const state = document.querySelector<HTMLElement>('#account-entry-state');
const signOutButton = document.querySelector<HTMLButtonElement>('#account-signout');

if (main) main.hidden = true;
if (signOutButton) {
  signOutButton.hidden = true;
  signOutButton.addEventListener('click', () => {
    location.href = '/sign-out.html';
  });
}
const scope = createAccountSessionScope();

function clearPrivateAccount(): void {
  if (main) {
    main.hidden = true;
    delete main.dataset.verifiedUserId;
    main.replaceChildren();
  }
}

function sessionChanged(): void {
  scope.invalidate();
  clearPrivateAccount();
  if (signOutButton) signOutButton.hidden = true;
  showState('Session changed.', 'Sign in again to access your account.', false);
  window.setTimeout(() => location.replace(buildSignInUrl('/account.html')), 0);
}

if (config) {
  const subscription = requireSupabase().auth.onAuthStateChange((event, session) => {
    if (scope.signal.aborted) return;
    if (event === 'SIGNED_OUT' || !scope.observe(session?.user.id ?? null)) {
      sessionChanged();
    }
  });
  window.addEventListener('pagehide', () => {
    scope.invalidate();
    clearPrivateAccount();
    subscription.data.subscription.unsubscribe();
  }, { once: true });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
}

function showState(heading: string, description: string, allowRetry = true): void {
  if (main) main.hidden = true;
  if (!state) return;
  state.hidden = false;
  state.removeAttribute('aria-busy');
  state.replaceChildren();
  const label = document.createElement('p');
  label.className = 'eyebrow';
  label.textContent = 'MY HILLTOP';
  const title = document.createElement('h1');
  title.textContent = heading;
  const copy = document.createElement('p');
  copy.textContent = description;
  const actions = document.createElement('div');
  actions.className = 'account-state-actions';
  if (allowRetry) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'button button-yellow';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => location.reload());
    actions.append(retry);
  }
  const home = document.createElement('a');
  home.className = 'button button-dark';
  home.href = '/';
  home.textContent = 'Return home';
  actions.append(home);
  state.append(label, title, copy, actions);
}

async function withAccountTimeout<T>(
  operation: Promise<T>,
  stage: AccountAccessStage,
  timeoutMs=12000,
): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([operation,new Promise<T>((_,reject)=>{
      timer=window.setTimeout(()=>reject(new AccountAccessError(stage,{code:'account_timeout',status:408})),timeoutMs);
    })]);
  } finally {
    if(timer!==undefined) window.clearTimeout(timer);
  }
}

async function initializeAccount() {
  if (scope.signal.aborted) return;
  if (!config) {
    showState(
      'Account services are not connected.',
      'You can still browse properties or contact Hilltop for assistance.',
      false,
    );
    return;
  }
  let stage: AccountAccessStage = 'auth-user';
  try {
    const session = await withAccountTimeout(currentProfile(), 'auth-user');
    if (scope.signal.aborted) return;
    if (!session) {
      location.replace(buildSignInUrl('/account.html'));
      return;
    }
    if (!scope.bind(session.user.id)) {
      sessionChanged();
      return;
    }
    if (signOutButton) signOutButton.hidden = false;
    if (!session.profile.is_active) {
      showState('Your account is unavailable.', 'Please contact Hilltop for assistance.', false);
      return;
    }
    stage = 'account-import';
    const accountModule = await withAccountTimeout(import('./account'), 'account-import');
    if (scope.signal.aborted) return;
    stage = 'account-initialize';
    await withAccountTimeout(accountModule.mountAccount(session, scope.signal), 'account-initialize');
    if (scope.signal.aborted) return;
    if(main)main.dataset.verifiedUserId=session.user.id;
    if (state) state.hidden = true;
    if (main) main.hidden = false;
  } catch (error) {
    if (scope.signal.aborted) return;
    scope.invalidate();
    clearPrivateAccount();
    reportAccountFailure(stage, error);
    const failedStage = error instanceof AccountAccessError ? error.stage : stage;
    if (failedStage === 'profile-read') {
      if (signOutButton) signOutButton.hidden = false;
      showState(
        'We could not load your profile.',
        'Your account information is temporarily unavailable. Try again or sign out and sign in again.',
      );
    } else if (failedStage === 'auth-user') {
      showState('We could not verify your session.', 'Check your connection and try again.');
    } else {
      showState(
        'We could not open your account.',
        'Some account services are temporarily unavailable. Please try again.',
      );
    }
  }
}

void initializeAccount();
