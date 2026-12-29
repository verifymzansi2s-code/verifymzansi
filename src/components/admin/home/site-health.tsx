import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readFoundationStaffCosts } from "@/lib/foundation/staff-costs";
import type { OperationsHealth } from "@/lib/foundation/operations-health";
import { readOperationsHealth } from "@/lib/foundation/staff-waiting-reads";
import { readCloudflareTraffic, type CloudflareTraffic } from "@/lib/monitoring/cloudflare";
import { readStorageWatch, type StorageWatchState } from "@/lib/monitoring/storage-watch";
import {
  readAccountEmails,
  readOutcomes,
  type AccountEmails,
  type OutcomeCounts,
  type Reading,
} from "@/lib/monitoring/outcome-counts";
import { readVideoReadiness, type VideoReadiness } from "@/lib/monitoring/video-readiness";
import { formatCount, SectionHeading } from "./home-cards";

/**
 * Website health on the admin home (plan B3; owner decisions O1, O2 and cuts
 * 10, 11): traffic and errors from Cloudflare, the database and storage
 * against their plan limits and the services' allowances from our own
 * allowance list (api.staff_cost_overview), and email delivery from our own
 * send list (api.get_staff_operations_health), whether video processing
 * runs this release (its Worker deploys apart from the website), and what
 * failed for people (lib/monitoring/outcome-counts.ts). No new tables. Each card stands alone: one that is not set up says "Not
 * connected", one that could not be read says "Could not load", never zero
 * or "All clear".
 */

type Costs = Awaited<ReturnType<typeof readFoundationStaffCosts>>;
type CostLine = Costs["lines"][number];
type Emails = OperationsHealth["emails"];

const NOT_CONNECTED = "Not connected";
const COULD_NOT_LOAD = "Could not load";

function formatBytes(value: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${new Intl.NumberFormat("en-ZA", { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(size)} ${units[unit]}`;
}

/** "120 MB of 500 MB (24%)", or what is known of it. */
export function usageText(line: CostLine | undefined): string {
  if (!line || line.used === null) return COULD_NOT_LOAD;
  const show = (value: string) =>
    line.unit === "bytes" ? formatBytes(Number(value)) : formatCount(Number(value));
  if (line.free_quantity === null) return show(line.used);
  const percent = Math.round((100 * Number(line.used)) / Number(line.free_quantity));
  return `${show(line.used)} of ${show(line.free_quantity)} (${percent}%)`;
}

function Card({
  title,
  source,
  children,
}: {
  title: string;
  source: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-xs text-muted-foreground">{source}</p>
      </div>
      <div className="text-sm">{children}</div>
    </div>
  );
}

function Missing({ text }: { text: string }) {
  return <p className="text-muted-foreground">{text}</p>;
}

function Rows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TrafficCard({ traffic }: { traffic: CloudflareTraffic }) {
  return (
    <Card title="Traffic and errors" source="Cloudflare">
      {traffic.status === "not_connected" ? (
        <Missing text={NOT_CONNECTED} />
      ) : traffic.status === "error" ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <Rows
          rows={[
            [
              "Visitors (today · 7 days)",
              `${formatCount(traffic.today.visitors)} · ${formatCount(traffic.week.visitors)}`,
            ],
            [
              "Page views",
              `${formatCount(traffic.today.pageViews)} · ${formatCount(traffic.week.pageViews)}`,
            ],
            [
              "Requests",
              `${formatCount(traffic.today.requests)} · ${formatCount(traffic.week.requests)}`,
            ],
            [
              "Server errors (24 hours · 7 days)",
              `${formatCount(traffic.today.serverErrors)} · ${formatCount(traffic.week.serverErrors)}`,
            ],
          ]}
        />
      )}
    </Card>
  );
}

const dayText = (at: string) =>
  new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(at)
  );

/** "5.2 GB of 10 GB on 29 December", or why there is no size. */
export function storageText(storage: StorageWatchState): string {
  if (storage.status !== "ok") {
    if (storage.status === "not_connected") return NOT_CONNECTED;
    return storage.status === "error" ? COULD_NOT_LOAD : "Not measured yet";
  }
  return `${(storage.bytes / 1e9).toFixed(1)} GB of 10 GB on ${dayText(storage.day)}`;
}

/** Why the size above is missing or not today's; null when it is complete. */
export function storageProblem(storage: StorageWatchState): string | null {
  if (storage.status === "not_measured" && storage.reason)
    return `No complete size yet: ${storage.reason}.`;
  if (storage.status !== "ok" || !storage.incomplete) return null;
  const { since, reason } = storage.incomplete;
  return `Not up to date: no complete size since ${dayText(since)}${reason ? ` (${reason})` : ""}. The real size may be higher.`;
}

export function DatabaseCard({
  costs,
  storage,
}: {
  costs: Costs | null;
  storage: StorageWatchState;
}) {
  const line = (metric: string) => costs?.lines.find((l) => l.metric === metric);
  const problem = storageProblem(storage);
  return (
    <Card title="Database" source="Our own database, against the plan limits">
      <Rows
        rows={[
          ["Database size", usageText(line("database_bytes"))],
          ["Photos, videos and ID documents", usageText(line("object_storage_bytes"))],
          ["All files, measured by Cloudflare", storageText(storage)],
        ]}
      />
      {problem ? <p className="mt-2 font-medium">{problem}</p> : null}
    </Card>
  );
}

/** Uploads, enquiries, videos and account emails that failed, of how many. */
export function FailuresCard({
  outcomes,
  emails,
}: {
  outcomes: Reading<OutcomeCounts>;
  emails: Reading<AccountEmails>;
}) {
  const text = <T,>(reading: Reading<{ day: T; week: T }>, of: (counts: T) => [number, number]) => {
    if (reading.status !== "ok")
      return reading.status === "not_connected" ? NOT_CONNECTED : COULD_NOT_LOAD;
    return [reading.value.day, reading.value.week]
      .map(of)
      .map(([failed, all]) => `${formatCount(failed)} of ${formatCount(all)}`)
      .join(" · ");
  };
  return (
    <Card
      title="Failures people meet"
      source="Our own counts and Cloudflare, last 24 hours (emails: today) · 7 days"
    >
      <Rows
        rows={[
          [
            "Uploads that failed",
            text(outcomes, (n) => {
              const failed = n.upload_failed + n.upload_no_answer;
              return [failed, failed + n.upload_ok];
            }),
          ],
          [
            "Enquiries that failed",
            text(outcomes, (n) => [n.enquiry_failed, n.enquiry_failed + n.enquiry_ok]),
          ],
          [
            "Videos that did not start",
            text(outcomes, (n) => {
              const failed = n.video_failed + n.video_not_started;
              return [failed, failed + n.video_started + n.video_slow];
            }),
          ],
          [
            "Videos that started late",
            text(outcomes, (n) => [n.video_slow, n.video_started + n.video_slow]),
          ],
          [
            "Videos that stopped to load",
            text(outcomes, (n) => [n.video_stalled, n.video_started + n.video_slow]),
          ],
          ["Sign-up and password emails not delivered", text(emails, (n) => [n.failed, n.sent])],
        ]}
      />
    </Card>
  );
}

/** What staff may rely on: never "ready" from the website's own health. */
function videoText(video: VideoReadiness): [state: string, meaning: string] {
  switch (video.status) {
    case "silent":
      return [
        "Not running",
        video.at
          ? `The video processor last called the website on ${dayText(video.at)}. Videos wait.`
          : "The video processor has not called the website yet. Videos wait.",
      ];
    case "other_version":
      return [
        "Not ready",
        "The video processor runs another release than the website: its last deploy failed, or one of the two was rolled back.",
      ];
    case "other_container":
      return [
        "Not ready",
        `On ${dayText(video.at)} a video was processed by another container program than this release's. It is ready again once a video has been converted.`,
      ];
    case "not_tested":
      return ["Not tested", "It runs this release, but has processed no video with it yet."];
    case "conversion_not_tested":
      return [
        "Partly tested",
        `It processed a video on ${dayText(video.at)}, but none yet that had to be converted.`,
      ];
    case "verified":
      return ["Working", `With this release, a video was converted on ${dayText(video.at)}.`];
    default:
      return [NOT_CONNECTED, "The website cannot tell which release the video processor runs."];
  }
}

