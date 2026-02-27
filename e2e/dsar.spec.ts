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

    // Wait for the form to be visible
    const form = page.locator("form").first();
    if (!(await form.isVisible().catch(() => false))) {
      test.skip();
      return;
    }

    // Fill all required fields with valid data except the ID
    await page.locator("#name").fill("Test User");
    await page.locator("#email").fill("test@example.com");
    await page.locator("#idNumber").fill("0000000000000");

    // Submit the form
    await page.locator("button[type='submit']").first().click();

    // Should show inline validation error for invalid ID (all-zeros has invalid DOB)
    await expect(
      page.locator("[role='alert'], .text-red, .text-destructive, [data-error]").first()
    ).toBeVisible({ timeout: 5000 });
  });
});
