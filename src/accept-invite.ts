import { requireSupabase } from './supabase';
import { config } from './config';
import { currentProfile, signOutCurrentSession } from './services/auth';
import { buildSignInUrl } from './auth-navigation';
import { readInviteToken, isActiveInvitedAgent } from './invitation-acceptance';

const form = document.querySelector<HTMLFormElement>('[data-invite-form]');
const feedback = document.querySelector<HTMLElement>('[role="status"]');
const say = (text: string) => { if (feedback) feedback.textContent = text; };
let expectedId: string | null = null;
let busy = false;
let complete = false;
if (form) form.hidden = true;

// Check the current session before attempting invitation cleanup.
async function clearInvitationSession(userId: string) {
  const session = await requireSupabase().auth.getSession();
  if (session.error) throw session.error;
  if (session.data.session?.user.id === userId) await signOutCurrentSession();
}

async function init() {
  const tokenHash = readInviteToken(location.search);
  history.replaceState(history.state, '', location.pathname);
  if (!config || !tokenHash) {
    say('This invitation is unavailable or invalid. Contact Hilltop for a new invitation.');
    return;
  }
  const client = requireSupabase();
  const prior = await client.auth.getSession();
  if (prior.error || prior.data.session) {
    say('Sign out of your existing account before accepting this invitation. Request a new link if needed.');
    return;
  }
  const accepted = await client.auth.verifyOtp({ token_hash: tokenHash, type: 'invite' });
  if (accepted.error || !accepted.data.user || !accepted.data.session) {
    say('This invitation is invalid or has expired.');
    return;
  }
  const inviteUserId = accepted.data.user.id;
  let verified: Awaited<ReturnType<typeof currentProfile>>;
  try {
    verified = await currentProfile();
  } catch {
    await clearInvitationSession(inviteUserId);
    say('Agent verification is unavailable. Contact Hilltop for a new invitation.');
    return;
  }
  if (!isActiveInvitedAgent(verified, inviteUserId)) {
    await clearInvitationSession(inviteUserId);
    say('This invitation is not connected to an active agent account.');
    return;
  }
  expectedId = inviteUserId;
  if (form) form.hidden = false;
  say('Invitation verified. Choose your password.');
  const subscription = client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT' || (session && expectedId && session.user.id !== expectedId)) {
      expectedId = null;
      if (form) form.hidden = true;
    }
  });
  window.addEventListener('beforeunload', () => subscription.data.subscription.unsubscribe(), { once: true });
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || complete || !expectedId) return;
    busy = true;
    const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (submit) submit.disabled = true;
    try {
      const data = new FormData(form);
      const password = String(data.get('password') ?? '');
      if (password.length < 8 || password !== data.get('confirm_password')) {
        say('Choose a matching password of at least 8 characters.');
        return;
      }
      const inviteUserId = expectedId;
      const current = await currentProfile();
      if (expectedId !== inviteUserId || !isActiveInvitedAgent(current, inviteUserId)) {
        expectedId = null;
        form.reset();
        form.hidden = true;
        await clearInvitationSession(inviteUserId);
        say('Invitation session or agent access changed. Contact Hilltop.');
        return;
      }
      const result = await client.auth.updateUser({ password });
      if (result.error) {
        say('Password could not be created. Please try again.');
        return;
      }
      if (result.data.user?.id !== inviteUserId || expectedId !== inviteUserId) {
        expectedId = null;
        form.reset();
        form.hidden = true;
        await clearInvitationSession(inviteUserId);
        say('Password update could not be confirmed. Contact Hilltop before retrying.');
        return;
      }
      complete = true;
      expectedId = null;
      form.reset();
      form.hidden = true;
      await clearInvitationSession(inviteUserId);
      location.replace(buildSignInUrl('/agent.html'));
    } catch {
      say(complete ? 'Password saved. Complete sign-out before signing in again.' : 'Invitation could not be completed.');
    } finally {
      busy = false;
      if (submit && !complete) submit.disabled = false;
    }
  });
}

void init().catch(() => say('Invitation verification is temporarily unavailable.'));
