import { createLogger } from "@/lib/utils/logger";

const logger = createLogger("HomePageData");

export async function withSafeHomeData<T>(
  section: string,
  load: () => Promise<T>,
  fallback: T
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    logger.error("Homepage section data load failed", {
      section,
      error: error instanceof Error ? error.message : String(error),
    });
    return fallback;
  }
}

export function throwIfSupabaseError(
  section: string,
  query: string,
  error: { message?: string | null } | null | undefined
): void {
  if (!error) {
    return;
  }

  throw new Error(`${section}:${query}: ${error.message || "Unknown Supabase error"}`);
}
