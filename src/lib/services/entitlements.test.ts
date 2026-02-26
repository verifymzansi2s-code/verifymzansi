import { describe, expect, it } from "vitest";
import {
  getEntitlements,
  canCreateListing,
  canBoost,
  getPlan,
} from "./entitlements";

describe("entitlements service", () => {
  describe("getPlan", () => {
    it("finds existing plan by tier and area", () => {
      const plan = getPlan("starter", "MZANSI_MARKET");
      expect(plan).toBeDefined();
      expect(plan?.name).toBe("Mzansi Market Starter");
    });

    it("returns undefined for non-existent plan", () => {
      // @ts-expect-error testing invalid tier
      expect(getPlan("enterprise", "MZANSI_MARKET")).toBeUndefined();
    });
  });

  describe("getEntitlements", () => {
    it("returns starter tier entitlements", () => {
      const ent = getEntitlements("starter", "MZANSI_MARKET");
      expect(ent.maxAllowed).toBe(5);
      expect(ent.videoAllowed).toBe(true);
      expect(ent.boostAllowed).toBe(false);
    });

    it("returns pro tier entitlements capped at 45 listings", () => {
      const ent = getEntitlements("pro", "MZANSI_MARKET");
      expect(ent.maxAllowed).toBe(45);
      expect(ent.videoAllowed).toBe(true);
      expect(ent.boostAllowed).toBe(true);
      expect(ent.featuredAllowed).toBe(true);
    });

    it("returns free-tier defaults for unknown plan", () => {
      // @ts-expect-error testing non-existent
      const ent = getEntitlements("enterprise", "MZANSI_MARKET");
      expect(ent.maxAllowed).toBe(2);
      expect(ent.maxPhotos).toBe(3);
    });

    it("works for all three marketplace areas", () => {
      expect(getEntitlements("growth", "MALL_SHOPS").boostAllowed).toBe(true);
      expect(getEntitlements("starter", "BUSINESS_ADS").boostAllowed).toBe(false);
    });
  });

  describe("canCreateListing", () => {
    it("allows when under limit", () => {
      const result = canCreateListing(2, "starter", "MZANSI_MARKET");
      expect(result.allowed).toBe(true);
    });

    it("blocks when at limit", () => {
      const result = canCreateListing(5, "starter", "MZANSI_MARKET");
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("5 active listings");
    });

    it("allows for pro under limit", () => {
      const result = canCreateListing(40, "pro", "MZANSI_MARKET");
      expect(result.allowed).toBe(true);
    });

    it("blocks for pro at limit", () => {
      const result = canCreateListing(45, "pro", "MZANSI_MARKET");
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("45 active listings");
    });
  });

  describe("canBoost", () => {
    it("blocks boost on starter plan", () => {
      const result = canBoost("starter", "MZANSI_MARKET");
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain("Upgrade");
    });

    it("allows boost on growth plan", () => {
      const result = canBoost("growth", "MZANSI_MARKET");
      expect(result.allowed).toBe(true);
    });

    it("allows boost on pro plan", () => {
      const result = canBoost("pro", "MZANSI_MARKET");
      expect(result.allowed).toBe(true);
    });
  });
});
