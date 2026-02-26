import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Singleton service-role Supabase client for server-only operations.
 * Bypasses RLS — use only in API routes/server actions.
 */
let adminInstance: SupabaseClient | null = null;

export function createAdminClient(): SupabaseClient {
  if (adminInstance) return adminInstance;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error(
      "Missing Supabase admin credentials: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set"
    );
  }

  adminInstance = createClient(
    url,
    key,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
  return adminInstance;
}
