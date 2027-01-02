import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { assertVisitorPage, pagesToMeasure } from "./speed-profile.mjs";

test("a page made in browser test mode is refused", () => {
  assert.doesNotThrow(() => assertVisitorPage('<!DOCTYPE html><html lang="en-ZA"><body/></html>'));
  // The flight data names the attribute even when it is off.
  assert.doesNotThrow(() =>
    assertVisitorPage('<html lang="en-ZA"><script>{"data-playwright":"$undefined"}</script></html>')
  );
  assert.throws(
    () => assertVisitorPage('<html lang="en-ZA" data-playwright="1"></html>'),
    /test mode is on/
  );
  assert.throws(() => assertVisitorPage('{"error":"down"}'), /did not answer with a page/);
});

test("every area and one post of each kind is measured", () => {
  const pages = pagesToMeasure([
    { kind: "business", id: "b1" },
    { kind: "event", id: "e1" },
    { kind: "event", id: "e2" },
  ]);
  for (const page of ["/", "/mzansi-market", "/video-mode", "/mzansi-business/b1"])
    assert.ok(pages.includes(page), page);
  assert.equal(pages.filter((page) => page.startsWith("/tourism-events/")).length, 1);
  assert.throws(() => pagesToMeasure([]), /no business post/);
});

test("the speed profile job is advisory, holds no secrets and uses only the local copy", () => {
  const source = readFileSync(".github/workflows/speed-profile.yml", "utf8");
  const job = parse(source).jobs["speed-profile"];
  assert.equal(job["continue-on-error"], true);
  assert.equal(source.includes("${{ secrets"), false);
  const build = job.steps.find((step) => step.run?.endsWith("foundation-e2e.mjs build"));
  assert.equal(build.env.VERIFYMZANSI_SPEED_PROFILE, "1");
  assert.ok(job.steps.some((step) => step.run === "pnpm run quality:speed"));
  assert.ok(job.steps.at(-1).run.endsWith("foundation-e2e.mjs down"));
});
