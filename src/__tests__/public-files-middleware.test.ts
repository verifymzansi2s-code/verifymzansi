// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import robots from "@/app/robots";
import { config, middleware } from "@/middleware";

const FILES = ["/manifest.webmanifest", "/robots.txt"];
const STRICT_CSP = "default-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const PRIVATE = "private, no-cache, must-revalidate";

function visit(
  path: string,
  options: {
    host?: string;
    urlHost?: string;
    method?: string;
    headers?: Record<string, string>;
  } = {}
) {
  const { host = "verifymzansi.com", method = "GET", headers } = options;
  const { urlHost = host } = options;
  return middleware(
    new NextRequest(`https://${urlHost}${path}`, { method, headers: { host, ...headers } })
  );
}

describe("the web app manifest and robots.txt", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENVIRONMENT", "production");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("still go through the middleware", () => {
    for (const path of FILES) expect(path).toMatch(new RegExp(`^${config.matcher[0]}$`));
  });

  describe.each(FILES)("%s", (path) => {
    it.each(["GET", "HEAD"])(
      "answers %s without a cookie or nonce, kept for an hour",
      async (m) => {
        const response = await visit(path, { method: m });
        expect(response.status).toBe(200);
        expect(response.headers.get("x-middleware-next")).toBe("1");
        expect(response.headers.getSetCookie()).toEqual([]);
        expect(response.headers.has("x-middleware-set-cookie")).toBe(false);
        expect(response.headers.has("x-nonce")).toBe(false);
        expect(response.headers.get("Content-Security-Policy")).toBe(STRICT_CSP);
        expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
        expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
        expect(response.headers.get("X-Frame-Options")).toBe("DENY");
        expect(response.headers.get("Strict-Transport-Security")).toContain("max-age=31536000");
      }
    );

    it("leaves existing session and CSRF cookies alone", async () => {
      const cookie = "sb-project-auth-token=signed-in; vm_csrf=existing; vmz_pw_session=old";
      const response = await visit(path, { headers: { cookie } });
      expect(response.headers.getSetCookie()).toEqual([]);
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
    });

    it("is never publicly cacheable on staging", async () => {
      vi.stubEnv("ENVIRONMENT", "staging");
      for (const host of ["verifymzansi-staging.verifymzansi.workers.dev", "verifymzansi.com"]) {
        const response = await visit(path, { host });
        expect(response.headers.get("Cache-Control"), host).toBe(PRIVATE);
        expect(response.headers.getSetCookie()).toEqual([]);
      }
    });

    it("is never publicly cacheable without a known environment, on another host or for a write", async () => {
      for (const options of [
        { host: "other.example" },
        { host: "verifymzansi.com.other.example" },
        { host: "other.example", urlHost: "verifymzansi.com" },
        { host: "verifymzansi.com", urlHost: "other.example" },
        { method: "POST" },
      ])
        expect(
          (await visit(path, options)).headers.get("Cache-Control"),
          JSON.stringify(options)
        ).toBe(PRIVATE);
      vi.stubEnv("ENVIRONMENT", undefined);
      expect((await visit(path)).headers.get("Cache-Control")).toBe(PRIVATE);
    });

    it("moves from www to the apex domain", async () => {
      const response = await visit(path, { host: "www.verifymzansi.com" });
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe(`https://verifymzansi.com${path}`);
      expect(response.headers.has("Cache-Control")).toBe(false);
      expect(response.headers.getSetCookie()).toEqual([]);
    });
  });

  it.each([
    "/robots.txt/x",
    "/manifest.webmanifest/x",
    "/robots.txtx",
    "/x/robots.txt",
    "/pricing",
  ])("keeps the page policy, nonce and CSRF cookie on %s", async (path) => {
    for (const method of ["GET", "HEAD"]) {
      const response = await visit(path, { method });
      const nonce = response.headers.get("x-nonce");
      expect(nonce).toMatch(/^[0-9a-f]{32}$/);
      expect(response.headers.get("Content-Security-Policy")).toContain(`'nonce-${nonce}'`);
      expect(response.headers.get("set-cookie")).toContain("vm_csrf=");
      expect(response.headers.get("Cache-Control")).toBe(PRIVATE);
    }
  });

  it("disallows everything in the staging robots rules", () => {
    vi.stubEnv("ENVIRONMENT", "staging");
    expect(robots()).toEqual({ rules: [{ userAgent: "*", disallow: "/" }] });
  });
});
