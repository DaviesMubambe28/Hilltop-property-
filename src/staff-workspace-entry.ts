import { config } from './config';
import { startWorkspace } from './workspace-access';

const expectedRole = document.body.dataset.workspace as 'agent' | 'editor';
const entry = document.querySelector<HTMLElement>('#workspace-entry-state');

if (!config) {
  if (entry) {
    entry.innerHTML = '';
    const heading = document.createElement('h1');
    heading.textContent = 'Configuration unavailable.';
    const copy = document.createElement('p');
    copy.textContent = 'Authentication services are not configured.';
    entry.append(heading, copy);
  }
} else {
  void startWorkspace(expectedRole, async session => {
    const workspace = await import('./staff-workspace');
    await workspace.mountStaffWorkspace(session);
  });
}
