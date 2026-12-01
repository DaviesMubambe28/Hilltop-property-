import { describe, expect, it, vi } from 'vitest';
import { loadWorkspacePanels } from '../src/workspace-panels';

describe('workspace panel loading', () => {
  it('keeps a failed panel isolated while allowing other panels to load', async () => {
    const loaded: string[] = [];
    const failed: string[] = [];
    await loadWorkspacePanels([
      { name: 'properties', load: async () => { loaded.push('properties'); } },
      { name: 'enquiries', load: async () => { throw new Error('HTTP 401'); } },
    ], panel => failed.push(panel), () => true);

    expect(loaded).toEqual(['properties']);
    expect(failed).toEqual(['enquiries']);
  });

  it('does not start or report panel work after the session is stale', async () => {
    const load = vi.fn(async () => {});
    const onFailure = vi.fn();
    await loadWorkspacePanels([{ name: 'properties', load }], onFailure, () => false);

    expect(load).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });
});
