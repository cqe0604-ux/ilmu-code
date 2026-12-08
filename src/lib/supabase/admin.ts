import { createClient as createSupabaseClient } from "@supabase/supabase-js";

/**
 * Server-only Supabase client with the service role key. Used exclusively
 * for Storage operations (receipt image upload / signed URLs / delete) —
 * ownership is always verified against the bills table first. This key
 * bypasses RLS and must never be exposed to the browser.
 */
export function createAdminClient() {
  return createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
