export function requirePersisted<T>(result: { data: T | null; error: unknown }, message: string): T {
  if (result.error || result.data === null || result.data === undefined) throw new Error(message);
  return result.data;
}
