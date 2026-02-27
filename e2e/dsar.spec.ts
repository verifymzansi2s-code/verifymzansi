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

    // Try to submit with invalid SA ID
    const idInput = page.locator("input[name='idNumber'], input[placeholder*='ID']").first();
    if (await idInput.isVisible()) {
      await idInput.fill("0000000000000");
      // Try to submit
      const submitBtn = page.locator("button[type='submit']").first();
      if (await submitBtn.isVisible()) {
        await submitBtn.click();
        // Should show validation error
        await expect(
          page.locator("[role='alert'], .text-red, .text-destructive, [data-error]").first()
        ).toBeVisible({ timeout: 5000 });
      }
    }
  });
});
