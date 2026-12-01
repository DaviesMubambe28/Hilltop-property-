/** A single account-page lifetime; invalidation is irreversible. */
export function createAccountSessionScope() {
  const controller = new AbortController();
  let observed: string | null | undefined;
  let verified: string | undefined;

  function invalidate(): void {
    controller.abort();
  }

  function observe(userId: string | null): boolean {
    if (controller.signal.aborted) return false;
    if ((observed !== undefined && observed !== userId) ||
        (verified !== undefined && verified !== userId)) {
      invalidate();
      return false;
    }
    observed = userId;
    return true;
  }

  function bind(userId: string): boolean {
    if (controller.signal.aborted) return false;
    if (!userId || (observed !== undefined && observed !== userId) ||
        (verified !== undefined && verified !== userId)) {
      invalidate();
      return false;
    }
    verified = userId;
    return true;
  }

  return { signal: controller.signal, observe, bind, invalidate };
}
