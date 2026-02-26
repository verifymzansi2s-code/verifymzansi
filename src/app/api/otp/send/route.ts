import { NextResponse, type NextRequest } from "next/server";
import { parseJsonRequest } from "@/lib/utils/api";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { saPhoneSchema } from "@/lib/validations/shared";
import { sendOtpSms } from "@/lib/services/sms";
import crypto from "crypto";
import { promisify } from "util";
import { createLogger } from "@/lib/utils/logger";

const log = createLogger("OTP");
const pbkdf2 = promisify(crypto.pbkdf2);
const OTP_EXPIRY_MS = 5 * 60 * 1000;
const MAX_SENDS_PER_HOUR = 5;

/**
 * Hash OTP using PBKDF2 for secure storage (Async to avoid blocking event loop)
 */
async function hashOtp(otp: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = (await pbkdf2(otp, salt, 100000, 64, "sha512")).toString("hex");
  return `${salt}:${hash}`;
}

function normalizeSaPhone(phone: string): string {
  return phone.startsWith("0") ? `+27${phone.slice(1)}` : phone;
}

function shouldExposeDevOtp(request: NextRequest): boolean {
  // Never expose OTP in production — fail-safe guard
  if (process.env.NODE_ENV === "production") {
    if (process.env.DEV_EXPOSE_OTP === "true") {
      log.error("DEV_EXPOSE_OTP is set in production — ignoring. Remove this env var immediately.");
    }
    return false;
  }
  const explicitFlag = process.env.DEV_EXPOSE_OTP === "true";
  if (!explicitFlag) return false;
  const hostname = (request as unknown as { nextUrl?: { hostname?: string } }).nextUrl?.hostname;
  return hostname === "localhost" || hostname === "127.0.0.1";
}

async function checkExternalOtpRateLimit(
  request: NextRequest,
  phone: string
): Promise<{ allowed: true } | { allowed: false; error: string }> {
  const limiterUrl = process.env.OTP_RATE_LIMITER_URL?.trim();
  if (!limiterUrl) {
    return { allowed: true };
  }

  const timeoutMs = Number(process.env.OTP_RATE_LIMITER_TIMEOUT_MS || 2500);
  const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 2500;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), safeTimeout);

  try {
    const deviceId = request.headers.get("x-device-id") || undefined;
    const response = await fetch(limiterUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone, deviceId }),
      signal: controller.signal,
    });

    if (response.status === 429) {
      return { allowed: false, error: "Too many OTP requests. Please wait before trying again." };
    }

    if (!response.ok) {
      log.warn("External OTP rate limiter returned non-OK status", { status: response.status });
    }

    return { allowed: true };
  } catch (error) {
    log.warn("External OTP rate limiter unavailable; falling back to DB limits", {
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return { allowed: true };
  } finally {
    clearTimeout(timeout);
  }
}

export async function POST(request: NextRequest) {
  try {
    const exposeDevOtp = shouldExposeDevOtp(request);
    const body = await parseJsonRequest(request);
    if (!body) {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }
    const parsed = saPhoneSchema.safeParse(body.phone);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 }
      );
    }

    const phone = normalizeSaPhone(parsed.data);

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // otp_logs is service-only; use admin client to bypass RLS safely in this server route.
    const adminSupabase = createAdminClient();

    // ── Optional external rate limiter (Cloudflare worker) ──
    const externalLimit = await checkExternalOtpRateLimit(request, phone);
    if (!externalLimit.allowed) {
      return NextResponse.json({ error: externalLimit.error }, { status: 429 });
    }

    // ── Pre-send Rate Limit Check ──
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: recentAttempts } = await adminSupabase
      .from("otp_challenges")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("phone", phone)
      .gte("created_at", oneHourAgo);

    if (recentAttempts !== null && recentAttempts >= MAX_SENDS_PER_HOUR) {
      return NextResponse.json(
        { error: "Maximum SMS limit reached. Please try again in 1 hour." },
        { status: 429 }
      );
    }

    // Generate 6-digit OTP using cryptographically secure random
    const otp = crypto.randomInt(100000, 1000000).toString();

    // Hash OTP before storing
    const otpHash = await hashOtp(otp);
    const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS).toISOString();

    // Store challenge state in user-bound challenge table
    const { error: challengeError } = await adminSupabase.from("otp_challenges").insert({
      user_id: user.id,
      phone,
      otp_hash: otpHash,
      expires_at: expiresAt,
    });

    if (challengeError) {
      log.error("Failed to store OTP challenge", { error: challengeError.message });
      return NextResponse.json(
        { error: "Failed to generate OTP" },
        { status: 500 }
      );
    }

    // Keep otp_logs as immutable audit trail.
    const { error: auditError } = await adminSupabase.from("otp_logs").insert({
      phone,
      otp_hash: otpHash,
      expires_at: expiresAt,
    });

    if (auditError) {
      log.warn("Failed to write OTP audit log", { error: auditError.message });
    }

    // Send OTP via Africa's Talking SMS
    const smsResult = await sendOtpSms(phone, otp);

    if (!smsResult.success) {
      log.warn("SMS sending failed", { error: smsResult.error });

      if (exposeDevOtp) {
        log.debug("Dev OTP fallback — check server logs", { phone });
        return NextResponse.json({
          success: true,
          warning: "SMS unavailable in local mode",
          devOtp: otp,
        });
      }

      return NextResponse.json(
        { error: "Failed to send OTP. Please try again." },
        { status: 502 }
      );
    }

    // In local/non-production mode, return OTP in response to unblock testing.
    if (exposeDevOtp) {
      log.info("OTP sent successfully", { phone });
      return NextResponse.json({ success: true, devOtp: otp });
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    log.error("Unexpected error in OTP generation", { error: err instanceof Error ? err.message : "Unknown error" });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
