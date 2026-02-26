import { createBrowserClient } from "@supabase/ssr";

let _client: ReturnType<typeof createBrowserClient> | null = null;

/**
 * Create (or return the cached) Supabase client for use in Client Components.
 * The client is a singleton — safe to call repeatedly without causing
 * unnecessary re-renders or re-subscriptions.
 *
 * Session persistence, auto-refresh, and URL detection are disabled
 * because auth state is managed server-side via middleware cookies.
 */
export function createClient() {
  if (_client) return _client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    // During SSR prerendering (build), env vars may be unavailable.
    // Return a placeholder — useEffect hooks won't fire during prerender,
    // so this client will never make real API calls.
    if (typeof window === "undefined") {
      return createBrowserClient("https://placeholder.supabase.co", "placeholder", {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      });
    }
    throw new Error(
      "Missing Supabase client credentials: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set"
    );
  }

  _client = createBrowserClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return _client;
}
