import { devices, expect, test, type Page } from "@playwright/test";
import path from "node:path";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import { expectKeyboardPanel } from "./support/keyboard-panel";
import { browserSessionCookies, readTestCopy } from "./support/test-copy";

// Every side panel built on src/components/ui/sheet.tsx, used with the keyboard
// alone in a real browser. The seventh, the staff post review panel, needs a
// post waiting for review and is checked in staff-review.spec.ts.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];

test.use({ serviceWorkers: "block" });

/** The fixed test pages show stock pictures: answered here, never fetched. */
async function localPictures(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("https://images.unsplash.com/**", (route) =>
    route.fulfill({
      path: path.resolve("public/images/showrooms/tourism-v2-desktop.avif"),
      contentType: "image/avif",
    })
  );
}

test("the desktop viewer's filters", async ({ page }) => {
  await localPictures(page);
  await page.goto("/dev/immersive");
  await expect(page.getByRole("button", { name: "Next profile", exact: true })).toBeEnabled();
  await expectKeyboardPanel(
    page,
    page.getByRole("button", { name: "Filters", exact: true }),
    page.getByRole("dialog")
  );
});

test.describe("phone size", () => {
  test.use(phone);

  for (const [address, label] of [
    ["/mzansi-market", "Open listing filters"],
    ["/mzansi-business", "Open business filters"],
    ["/tourism-events", "Open tourism and events filters"],
  ] as const)
    test(`the filters on ${address}`, async ({ page }) => {
      await page.goto(address);
      await expectKeyboardPanel(
        page,
        page.getByRole("button", { name: new RegExp(`^${label}`) }),
        page.getByRole("dialog", { name: "Filters" })
      );
    });

  test("Video mode's More options and filters", async ({ page }) => {
    await localPictures(page);
    await page.goto("/dev/video-mode?v=business");
    await expectKeyboardPanel(
      page,
      page.getByRole("button", { name: "More options" }),
      page.getByRole("dialog")
    );
    await expectKeyboardPanel(
      page,
      page.getByRole("button", { name: /^Province and filters/ }),
      page.getByRole("dialog")
    );
  });

  test("the staff menu", async ({ context, page }) => {
    const { cookies } = await browserSessionCookies(readTestCopy(), "admin");
    await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
    await page.goto("/admin");
    await expectKeyboardPanel(
      page,
      page.getByRole("button", { name: /^Open admin menu/ }),
      page.getByRole("dialog", { name: "Admin menu" })
    );
  });
});
