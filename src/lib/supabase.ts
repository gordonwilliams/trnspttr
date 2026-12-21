import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/**
 * Only the public anon / publishable key belongs here. It is safe to expose
 * in the browser because every table is protected by Row Level Security.
 * NEVER put the service-role key or the database password in this app.
 */
export const isConfigured = Boolean(url && anonKey);

export const supabase: SupabaseClient | null = isConfigured
  ? createClient(url as string, anonKey as string)
  : null;

/** Narrowing helper: call only after checking `isConfigured`. */
export function db(): SupabaseClient {
  if (!supabase) throw new Error('Supabase is not configured yet.');
  return supabase;
}
