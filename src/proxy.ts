import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isModeratorOrAdmin } from "@/lib/auth/roles";

/**
 * Core proxy / routing logic extracted from middleware.
 *
 * This function handles auth checks, role gates, and route protection
 * but does **not** apply CSP nonce or security headers — that is done
 * by the outer `middleware()` wrapper in `src/middleware.ts`.
 *
 * Having the logic here makes it independently testable.
 */
export async function proxy(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  const isApiRoute = pathname.startsWith("/api/");

  // ── Guard: Supabase not configured ────────────────────────
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const protectedPrefixes = [
      "/dashboard",
      "/post",
      "/billing",
      "/verification",
      "/admin",
      "/api/dashboard",
      "/api/post",
      "/api/billing",
      "/api/verification",
      "/api/admin",
    ];
    const isProtected = protectedPrefixes.some((p) => pathname.startsWith(p));

    if (isProtected) {
      if (isApiRoute) {
        return NextResponse.json(
          { error: "Service misconfigured — authentication unavailable" },
          { status: 503 }
        );
      }
      return NextResponse.redirect(new URL("/", request.url));
    }

    return NextResponse.next();
  }

  // ── Supabase client ───────────────────────────────────────
  let response = NextResponse.next({
    request: { headers: request.headers },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({ name, value, ...options });
          response = NextResponse.next({
            request: { headers: request.headers },
          });
          response.cookies.set({ name, value, ...options });
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({ name, value: "", ...options });
          response = NextResponse.next({
            request: { headers: request.headers },
          });
          response.cookies.set({ name, value: "", ...options });
        },
      },
    }
  );

  let user = null;
  try {
    const { data } = await supabase.auth.getUser();
    user = data.user;
  } catch {
    // Auth check failed — treat as unauthenticated
    return response;
  }

  // ── Auth routes: redirect logged-in (real) users away ────
  const authRoutes = ["/login", "/register"];
  const isRealUser = user && user.is_anonymous !== true;
  if (isRealUser && authRoutes.some((r) => pathname === r || pathname.startsWith(r + "/"))) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  // ── Protected routes: require authentication ─────────────
  const protectedPrefixes = [
    "/dashboard",
    "/post",
    "/billing",
    "/verification",
    "/api/dashboard",
    "/api/post",
    "/api/billing",
    "/api/verification",
  ];
  const isProtectedRoute = protectedPrefixes.some((p) => pathname.startsWith(p));

  if (!user && isProtectedRoute) {
    if (isApiRoute) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("returnUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Block anonymous Supabase sessions from accessing protected routes
  if (user?.is_anonymous && isProtectedRoute) {
    if (isApiRoute) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("returnUrl", pathname);
    return NextResponse.redirect(loginUrl);
  }

  // ── Admin routes: require admin/moderator role ───────────
  if (
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/api/admin/")
  ) {
    if (!user) {
      if (isApiRoute) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      return NextResponse.redirect(new URL("/login", request.url));
    }

    if (!isModeratorOrAdmin(user)) {
      if (isApiRoute) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
  }

  // ── Seller gating: require verified seller for posting ───
  if (
    pathname.startsWith("/post/create") ||
    pathname.startsWith("/post/edit") ||
    pathname.startsWith("/api/post/create") ||
    pathname.startsWith("/api/post/edit")
  ) {
    if (user) {
      const { data: profile } = await supabase
        .from("seller_profiles")
        .select("seller_verification_status, account_status, suspended_until")
        .eq("user_id", user.id)
        .single();

      if (profile?.account_status === "banned") {
        if (isApiRoute) return NextResponse.json({ error: "Banned" }, { status: 403 });
        return NextResponse.redirect(new URL("/banned", request.url));
      }

      if (profile?.account_status === "suspended") {
        if (profile.suspended_until && new Date(profile.suspended_until) <= new Date()) {
          await supabase
            .from("seller_profiles")
            .update({ account_status: "active", suspended_until: null })
            .eq("user_id", user.id);
        } else {
          if (isApiRoute) return NextResponse.json({ error: "Suspended" }, { status: 403 });
          return NextResponse.redirect(new URL("/dashboard", request.url));
        }
      }

      if (profile?.seller_verification_status !== "verified") {
        if (isApiRoute)
          return NextResponse.json({ error: "Verification required" }, { status: 403 });
        return NextResponse.redirect(new URL("/verification", request.url));
      }
    }
  }

  return response;
}
