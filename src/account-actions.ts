/** One account mutation at a time for a single page lifetime. */
export function createAccountActionGate() {
  let owner: symbol | undefined;
  return {
    busy: () => owner !== undefined,
    acquire(signal: AbortSignal): (() => void) | null {
      if (signal.aborted || owner !== undefined) return null;
      const token = Symbol('account-action');
      owner = token;
      return () => { if (owner === token) owner = undefined; };
    },
  };
}

/** Reject malformed or empty success responses from insert operations. */
export function requireAccountRecordId(row: unknown): string {
  const id = row && typeof row === 'object' && 'id' in row ? row.id : null;
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error('Account record could not be confirmed.');
  }
  return id;
}
