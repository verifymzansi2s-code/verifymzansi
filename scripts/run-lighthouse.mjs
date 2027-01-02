import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { appendFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const METRICS = {
  fcp: "first-contentful-paint",
  lcp: "largest-contentful-paint",
  tbt: "total-blocking-time",
  cls: "cumulative-layout-shift",
  speedIndex: "speed-index",
};

export async function assertPortAvailable(hostname, port) {
  await new Promise((resolveReady, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(port, hostname, () => probe.close(resolveReady));
  });
}

export function evaluateScores(report, thresholds) {
  if (report.runtimeError) throw new Error(report.runtimeError.message);
  return Object.entries(thresholds).map(([category, minimum]) => {
    const score = report.categories?.[category]?.score;
    if (typeof score !== "number" || !Number.isFinite(score)) {
      throw new Error(`Lighthouse did not produce a score for ${category}.`);
    }
    return { category, score, minimum, status: score >= minimum ? "PASS" : "WARN" };
  });
}

/** Refuses a report that lacks a speed figure, or that measured another page. */
export function assertCompleteReport(report, url) {
  const missing = Object.entries(METRICS).filter(
    ([, audit]) => !Number.isFinite(report.audits?.[audit]?.numericValue)
  );
  if (missing.length > 0)
    throw new Error(`The report lacks ${missing.map(([name]) => name).join(", ")}.`);
  const final = report.finalDisplayedUrl;
  const same = (address) => {
    const { origin, pathname } = new URL(address);
    return `${origin}${pathname}`;
  };
  if (!URL.canParse(final ?? "") || same(final) !== same(url))
    throw new Error(`The browser ended on ${final ?? "no page"} instead.`);
}

/**
 * Ends the browser a stopped Lighthouse left behind, so it cannot slow the next
 * measurement. Only a browser started with this run's own marker matches.
 */
function stopBrowser(marker) {
  if (process.platform === "win32")
    spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${marker}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      ],
      { stdio: "ignore", windowsHide: true, timeout: 30000 }
    );
  else spawnSync("pkill", ["-KILL", "-f", "--", marker], { stdio: "ignore", timeout: 30000 });
}

/** One Lighthouse process. Says how it ended; the report decides the result. */
function runLighthouse({ url, prefix, chromeFlags, timeoutMs }) {
  const marker = `vm-lighthouse-${randomUUID()}`;
  const result = spawnSync(
    process.execPath,
    [
      require.resolve("lighthouse/cli/index.js"),
      url,
      "--quiet",
      "--output=json",
      "--output=html",
      `--output-path=${prefix}`,
      `--chrome-flags=${chromeFlags} --${marker}`,
    ],
    { stdio: "inherit", timeout: timeoutMs }
  );
  if (result.error || result.signal) stopBrowser(marker);
  return {
    exitCode: result.status,
    signal: result.signal,
    error: result.error ? result.error.code || result.error.message : null,
  };
}

/** What a report measured and how, so two results can be compared fairly. */
export function describeReport(report) {
  const metrics = {};
  for (const [name, audit] of Object.entries(METRICS)) {
    const value = report.audits?.[audit]?.numericValue;
    metrics[name] = typeof value === "number" && Number.isFinite(value) ? value : null;
  }
  const resources = report.audits?.["resource-summary"]?.details?.items ?? [];
  const size = (type) => resources.find((item) => item.resourceType === type)?.transferSize ?? null;
  metrics.scriptBytes = size("script");
  metrics.styleBytes = size("stylesheet");
  metrics.totalBytes = size("total");
  return {
    metrics,
    lcpElement:
      report.audits?.["lcp-breakdown-insight"]?.details?.items?.find((item) => item.type === "node")
        ?.selector ?? null,
    shiftElements: (report.audits?.["layout-shifts"]?.details?.items ?? []).map((item) => ({
      element: item.node?.selector ?? null,
      score: item.score ?? null,
    })),
    environment: {
      lighthouse: report.lighthouseVersion ?? null,
      browser: report.environment?.hostUserAgent ?? null,
      cpuBenchmark: report.environment?.benchmarkIndex ?? null,
      formFactor: report.configSettings?.formFactor ?? null,
      throttling: report.configSettings?.throttlingMethod ?? null,
      throttlingValues: report.configSettings?.throttling ?? null,
    },
    warnings: report.runWarnings ?? [],
  };
}

