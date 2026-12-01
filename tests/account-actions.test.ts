import { describe, expect, it } from 'vitest';
import { createAccountActionGate, requireAccountRecordId } from '../src/account-actions';

describe('account mutation gate', () => {
  it('blocks a rapid second mutation until the first releases', () => {
    const gate = createAccountActionGate();
    const signal = new AbortController().signal;
    const release = gate.acquire(signal)!;
    expect(gate.busy()).toBe(true);
    expect(gate.acquire(signal)).toBeNull();
    release();
    expect(gate.busy()).toBe(false);
    expect(gate.acquire(signal)).toBeTypeOf('function');
  });
  it('rejects an invalidated session', () => {
    const gate = createAccountActionGate();
    const controller = new AbortController();
    controller.abort();
    expect(gate.acquire(controller.signal)).toBeNull();
    expect(gate.busy()).toBe(false);
  });
  it('does not release a later action when an old release is called twice', () => {
    const gate = createAccountActionGate();
    const signal = new AbortController().signal;
    const release = gate.acquire(signal)!;
    release();
    const next = gate.acquire(signal)!;
    release();
    expect(gate.busy()).toBe(true);
    next();
    expect(gate.busy()).toBe(false);
  });
});

describe('account persistence confirmation', () => {
  it('accepts a valid record ID', () => {
    const id = '10000000-0000-4000-8000-000000000001';
    expect(requireAccountRecordId({ id })).toBe(id);
  });
  it.each([null, undefined, {}, [], { id: '' }, { id: 42 }, { id: 'not-a-uuid' }].map(row => ({ row })))('rejects malformed record $row', ({ row }) => {
    expect(() => requireAccountRecordId(row)).toThrow('Account record could not be confirmed.');
  });
});
