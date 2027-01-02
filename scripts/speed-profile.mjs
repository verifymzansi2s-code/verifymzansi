#!/usr/bin/env node
// Measures the website the way a visitor gets it: a production build with
// browser test mode off, on this machine, with the test copy's made-up people
// and posts. It never touches the live website or its database.
//
//   VERIFYMZANSI_SPEED_PROFILE=1 node --import tsx scripts/foundation-e2e.mjs build
//   node scripts/speed-profile.mjs            five runs of every page
//   node scripts/speed-profile.mjs --runs=1   a quick look
//
// Advisory: speed never fails it. It fails when a page cannot be measured, or
// when test mode is on by mistake (the results would then say nothing about
// visitors). Blocking limits stay in scripts/check-bundle-budget.ts.
//
// Lighthouse loads pages and does not click, so it cannot measure INP (the
// delay after a tap); TBT is the nearest figure it has.
import { spawn, spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { E2E_FIXTURE } from "./lib/foundation-e2e-target.mjs";
import {
  assertPortAvailable,
  auditPages,
  parseRuns,
  readBuildId,
  reportSummary,
} from "./run-lighthouse.mjs";

const HOST = "127.0.0.1";
const BASE_URL = `http://${HOST}:${E2E_FIXTURE.appPort}`;
const PAGES = [
  "/",
  "/mzansi-market",
  "/mzansi-business",
  "/tourism-events",
  "/video-mode",
  "/advertise",
  "/search",
  "/login",
];
/** The browsers can look up no address but this machine's own. */
const LOCAL_ONLY = `MAP * ~NOTFOUND , EXCLUDE ${HOST}`;
const DETAIL_PATHS = { business: "/mzansi-business", event: "/tourism-events" };

/** The area pages plus one post of each kind the test copy holds. */
export function pagesToMeasure(posts) {
  const details = Object.entries(DETAIL_PATHS).map(([kind, path]) => {
    const post = posts.find((candidate) => candidate.kind === kind);
    if (!post) throw new Error(`The test copy has no ${kind} post to measure`);
    return `${path}/${post.id}`;
  });
  return [...PAGES, ...details];
}

/** Refuses a page made in browser test mode, which leaves things out. */
export function assertVisitorPage(html) {
  if (!/<html[\s>]/i.test(html)) throw new Error("The website did not answer with a page");
  if (/<html[^>]*\sdata-playwright=/i.test(html))
    throw new Error(
      "Browser test mode is on, so these pages are not what a visitor gets. Build and serve with VERIFYMZANSI_SPEED_PROFILE=1."
    );
}

/** Proves that the pop-up opens and that a card below the fold rises into
 * place when the visitor reaches it (src/components/marketing/auto-reveal.tsx). */
async function assertVisitorBehaviour(baseUrl) {
  const browser = await chromium.launch({ args: [`--host-resolver-rules=${LOCAL_ONLY}`] });
  try {
    const page = await browser.newPage({ viewport: { width: 412, height: 823 } });
    await page.addInitScript(() => {
      const animate = Element.prototype.animate;
      window.__entrances = [];
      Element.prototype.animate = function (...args) {
        const belowFold = this.getBoundingClientRect().top > window.innerHeight;
        const animation = animate.apply(this, args);
        if (belowFold) window.__entrances.push({ card: this, animation });
        return animation;
      };
    });
    await page.goto(baseUrl);
    const popUp = page.getByRole("dialog", { name: "We're launching soon." });
    await popUp.waitFor({ state: "visible", timeout: 20_000 }).catch(() => {
      throw new Error("The pre-launch pop-up did not open, so this is not what a visitor gets");
    });
    await popUp.getByRole("button", { name: "Close", exact: true }).click();
    await popUp.waitFor({ state: "hidden" });
    const noEntrance = () => {
      throw new Error("No card rose into place on scrolling, so this is not what a visitor gets");
    };
    await page
      .waitForFunction(
        () => {
          window.__waiting = window.__entrances.find(
            ({ card, animation }) => card.isConnected && animation.playState === "paused"
          );
          return Boolean(window.__waiting);
        },
        null,
        { timeout: 20_000 }
      )
      .catch(noEntrance);
    await page.evaluate(() => window.__waiting.card.scrollIntoView({ block: "center" }));
    await page
      .waitForFunction(
        () => ["running", "finished"].includes(window.__waiting.animation.playState),
        null,
        { timeout: 10_000 }
      )
      .catch(noEntrance);
  } finally {
    await browser.close();
  }
}

async function startWebsite() {
  await assertPortAvailable(HOST, E2E_FIXTURE.appPort);
  const server = spawn(
    process.execPath,
    ["--import", "tsx", "scripts/foundation-e2e.mjs", "serve"],
    {
      env: { ...process.env, VERIFYMZANSI_SPEED_PROFILE: "1", PLAYWRIGHT_SKIP_BUILD: "1" },
      stdio: ["ignore", "inherit", "inherit"],
      windowsHide: true,
    }
  );
  const deadline = Date.now() + 240_000;
  while (true) {
    if (server.exitCode !== null) throw new Error("The website stopped before it was ready");
    const ready = await fetch(BASE_URL, {
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    }).then(
      (response) => response.ok,
      () => false
    );
    if (ready) return server;
    if (Date.now() >= deadline) {
      stopWebsite(server);
      throw new Error("The website was not ready in time");
    }
    await delay(500);
  }
}

/** Stops the website with everything it started (Windows ends only the parent). */
function stopWebsite(server) {
  if (process.platform === "win32")
    spawnSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true });
  else server.kill();
}

async function main() {
  const runs = parseRuns(process.argv.slice(2)) ?? 5;
  const shared = JSON.parse(await readFile("lighthouse.config.json", "utf8"));
  const server = await startWebsite();
  try {
    assertVisitorPage(await (await fetch(BASE_URL, { redirect: "error" })).text());
    await assertVisitorBehaviour(BASE_URL);
    const { posts } = JSON.parse(await readFile(E2E_FIXTURE.stateFile, "utf8"));
    const summary = await auditPages(
      {
        chromeFlags: `${shared.chromeFlags} --host-resolver-rules="${LOCAL_ONLY}"`,
        // Speed only: some of these pages are kept out of search on purpose.
        thresholds: { performance: shared.thresholds.performance },
        pageTimeoutMs: 90_000,
        runs,
        build: await readBuildId(),
        paths: pagesToMeasure(posts),
      },
      BASE_URL,
      "tmp/speed-profile"
    );
    await reportSummary(
      summary,
      `Speed profile: median of ${runs} (lowest to highest), made-up data`
    );
  } finally {
    stopWebsite(server);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