export function VideoCard({ video }: { video: VideoReadiness }) {
  const [state, meaning] = videoText(video);
  return (
    <Card title="Video processing" source="Released apart from the website">
      <p className="font-medium">{state}</p>
      <p className="text-muted-foreground">{meaning}</p>
    </Card>
  );
}

export function EmailCard({ emails }: { emails: Emails | null }) {
  return (
    <Card title="Email" source="Our own send list">
      {!emails ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <Rows
          rows={[
            ["Waiting to send", formatCount(emails.waiting)],
            ["Stuck", formatCount(emails.stuck)],
          ]}
        />
      )}
    </Card>
  );
}

export function CostsCard({ costs }: { costs: Costs | null }) {
  return (
    <Card title="This month's costs" source="Each service against our allowance list">
      {!costs ? (
        <Missing text={COULD_NOT_LOAD} />
      ) : (
        <ul className="space-y-2">
          {costs.lines.map((line) => (
            <li key={line.metric}>
              <p>
                <span className="font-medium">{line.provider}</span>: {line.label}
              </p>
              <p className="text-xs text-muted-foreground">
                {line.measurement === "provider_required"
                  ? "Read on the provider's own dashboard"
                  : usageText(line)}
                {" · "}
                {line.overage_note}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The cards, each read on its own (admins only; the page decides). */
export async function SiteHealth() {
  const { api } = await readFoundationServerSession();
  const [traffic, costs, health, storage, video, outcomes, accountEmails] =
    await Promise.allSettled([
      readCloudflareTraffic(),
      readFoundationStaffCosts(api),
      // The same read as the figures above it on the home.
      readOperationsHealth(),
      readStorageWatch(),
      readVideoReadiness(),
      readOutcomes(),
      readAccountEmails(),
    ]);
  const costRead = costs.status === "fulfilled" ? costs.value : null;
  return (
    <section className="space-y-3" aria-labelledby="home-site-health">
      <div id="home-site-health">
        <SectionHeading
          title="Website health"
          description="Traffic and errors, the database, email, video processing and this month's costs."
        />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <TrafficCard
          traffic={traffic.status === "fulfilled" ? traffic.value : { status: "error" }}
        />
        <DatabaseCard
          costs={costRead}
          storage={storage.status === "fulfilled" ? storage.value : { status: "error" }}
        />
        <EmailCard emails={health.status === "fulfilled" ? health.value.emails : null} />
        <VideoCard video={video.status === "fulfilled" ? video.value : { status: "unknown" }} />
        <FailuresCard
          outcomes={outcomes.status === "fulfilled" ? outcomes.value : { status: "error" }}
          emails={accountEmails.status === "fulfilled" ? accountEmails.value : { status: "error" }}
        />
        <CostsCard costs={costRead} />
      </div>
    </section>
  );
}

export function SiteHealthSkeleton() {
  return (
    <section className="space-y-3" aria-label="Website health" aria-busy="true">
      <SectionHeading title="Website health" />
      <div className="grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="h-32 animate-pulse rounded-xl border bg-muted/40" />
        ))}
      </div>
    </section>
  );
}
