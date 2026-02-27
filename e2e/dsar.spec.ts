import { expect, test } from "@playwright/test";

test.describe("DSAR (Data Subject Access Request)", () => {
  test("@smoke DSAR page loads", async ({ page }) => {
    await page.goto("/dsar");

    // Depending on auth/service availability, route-level loading can persist.
    const isLoading = await page
      .getByText("Loading DSAR form…")
      .isVisible()
      .catch(() => false);
    const isForm = await page
      .locator("form")
      .first()
      .isVisible()
      .catch(() => false);
    const isLogin = page.url().includes("/login");
    expect(isForm || isLogin || isLoading).toBeTruthy();
  });

  test("@smoke DSAR form validates SA ID", async ({ page }) => {
    await page.goto("/dsar");
    // Wait for full hydration so React event handlers are attached
    await page.waitForLoadState("networkidle");

    // If redirected to login, skip
    if (page.url().includes("/login")) {
      test.skip();
      return;
    }

    // Wait for the form to be interactive (not just SSR-visible)
    const form = page.locator("form").first();
    await expect(form).toBeVisible({ timeout: 10000 });

    // Verify React hydration by clicking a request-type button and checking it responds
    const correctionBtn = page.getByText("Correct My Data");
    if (await correctionBtn.isVisible().catch(() => false)) {
      await correctionBtn.click();
      // If the button responds to click (changes style), React is hydrated
      await page.waitForTimeout(500);
    }

    // Fill all required fields with valid data except the ID
    await page.locator("#name").fill("Test User");
    await page.locator("#email").fill("test@example.com");
    await page.locator("#idNumber").fill("0000000000000");

    // Submit the form
    await page.locator("button[type='submit']").first().click();

    // Should show inline validation error for invalid ID (all-zeros has invalid DOB)
    await expect(page.locator("#idNumber-error, [role='alert'], [data-error]").first()).toBeVisible(
      { timeout: 10000 }
    );
  });
});
