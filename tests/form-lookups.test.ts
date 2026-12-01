import { describe, expect, it, vi } from 'vitest';
import { createLookupTask } from '../src/form-lookups';

function controls() {
  const status = { textContent: '' as string | null };
  const listeners: Array<() => void> = [];
  const retry = {
    hidden: true,
    disabled: false,
    addEventListener: (_type: 'click', listener: () => void) => listeners.push(listener),
    click: () => listeners.forEach(listener => listener()),
  };
  return { status, retry };
}

describe('independent lookup task states', () => {
  it('distinguishes a permission failure from an empty successful result and retries', async () => {
    const { status, retry } = controls();
    const render = vi.fn();
    const load = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { code: '42501' }, status: 403 })
      .mockResolvedValueOnce({ data: [{ id: 'type-1', name: 'House' }], error: null, status: 200 });
    const task = createLookupTask({ operation: 'admin property types', label: 'Property types', status, retry, load, render });

    expect(await task.run()).toBe(false);
    expect(status.textContent).toContain('Could not load');
    expect(retry.hidden).toBe(false);
    expect(render).not.toHaveBeenCalled();

    await task.run();
    expect(status.textContent).toBe('Property types ready.');
    expect(retry.hidden).toBe(true);
    expect(render).toHaveBeenCalledWith([{ id: 'type-1', name: 'House' }]);
  });

  it('reports an empty result separately and deduplicates in-flight retries', async () => {
    const { status, retry } = controls();
    let resolve!: (value: { data: never[]; error: null; status: number }) => void;
    const load = vi.fn(() => new Promise<{ data: never[]; error: null; status: number }>(done => { resolve = done; }));
    const task = createLookupTask({ operation: 'property locations', label: 'Locations', status, retry, load, render: vi.fn() });

    const first = task.run();
    const duplicate = task.run();
    expect(load).toHaveBeenCalledTimes(1);
    resolve({ data: [], error: null, status: 200 });
    expect(await first).toBe(false);
    expect(await duplicate).toBe(false);
    expect(status.textContent).toContain('No locations are configured');
    expect(retry.hidden).toBe(false);
  });

  it('does not render a late result after the verified workspace session becomes stale', async () => {
    const { status, retry } = controls();
    let current = true;
    let resolve!: (value: { data: Array<{ id: string }>; error: null }) => void;
    const render = vi.fn();
    const task = createLookupTask({
      operation: 'staff property types', label: 'Property types', status, retry, render,
      isCurrent: () => current,
      load: () => new Promise<{ data: Array<{ id: string }>; error: null }>(done => { resolve = done; }),
    });
    const pending = task.run();
    current = false;
    resolve({ data: [{ id: 'type-1' }], error: null });
    expect(await pending).toBe(false);
    expect(render).not.toHaveBeenCalled();
  });
});
