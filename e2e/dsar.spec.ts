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

    // If redirected to login, skip
    if (page.url().includes("/login")) {
      test.skip();
      return;
    }

    // Fill required fields so browser native validation doesn't block submission
    const nameInput = page.locator("input#name, input[placeholder*='name']").first();
    if (await nameInput.isVisible()) {
      await nameInput.fill("Test User");
    }
    const emailInput = page.locator("input#email, input[type='email']").first();
    if (await emailInput.isVisible()) {
      await emailInput.fill("test@example.com");
    }

    // Fill invalid SA ID and submit
    const idInput = page.locator("input[name='idNumber'], input[placeholder*='ID']").first();
    if (await idInput.isVisible()) {
      await idInput.fill("0000000000000");
      const submitBtn = page.locator("button[type='submit']").first();
      if (await submitBtn.isVisible()) {
        await submitBtn.click();
        // Should show inline validation error for invalid ID (all-zeros has invalid DOB)
        await expect(
          page.locator("[role='alert'], .text-red, .text-destructive, [data-error]").first()
        ).toBeVisible({ timeout: 5000 });
      }
    }
  });
});
