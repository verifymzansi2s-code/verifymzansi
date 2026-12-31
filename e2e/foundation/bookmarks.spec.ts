import { expect, test } from "@playwright/test";

// Bookmarks live in the browser only: saved signed out, shown as the same
// cards as the Market and Business pages, and removable in both views.

const KEY = "verifymzansi.bookmarks.v1";
const ENDED = "/listing/00000000-0000-4000-8000-000000000001";

test("saved posts keep their card, details and a Remove button that can be pressed", async ({
  page,
}) => {
  const hrefs: string[] = [];
  for (const [path, prefix] of [
    ["/mzansi-business", "/mzansi-business/"],
    ["/tourism-events", "/tourism-events/"],
  ] as const) {
    await page.goto(path);
    const link = page.locator(`main a[href^="${prefix}"]`).first();
    await expect(link).toBeAttached();
    hrefs.push((await link.getAttribute("href"))!.split("?")[0]!);
  }
  // Two rows on a phone, so a card that overflows its cell would cover a button.
  await page.evaluate(([key, posts]) => localStorage.setItem(key, posts), [
    KEY,
    JSON.stringify([...hrefs, ENDED].map((href) => ({ href, title: "Saved post" }))),
  ] as const);

  await page.goto("/bookmarks");
  await expect(page.getByText("3 bookmarks")).toBeVisible();
  const cards = page.locator("main [data-card-immersive]");
  await expect(cards).toHaveCount(2);
  await expect(page.getByText("This post has ended or was removed")).toBeVisible();

  await page.getByRole("button", { name: "List view with details" }).click();
  await expect(page.getByRole("link", { name: /^View post/ })).toHaveCount(2);
  await page.getByRole("button", { name: "Card view" }).click();

  await page
    .getByRole("button", { name: /^Remove bookmark/ })
    .first()
    .click();
  await expect(page.getByText("2 bookmarks")).toBeVisible();
  await page.reload();
  await expect(page.getByText("2 bookmarks")).toBeVisible();
});