/**
 * One measurement. The report is read before the process result: a complete
 * report without a runtime error counts even when the process timed out or
 * ended badly (kept as a note). A missing, broken or errored report never does.
 */
async function measure({ url, prefix, config, run }) {
  let ended = null;
  try {
    // A report from an earlier attempt must never pass for this one.
    for (const type of ["json", "html"]) await rm(`${prefix}.report.${type}`, { force: true });
    ended = await run({
      url,
      prefix,
      chromeFlags: config.chromeFlags,
      timeoutMs: config.pageTimeoutMs ?? 180000,
    });
    const report = JSON.parse(await readFile(`${prefix}.report.json`, "utf8"));
    const scores = evaluateScores(report, config.thresholds);
    assertCompleteReport(report, url);
    return { valid: true, process: ended, scores, ...describeReport(report) };
  } catch (error) {
    const reason = error.code === "ENOENT" ? "Lighthouse wrote no report." : error.message;
    return { valid: false, process: ended, reason };
  }
}

/** Median, lowest and highest of the numbers given; null when there are none. */
export function spread(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return {
    median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    min: sorted[0],
    max: sorted.at(-1),
    runs: sorted.length,
  };
}

/**
 * Measures every page `config.runs` times (once unless set). A failed
 * measurement is tried once more and never stops the other pages. Every page
 * ends as valid, or as failed with a reason.
 */
export async function auditPages(config, baseUrl, outputDir = "tmp/lighthouse", run) {
  await mkdir(outputDir, { recursive: true });
  const runs = config.runs ?? 1;
  const pages = config.paths.map((path, index) => ({
    index,
    url: new URL(path, baseUrl).href,
    attempts: [],
  }));
  const summary = {
    build: config.build ?? null,
    commit: process.env.GITHUB_SHA ?? null,
    runsPerPage: runs,
    pages: [],
  };
  // Whole rounds, so a slow spell on the machine touches every page alike.
  for (let round = 1; round <= runs; round++) {
    for (const page of pages) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const suffix = `${runs > 1 ? `-run-${round}` : ""}${attempt > 1 ? "-retry" : ""}`;
        const prefix = resolve(outputDir, `page-${page.index + 1}${suffix}`);
        const result = await measure({ url: page.url, prefix, config, run: run ?? runLighthouse });
        page.attempts.push({ round, attempt, report: `${prefix}.report.json`, ...result });
        const { exitCode, signal, error } = result.process ?? {};
        if (result.valid && (exitCode !== 0 || signal || error))
          console.log(
            `::notice::${page.url}: the report is complete, but Lighthouse ended with ${error ?? signal ?? `exit code ${exitCode}`}.`
          );
        if (result.valid) break;
        console.log(`::warning::${page.url} (attempt ${attempt}): ${result.reason}`);
      }
      summary.pages = pages.map((entry) => summarisePage(entry, config.thresholds, runs));
      await writeFile(resolve(outputDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
    }
  }
  return summary;
}

function summarisePage({ url, attempts }, thresholds, runs) {
  const valid = attempts.filter((attempt) => attempt.valid);
  const scores = Object.entries(thresholds).map(([category, minimum]) => {
    const result = spread(
      valid.map((attempt) => attempt.scores.find((score) => score.category === category).score)
    );
    return {
      category,
      minimum,
      ...result,
      status: !result ? "FAILED" : result.median >= minimum ? "PASS" : "WARN",
    };
  });
  const names = Object.keys(valid[0]?.metrics ?? {});
  return {
    url,
    status: valid.length === runs ? "valid" : "failed",
    reason:
      valid.length === runs
        ? null
        : (attempts.findLast((attempt) => !attempt.valid)?.reason ?? "Not measured yet."),
    validRuns: valid.length,
    scores,
    metrics: Object.fromEntries(
      names.map((name) => [name, spread(valid.map((attempt) => attempt.metrics[name]))])
    ),
    attempts,
  };
}

