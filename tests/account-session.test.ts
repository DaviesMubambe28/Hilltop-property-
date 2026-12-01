import { describe, expect, it } from 'vitest';
import { createAccountSessionScope } from '../src/account-session';

describe('account session lifetime', () => {
  it('accepts the observed account and same-account refresh events', () => {
    const scope = createAccountSessionScope();
    expect(scope.observe('customer-a')).toBe(true);
    expect(scope.bind('customer-a')).toBe(true);
    expect(scope.observe('customer-a')).toBe(true);
    expect(scope.signal.aborted).toBe(false);
  });
  it('invalidates an account switch before profile verification finishes', () => {
    const scope = createAccountSessionScope();
    scope.observe('customer-a');
    expect(scope.observe('customer-b')).toBe(false);
    expect(scope.bind('customer-a')).toBe(false);
    expect(scope.signal.aborted).toBe(true);
  });
  it('rejects a verified profile that conflicts with the observed account', () => {
    const scope = createAccountSessionScope();
    scope.observe('customer-b');
    expect(scope.bind('customer-a')).toBe(false);
    expect(scope.signal.aborted).toBe(true);
  });
  it('rejects a null session after verification', () => {
    const scope = createAccountSessionScope();
    expect(scope.bind('customer-a')).toBe(true);
    expect(scope.observe(null)).toBe(false);
    expect(scope.signal.aborted).toBe(true);
  });
  it('allows verification before the initial matching auth event', () => {
    const scope = createAccountSessionScope();
    expect(scope.bind('customer-a')).toBe(true);
    expect(scope.observe('customer-a')).toBe(true);
  });
  it('rejects a sign-in after a previously observed null session', () => {
    const scope = createAccountSessionScope();
    scope.observe(null);
    expect(scope.observe('customer-a')).toBe(false);
  });
  it('never reuses an invalidated lifetime, including the same account', () => {
    const scope = createAccountSessionScope();
    scope.bind('customer-a');
    scope.invalidate();
    expect(scope.bind('customer-a')).toBe(false);
    expect(scope.observe('customer-a')).toBe(false);
  });
  it('signals a delayed operation that its account is no longer current', async () => {
    const scope = createAccountSessionScope();
    scope.bind('customer-a');
    let finish!: () => void;
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    const result = delayed.then(() => scope.signal.aborted ? 'discarded' : 'rendered');
    scope.observe('customer-b');
    finish();
    expect(await result).toBe('discarded');
  });
});
