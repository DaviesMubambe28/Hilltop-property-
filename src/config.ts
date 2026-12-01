import { z } from 'zod';

const schema = z.object({
  VITE_SUPABASE_URL: z.string().url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(20),
  VITE_SITE_URL: z.string().url().default('http://localhost:4173'),
  VITE_WHATSAPP_NUMBER: z.string().regex(/^\d{8,15}$/).optional().or(z.literal('')),
  VITE_GA_MEASUREMENT_ID: z.string().optional(),
});

export type AppConfig = z.infer<typeof schema>;
const expectedProjectRef = 'gqeysaqfholtxkkbvemy';
const syntheticTestUrl = 'https://hilltop-test.invalid';
const syntheticTestKey = 'synthetic-public-test-key-only';

function isPublicSupabaseKey(value: string): boolean {
  if (value.startsWith('sb_secret_')) return false;
  const parts = value.split('.');
  if (parts.length !== 3) return value.startsWith('sb_publishable_');
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as {
      role?: string;
      ref?: string;
    };
    return payload.role === 'anon' && (!payload.ref || payload.ref === expectedProjectRef);
  } catch {
    return false;
  }
}

export function readConfig(environment: Record<string, string | undefined> = import.meta.env): AppConfig | null {
  const result = schema.safeParse(environment);
  if (!result.success) return null;
  const url = new URL(result.data.VITE_SUPABASE_URL);
  if (url.hostname.endsWith('.supabase.co') &&
      url.hostname !== `${expectedProjectRef}.supabase.co`) return null;
  const isSyntheticTestConfig = result.data.VITE_SUPABASE_URL === syntheticTestUrl &&
    result.data.VITE_SUPABASE_ANON_KEY === syntheticTestKey;
  if (!isSyntheticTestConfig && !isPublicSupabaseKey(result.data.VITE_SUPABASE_ANON_KEY)) return null;
  return result.data;
}

export const config = readConfig();