/** A table for the job page: the median, with lowest and highest beside it. */
export function summaryTable(summary) {
  const show = (value, format) =>
    value
      ? `${format(value.median)}${value.runs > 1 ? ` (${format(value.min)} to ${format(value.max)})` : ""}`
      : "-";
  const ms = (value) => `${Math.round(value)} ms`;
  const kib = (value) => `${Math.round(value / 1024)} KiB`;
  const rows = summary.pages.map((page) => {
    const performance = page.scores.find((score) => score.category === "performance");
    return [
      new URL(page.url).pathname,
      page.status === "valid" ? `${page.validRuns} valid` : `FAILED: ${page.reason}`,
      show(performance?.runs ? performance : null, (value) => String(Math.round(value * 100))),
      show(page.metrics.fcp, ms),
      show(page.metrics.lcp, ms),
      show(page.metrics.tbt, ms),
      show(page.metrics.cls, (value) => value.toFixed(3)),
      show(page.metrics.scriptBytes, kib),
      show(page.metrics.styleBytes, kib),
    ];
  });
  return [
    "| Page | Runs | Performance | FCP | LCP | TBT | CLS | Script | Styles |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map((row) => `| ${row.map((cell) => String(cell).replaceAll("|", "/")).join(" | ")} |`),
  ].join("\n");
}

/** Prints the result; a page without all its valid runs fails the command. */
export async function reportSummary(summary, title) {
  for (const page of summary.pages)
    for (const score of page.scores) {
      const message = `${page.url} ${score.category}: ${score.median ?? "no score"} (minimum ${score.minimum})`;
      // Scores stay advisory: below the minimum warns, it does not fail.
      console.log(score.status === "PASS" ? message : `::warning::${message}`);
    }
  const table = `## ${title}\n\n${summaryTable(summary)}\n`;
  console.log(table);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, table);
  const failed = summary.pages.filter((page) => page.status !== "valid");
  if (failed.length > 0)
    throw new Error(
      `Lighthouse could not measure ${failed.map((page) => `${page.url} (${page.reason})`).join(", ")}`
    );
}

export async function readBuildId() {
  return readFile(".next/BUILD_ID", "utf8").then(
    (id) => id.trim(),
    () => null
  );
}

export function parseRuns(args) {
  let runs;
  for (const arg of args) {
    if (arg === "--") continue;
    const count = /^--runs=([1-9]|10)$/.exec(arg)?.[1];
    if (!count) throw new Error("Unsupported Lighthouse argument (use --runs=1 to --runs=10)");
    runs = Number(count);
  }
  return runs;
}

async function main() {
  const runs = parseRuns(process.argv.slice(2));
  const config = JSON.parse(await readFile("lighthouse.config.json", "utf8"));
  if (runs) config.runs = runs;
  const baseUrl = process.env.LIGHTHOUSE_BASE_URL || `http://${config.hostname}:${config.port}`;
  let server;
  let serverError;
  try {
    if (!process.env.LIGHTHOUSE_BASE_URL) {
      config.build = await readBuildId();
      // Avoid auditing another app that already owns this address.
      await assertPortAvailable(config.hostname, config.port);
      // Start the built app directly so cleanup owns the server process on Windows and Linux.
      server = spawn(
        process.execPath,
        [
          resolve("node_modules/next/dist/bin/next"),
          "start",
          "--port",
          String(config.port),
          "--hostname",
          config.hostname,
        ],
        { stdio: "inherit" }
      );
      server.on("error", (error) => {
        serverError = error;
      });
      const deadline = Date.now() + config.serverReadyTimeoutMs;
      while (true) {
        if (serverError) throw serverError;
        if (server.exitCode !== null || server.signalCode !== null) {
          throw new Error("The production server exited before it was ready.");
        }
        try {
          const response = await fetch(baseUrl, { signal: AbortSignal.timeout(3000) });
          await response.body?.cancel();
          if (response.ok) break;
        } catch {
          /* Keep waiting for startup until the deadline. */
        }
        if (Date.now() >= deadline) throw new Error("Timed out waiting for the production server.");
        await delay(500);
      }
    }
    await reportSummary(await auditPages(config, baseUrl), "Lighthouse (advisory)");
  } finally {
    server?.kill();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
