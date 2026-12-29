import { expect, type Locator, type Page } from "@playwright/test";

/** Is the keyboard's place inside the panel (or on the panel itself)? */
const focusInside = (panel: Locator) =>
  panel.evaluate((element) => element.contains(document.activeElement));

/**
 * Opens a side panel with the keyboard alone and checks what a keyboard or
 * screen reader user needs (WCAG 2.1.1, 2.1.2, 2.4.3): the focus moves into the
 * panel, Tab and Shift+Tab go round inside it and never to the page behind,
 * Escape closes it and gives the focus back to the button that opened it, and
 * the panel's own Close button does the same.
 */
export async function expectKeyboardPanel(page: Page, opener: Locator, panel: Locator) {
  const open = async () => {
    // A key pressed before the page is interactive does nothing: press again while closed.
    await expect(async () => {
      if (!(await panel.isVisible())) {
        await opener.focus();
        await page.keyboard.press("Enter");
      }
      await expect(panel).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect.poll(() => focusInside(panel), "the focus moves into the panel").toBe(true);
  };

  await open();
  // Once round and past the end, in both directions.
  const stops = await panel.locator("a[href], button, input, select, textarea, [tabindex]").count();
  expect(stops, "the panel has something to use").toBeGreaterThan(0);
  for (const key of ["Tab", "Shift+Tab"])
    for (let press = 0; press < Math.min(stops, 30) + 2; press++) {
      await page.keyboard.press(key);
      expect(await focusInside(panel), `${key} ${press + 1} left the panel`).toBe(true);
    }
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(opener, "Escape gives the focus back").toBeFocused();

  await open();
  await panel.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  await expect(opener, "Close gives the focus back").toBeFocused();
}
