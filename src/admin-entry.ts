import { config } from './config';
import { startWorkspace } from './workspace-access';

const layout = document.querySelector<HTMLElement>('.admin-layout');

if (!config) {
  const entry = document.querySelector<HTMLElement>('#workspace-entry-state');
  if (entry) {
    entry.innerHTML = '';
    const title = document.createElement('h1');
    title.textContent = 'Connect the staff workspace.';
    const copy = document.createElement('p');
    copy.textContent = 'Public Supabase environment variables are required.';
    entry.append(title, copy);
  }
  const protectedWorkspace = document.querySelector<HTMLElement>('#protected-workspace');
  if (protectedWorkspace) { protectedWorkspace.hidden = true; protectedWorkspace.inert = true; }
  if (layout) layout.innerHTML = `<main class="portal-state staff-state"><p class="eyebrow">Hilltop staff CMS</p><h1>Connect the staff workspace.</h1><p>Public Supabase environment variables are required before staff authentication and authorised operational data can load.</p><div><a class="button button-yellow" href="/">View public website</a></div></main>`;
  document.querySelector<HTMLButtonElement>('#admin-signout')?.remove();
} else {
  void startWorkspace('admin', async session => {
    const workspace = await import('./admin');
    await workspace.mountAdmin(session);
  });
}
