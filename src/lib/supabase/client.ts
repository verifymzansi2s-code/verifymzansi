import { createBrowserClient } from "@supabase/ssr";

let _client: ReturnType<typeof createBrowserClient> | null = null;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function createPlaceholderClient() {
  return createBrowserClient("https://placeholder.supabase.co", "placeholder", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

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
  const validUrl = typeof url === "string" && isValidHttpUrl(url);
  const hasAnonKey = typeof anonKey === "string" && anonKey.length > 0;

  if (!validUrl || !hasAnonKey) {
    // During prerender/build there is no browser runtime.
    // Return a harmless placeholder client so static rendering can proceed.
    if (typeof window === "undefined") {
      if (process.env.NODE_ENV !== "production") {
        console.warn(
          "[Supabase] Falling back to placeholder browser client during SSR due to missing or invalid NEXT_PUBLIC_SUPABASE_* env values."
        );
      }
      _client = createPlaceholderClient();
      return _client;
    }

    throw new Error(
      "Invalid Supabase client credentials: NEXT_PUBLIC_SUPABASE_URL must be a valid http(s) URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set"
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
