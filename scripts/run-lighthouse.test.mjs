import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertPortAvailable,
  auditPages,
  evaluateScores,
  parseRuns,
  reportSummary,
  spread,
  summaryTable,
} from "./run-lighthouse.mjs";

test("refuses to use a port already occupied by another server", async () => {
  const occupied = createServer();
  await new Promise((resolve) => occupied.listen(0, "127.0.0.1", resolve));
  const port = occupied.address().port;
  try {
    await assert.rejects(assertPortAvailable("127.0.0.1", port), { code: "EADDRINUSE" });
  } finally {
    await new Promise((resolve) => occupied.close(resolve));
  }
  await assertPortAvailable("127.0.0.1", port);
});

test("scores below the advisory budget warn and scores at the budget pass", () => {
  const scores = evaluateScores(
    { categories: { performance: { score: 0.69 }, accessibility: { score: 0.9 } } },
    { performance: 0.7, accessibility: 0.9 }
  );
  assert.equal(scores[0].status, "WARN");
  assert.equal(scores[1].status, "PASS");
});

test("browser failures and missing category scores cannot report success", () => {
  assert.throws(
    () => evaluateScores({ runtimeError: { message: "Browser failed" } }, {}),
    /Browser failed/
  );
  for (const score of [null, undefined, NaN]) {
    assert.throws(
      () => evaluateScores({ categories: { seo: { score } } }, { seo: 0.9 }),
      /did not produce a score/
    );
  }
});

const config = { chromeFlags: "", thresholds: { performance: 0.7 } };
const good = (score = 0.8, lcp = 2000, path = "/") => ({
  lighthouseVersion: "13",
  finalDisplayedUrl: `http://127.0.0.1:1${path}`,
  categories: { performance: { score } },
  audits: {
    "first-contentful-paint": { numericValue: 1000 },
    "largest-contentful-paint": { numericValue: lcp },
    "total-blocking-time": { numericValue: 0 },
    "cumulative-layout-shift": { numericValue: 0 },
    "speed-index": { numericValue: 1500 },
  },
});
const fine = { exitCode: 0, signal: null, error: null };

/** Runs auditPages with made-up Lighthouse runs: each step is [report, how it ended]. */
async function audit(steps, { paths = ["/"], runs } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "lighthouse-test-"));
  const calls = [];
  try {
    const summary = await auditPages(
      { ...config, paths, runs },
      "http://127.0.0.1:1",
      dir,
      async ({ url, prefix }) => {
        calls.push(new URL(url).pathname);
        const [report, ended = fine] = steps.shift();
        if (report instanceof Error) throw report;
        if (report !== undefined)
          await writeFile(
            `${prefix}.report.json`,
            typeof report === "string" ? report : JSON.stringify(report)
          );
        return ended;
      }
    );
    return { summary, calls };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a complete report counts although its process timed out, and the timeout is kept", async () => {
  const timeout = { exitCode: null, signal: "SIGTERM", error: "ETIMEDOUT" };
  const { summary, calls } = await audit([[good(), timeout]]);
  assert.equal(calls.length, 1);
  assert.equal(summary.pages[0].status, "valid");
  assert.deepEqual(summary.pages[0].attempts[0].process, timeout);
  await reportSummary(summary, "Test");
});

test("an errored, missing or broken report fails after one more try", async () => {
  for (const [report, reason] of [
    [{ ...good(), runtimeError: { message: "NO_NAVSTART" } }, /NO_NAVSTART/],
    [undefined, /wrote no report/],
    [{ ...good(), audits: {} }, /lacks fcp, lcp, tbt, cls/],
    [good(0.8, 2000, "/login"), /ended on .*\/login instead/],
    [new Error("EBUSY"), /EBUSY/],
    ['{"categories":', /JSON/],
  ]) {
    const { summary, calls } = await audit([[report], [report]]);
    assert.equal(calls.length, 2);
    assert.equal(summary.pages[0].status, "failed");
    assert.match(summary.pages[0].reason, reason);
    await assert.rejects(reportSummary(summary, "Test"), /could not measure/);
  }
});

test("a second try can succeed, and one bad page does not stop the others", async () => {
  const { summary, calls } = await audit(
    [
      [undefined],
      [undefined],
      [undefined],
      [good(0.8, 2000, "/second-try")],
      [good(0.8, 2000, "/good")],
    ],
    {
      paths: ["/bad", "/second-try", "/good"],
    }
  );
  assert.deepEqual(calls, ["/bad", "/bad", "/second-try", "/second-try", "/good"]);
  assert.deepEqual(
    summary.pages.map((page) => page.status),
    ["failed", "valid", "valid"]
  );
});

test("several runs give the median with the lowest and highest", async () => {
  const { summary } = await audit([[good(0.9, 1000)], [good(0.5, 9000)], [good(0.6, 2000)]], {
    runs: 3,
  });
  const [page] = summary.pages;
  assert.deepEqual(page.metrics.lcp, { median: 2000, min: 1000, max: 9000, runs: 3 });
  assert.equal(page.scores[0].median, 0.6);
  assert.equal(page.scores[0].status, "WARN");
  assert.match(summaryTable(summary), /2000 ms \(1000 ms to 9000 ms\)/);
  assert.equal(spread([]), null);
  assert.equal(spread([1, 2, 3, 4]).median, 2.5);
});

test("only a sensible number of runs is accepted", () => {
  assert.equal(parseRuns([]), undefined);
  assert.equal(parseRuns(["--", "--runs=5"]), 5);
  for (const bad of ["--runs=0", "--runs=11", "--url=x"])
    assert.throws(() => parseRuns([bad]), /Unsupported/);
});
