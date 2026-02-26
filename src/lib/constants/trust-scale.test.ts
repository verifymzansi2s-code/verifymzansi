import { describe, expect, it } from "vitest";
import {
  TRUST_TIERS,
  computeTrustLevel,
  getTrustTier,
} from "./trust-scale";

describe("TRUST_TIERS", () => {
  it("defines 5 trust levels (0-4)", () => {
    expect(Object.keys(TRUST_TIERS)).toHaveLength(5);
    for (let i = 0; i <= 4; i++) {
      expect(TRUST_TIERS[i as 0 | 1 | 2 | 3 | 4]).toBeDefined();
    }
  });

  it("each tier has required fields", () => {
    for (const tier of Object.values(TRUST_TIERS)) {
      expect(tier.label).toBeTruthy();
      expect(tier.description).toBeTruthy();
      expect(tier.badgeClass).toBeTruthy();
      expect(tier.iconName).toBeTruthy();
    }
  });
});

describe("computeTrustLevel", () => {
  it("returns 0 for null verification status", () => {
    expect(computeTrustLevel(null)).toBe(0);
  });

  it("returns 1 for incomplete verification", () => {
    expect(computeTrustLevel("incomplete")).toBe(1);
  });

  it("returns 2 for pending review", () => {
    expect(computeTrustLevel("pending_review")).toBe(2);
  });

  it("returns 3 for verified without pro plan", () => {
    expect(computeTrustLevel("verified")).toBe(3);
    expect(computeTrustLevel("verified", "starter")).toBe(3);
    expect(computeTrustLevel("verified", "growth")).toBe(3);
  });

  it("returns 4 for verified with pro plan", () => {
    expect(computeTrustLevel("verified", "pro")).toBe(4);
  });

  it("returns 0 for unknown status", () => {
    // @ts-expect-error testing unknown status
    expect(computeTrustLevel("unknown")).toBe(0);
  });
});

describe("getTrustTier", () => {
  it("returns correct tier for each level", () => {
    expect(getTrustTier(0).label).toBe("Unregistered");
    expect(getTrustTier(3).label).toBe("Verified");
    expect(getTrustTier(4).label).toBe("Verified Pro");
  });
});
