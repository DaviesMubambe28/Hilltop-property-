import { requireSupabase } from '../supabase';

export function clearPropertyMediaCache() {
  /* Signed URLs are not persisted across sessions. */
}

export async function signedPropertyImageUrl(path: string): Promise<string> {
  if (!path || path.startsWith('/') || path.includes('..') || path.includes('\\')) {
    throw new Error('Invalid photograph path.');
  }
  const { data, error } = await requireSupabase().storage.from('property-media').createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw new Error('Photograph unavailable.');
  return data.signedUrl;
}

export async function resolvePropertyImage(path: string): Promise<string> {
  if (path.startsWith('/assets/') && !path.includes('..') && !path.includes('%') && !path.includes('\\')) return path;
  return signedPropertyImageUrl(path);
}
