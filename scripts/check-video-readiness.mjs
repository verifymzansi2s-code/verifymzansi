import { pathToFileURL } from "node:url";
import { activeVersionIds } from "./lib/cloudflare-deployment-bindings.mjs";
import { runWranglerJson } from "./lib/cloudflare-wrangler.mjs";

// Video processing's own release check. The website's release succeeds without
// the video copies Worker, so this says separately whether that Worker serves
// this exact commit (every deploy is tagged with it). A failure turns the
// "Video readiness" job red and never rolls the website back.
//
// It does not prove that a video converts: that needs a real video, and the
// admin home then says "Verified" (docs/RUNBOOK.md, "Is video processing ready?").

const WORKER = "verifymzansi-video-copies";

/** What is wrong, or null when `sha`'s Worker takes all traffic. */
export async function videoReadinessProblem({ sha, deployed }, wrangler = runWranglerJson) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? "")) return "DEPLOY_TARGET_SHA must be a commit SHA";
  if (deployed !== "success")
    return `the deploy of ${WORKER} did not succeed (${deployed || "not run"})`;
  let ids;
  let tag;
  try {
    const selectors = { workerName: WORKER };
    ids = activeVersionIds(await wrangler(["deployments", "list"], selectors));
    if (ids.length === 1)
      tag = (await wrangler(["versions", "view", ids[0]], selectors))?.annotations?.["workers/tag"];
  } catch {
    // The error of a child process repeats its command and output.
    return `the running version of ${WORKER} could not be read`;
  }
  if (ids.length !== 1) return `${WORKER} splits its traffic over ${ids.length} versions`;
  return tag === sha ? null : `${WORKER} runs "${tag ?? "(no tag)"}", not ${sha}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const problem = await videoReadinessProblem({
    sha: process.env.DEPLOY_TARGET_SHA,
    deployed: process.env.VIDEO_DEPLOY_OUTCOME,
  });
  if (problem) {
    console.error(`::error title=Video processing not ready::${problem}`);
    process.exit(1);
  }
  console.log(`${WORKER} serves ${process.env.DEPLOY_TARGET_SHA}.`);
}
