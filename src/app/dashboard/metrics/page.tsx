import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Eye,
  MessageSquare,
  MousePointerClick,
  Phone,
  Shuffle,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/page-header";
import { readEnquiryTotals } from "@/lib/foundation/member-activity";
import { readFoundationPostPerformance } from "@/lib/foundation/post-performance";
import { describeTaps, type PostTaps } from "@/lib/dashboard/describe-taps";
import {
  readFoundationServerSession,
  readFoundationServerUser,
} from "@/lib/foundation/server-session";
import { readRestoredPostManager } from "@/lib/foundation/post-manager";
import {
  buildDashboardItems,
  groupDashboardItems,
  replacedRejectedIds,
} from "@/lib/dashboard/owner-post-items";
import {
  oneDecimal,
  perPostRows,
  timesLabel,
  type PerPostRow,
} from "@/lib/dashboard/performance-rows";
import { AREA_LABELS as SECTION_LABELS } from "@/types/enums";

export const metadata = {
  title: "Performance",
  description: "Track your post views, enquiries, and performance on VerifyMzansi.",
};

/** Taps on a post's contact buttons. A tap is interest, never a confirmed customer. */
const CONTACT_TAPS: ReadonlyArray<[string, string]> = [
  ["whatsapp_click", "WhatsApp"],
  ["phone_click", "Call"],
  ["website_click", "Website"],
  ["directions_click", "Directions"],
  ["booking_click", "Booking"],
  ["ticket_click", "Tickets"],
  ["order_click", "Order"],
  ["app_click", "App"],
  ["social_click", "Social pages"],
];

const APPEARANCES: ReadonlyArray<[string, string]> = [
  ["impression", "Lists"],
  ["showroom_appearance", "Showrooms"],
  ["search_appearance", "Search"],
  ["homepage_appearance", "Homepage"],
  ["organisation_directory_appearance", "Organisation pages"],
];

const REACTIONS: ReadonlyArray<[string, string]> = [
  // The read's "save" figure is the post's likes; bookmarks stay in the visitor's browser.
  ["save", "Likes"],
  ["share", "Shares"],
];

const SOURCE_LABELS: Record<string, string> = {
  direct: "Direct or unknown",
  internal: "Within VerifyMzansi",
  search: "Search engines",
  social: "Social media",
  referral: "Other websites",
};

const AREA_LABELS: Record<string, string> = {
  market: "Mzansi Market",
  business: "Mzansi Business",
  tourism_events: "Tourism & Events",
};

type Engagement = {
  totals: Map<string, number>;
  /** Counted views in the last 30 days: one per visitor per post a day. */
  views: number;
  posts: PerPostRow[];
  /** The older database read listed only the 10 most active posts. */
  cutShort: boolean;
  taps: Map<string, PostTaps | null>;
  sources: Array<{ source: string; events: number }>;
};

const SHOWROOM_LABELS: Record<string, string> = {
  home: "Home showroom",
  business: "Mzansi Business showroom",
  market: "Mzansi Market showroom",
  tourism: "Tourism & Events showroom",
};

type FairShareRow = {
  key: string;
  title: string;
  surface: string;
  appearances: number;
  fairShare: number;
  eligiblePosts: number;
};

/**
 * The owner's figures from the live backend's one read
 * (api.get_my_post_performance, 20261121100028_post_performance_stats.sql):
 * the owner's own posts only. Views and engaged views are all time; the rest
 * covers the last 30 days, and showroom turns the last 7 days next to the fair
 * share (the average for every live post in that showroom).
 */
/**
 * The owner's posts as My posts counts them: every post except a rejected one
 * already replaced by a corrected copy, and the live ones. Null when the list
 * cannot be read (the page then uses the performance read's own counts).
 */
async function readPostCounts(
  api: Awaited<ReturnType<typeof readFoundationServerSession>>["api"],
  accountId: string
) {
  try {
    const manager = await readRestoredPostManager(api, accountId);
    const [listings, businesses, promotions] = manager.responses;
    const items = buildDashboardItems(listings.data, businesses.data, promotions.data);
    const replaced = replacedRejectedIds(items);
    const live = groupDashboardItems(items).active;
    return {
      posts: items.filter((item) => !replaced.has(item.id)).length,
      live: live.map((item) => ({
        id: item.id,
        title: item.title,
        area: SECTION_LABELS[item.area],
      })),
    };
  } catch {
    return null;
  }
}

async function loadPerformance() {
  const { api, account } = await readFoundationServerSession();
  const [performance, counts, enquiries] = await Promise.all([
    readFoundationPostPerformance(api),
    readPostCounts(api, account.account_id),
    readEnquiryTotals(api).catch(() => null),
  ]);
  const { unique_viewers: views30, ...totals } = performance.last_30_days;
  const { rows, cutShort } = perPostRows(
    performance.top_posts.map((post) => ({
      key: post.post_id,
      title: post.title ?? "",
      area: AREA_LABELS[post.area] ?? "",
      appearances: post.appearances,
      // The read's "views" are post opens (every open of the post's page);
      // its "unique_viewers" are counted views (one per visitor a day).
      opens: post.views,
      views: post.unique_viewers,
      contacts: post.contacts,
      saves: post.saves,
      shares: post.shares,
    })),
    counts?.live ?? []
  );
  const engagement: Engagement = {
    totals: new Map(Object.entries(totals)),
    views: views30,
    posts: rows,
    cutShort,
    taps: new Map(performance.top_posts.map((post) => [post.post_id, post.taps ?? null])),
    sources: performance.sources.map((row) => ({ source: row.source, events: row.views })),
  };
  const fairShare: FairShareRow[] = performance.showroom_turns
    .map((row) => ({
      key: `${row.surface}:${row.post_id}`,
      title: row.title || "Untitled post",
      surface: row.surface,
      appearances: row.appearances,
      fairShare: row.fair_share,
      eligiblePosts: row.eligible_posts,
    }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.surface.localeCompare(b.surface));
  return { performance, engagement, fairShare, counts, enquiries };
}

/** One group of 30-day figures, busiest first, without the kinds that never happened. */
function Breakdown({
  title,
  rows,
  total,
}: {
  title: string;
  rows: ReadonlyArray<[string, string]>;
  total: (key: string) => number;
}) {
  const used = rows.filter(([key]) => total(key) > 0).sort(([a], [b]) => total(b) - total(a));
  return (
    <section aria-label={title}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {used.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">None yet</p>
      ) : (
        <dl className="mt-1 text-sm">
          {used.map(([key, label]) => (
            <div key={key} className="flex justify-between gap-3 border-b border-border/60 py-2">
              <dt>{label}</dt>
              <dd className="font-semibold tabular-nums">{total(key).toLocaleString("en-ZA")}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export default async function MetricsPage() {
  const user = await readFoundationServerUser();
  if (!user) redirect("/login");

  const { performance, engagement, fairShare, counts, enquiries } = await loadPerformance();
  const total = (key: string) => engagement.totals.get(key) ?? 0;
  const sum = (keys: ReadonlyArray<[string, string]>) =>
    keys.reduce((count, [key]) => count + total(key), 0);
  const number = (value: number) => value.toLocaleString("en-ZA");
  const engagementTotal =
    sum(CONTACT_TAPS) + sum(APPEARANCES) + sum(REACTIONS) + total("detail_view") + engagement.views;

  // From being seen to being contacted, each step its own figure.
  const journey = [
    {
      label: "Appeared",
      value: number(sum(APPEARANCES)),
      note: "Times your posts were shown",
      icon: Eye,
      tone: "area-market-tile",
    },
    {
      label: "Viewed",
      value: number(engagement.views),
      note: `One per visitor a day for each post. Pages opened ${number(total("detail_view"))} times`,
      icon: MousePointerClick,
      tone: "area-business-tile",
    },
    {
      label: "Contact taps",
      value: number(sum(CONTACT_TAPS)),
      note: "Taps on Call, WhatsApp, website and other buttons",
      icon: Phone,
      tone: "area-tourism-tile",
    },
    {
      label: "Enquiries received",
      value: enquiries ? number(enquiries.received) : "—",
      note: enquiries
        ? `Messages received. ${number(enquiries.unread)} not read yet`
        : "Open your enquiries to see your messages",
      icon: MessageSquare,
      tone: "bg-brand-gold-100 text-meaning-star dark:bg-brand-gold-400/15",
    },
  ];

  const allTime = [
    ["Posts", number(counts?.posts ?? performance.posts)],
    ["Live now", number(counts?.live.length ?? performance.live_posts)],
    ["Views", number(performance.views)],
    ["Engaged views", number(performance.engaged_views)],
  ] as const;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Performance"
        description="How often your posts appeared, how many views they got and how people contacted you."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Performance" }]}
      />

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
            <CardTitle as="h2" className="text-lg">
              Last 30 days
            </CardTitle>
            <Link
              href="/dashboard/leads"
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline-offset-4 hover:underline"
            >
              Open your enquiries
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        </CardHeader>
        <CardContent>
          {engagementTotal === 0 && enquiries?.received === 0 ? (
            <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center">
              <span aria-hidden="true" className="empty-state-icon">
                <BarChart3 className="h-6 w-6" />
              </span>
              <p className="mt-3 text-sm font-semibold text-foreground">No activity yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Views and contact taps show here once people find your posts.
              </p>
              <Link
                href="/post/create"
                className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-link underline-offset-4 hover:underline"
              >
                Create a post
              </Link>
            </div>
          ) : (
            <div className="space-y-6">
              <dl
                aria-label="From seen to contacted"
                className="grid gap-3 min-[400px]:grid-cols-2 lg:grid-cols-4"
              >
                {journey.map(({ label, value, note, icon: Icon, tone }) => (
                  <div
                    key={label}
                    className="flex flex-col rounded-2xl border border-border/70 bg-background/50 p-4"
                  >
                    <dt className="flex items-center gap-2 text-sm font-semibold">
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tone}`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      {label}
                    </dt>
                    <dd className="mt-2 font-display text-3xl font-bold tabular-nums">{value}</dd>
                    <dd className="mt-1 text-xs leading-5 text-muted-foreground">{note}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm leading-6 text-muted-foreground">
                A contact tap means someone was interested. It doesn’t mean they called, sent a
                message or bought something. Enquiries are messages people really sent you through
                VerifyMzansi.
              </p>

              <div className="grid gap-x-8 gap-y-6 md:grid-cols-3">
                <Breakdown title="Contact taps" rows={CONTACT_TAPS} total={total} />
                <Breakdown title="Where you appeared" rows={APPEARANCES} total={total} />
                <Breakdown title="Reactions" rows={REACTIONS} total={total} />
              </div>

              {engagement.posts.length > 0 ? (
                <section aria-labelledby="per-post-heading">
                  <h3 id="per-post-heading" className="mb-2 text-sm font-semibold">
                    By post
                  </h3>
                  {engagement.cutShort ? (
                    <p className="mb-2 text-xs text-muted-foreground">
                      Showing your 10 most active posts.
                    </p>
                  ) : null}
                  <ul className="grid gap-3 md:grid-cols-2">
                    {engagement.posts.map((post) => (
                      <li
                        key={post.key}
                        className="rounded-xl border border-border/70 bg-background/50 p-3"
                      >
                        <p className="truncate font-medium">{post.title || "Untitled post"}</p>
                        <p className="text-xs text-muted-foreground">{post.area}</p>
                        <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                          {(
                            [
                              ["Appeared", post.appearances],
                              ["Viewed", post.views],
                              ["Opened", post.opens],
                              ["Contact taps", post.contacts],
                              ["Likes", post.saves],
                              ["Shares", post.shares],
                            ] as const
                          ).map(([label, value]) => (
                            <div key={label}>
                              <dt className="text-muted-foreground">{label}</dt>
                              <dd className="font-semibold tabular-nums">
                                {value.toLocaleString("en-ZA")}
                              </dd>
                            </div>
                          ))}
                        </dl>
                        {describeTaps(engagement.taps.get(post.key) ?? null) ? (
                          <p className="mt-2 text-xs text-muted-foreground">
                            {describeTaps(engagement.taps.get(post.key) ?? null)}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}

              {engagement.sources.length > 0 ? (
                <section aria-labelledby="traffic-heading">
                  <h3 id="traffic-heading" className="mb-2 text-sm font-semibold">
                    Where post opens came from
                  </h3>
                  <ul className="space-y-1 text-sm">
                    {engagement.sources.map((row) => (
                      <li
                        key={row.source}
                        className="flex justify-between gap-3 border-b border-border/60 py-2"
                      >
                        <span>{SOURCE_LABELS[row.source] ?? row.source}</span>
                        <span className="tabular-nums">{row.events.toLocaleString("en-ZA")}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle as="h2" className="text-lg">
            All time
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {allTime.map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="font-display text-2xl font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm leading-6 text-muted-foreground">
            Enquiries still on file:{" "}
            <strong className="text-foreground">{number(performance.leads)}</strong>. Enquiries are
            deleted with their post, so this number can go down.
          </p>
          <details className="mt-1 text-sm leading-6 text-muted-foreground">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-foreground">
              How we count
            </summary>
            <p>
              Views count each visitor once a day per post: on the post&apos;s page, in full-screen,
              or when its video plays on a card for 2 seconds. Opens count every time a post&apos;s
              page was opened, so one visitor can open a post more than once. An engaged view is
              someone who stayed to watch, or who interacted with your post.
            </p>
          </details>
        </CardContent>
      </Card>
      {fairShare.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle as="h2" className="flex items-center gap-2 text-lg">
              <Shuffle aria-hidden="true" className="h-5 w-5 text-muted-foreground" />
              Showroom turns, last 7 days
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              Every live post gets a fair turn. Posts seen least go next, new posts get a 3-day head
              start, and visitors see posts from their own city and province first, mixed with the
              rest of South Africa. Likes help a little but never jump the queue.{" "}
              <Link href="/help/showroom" className="font-medium underline underline-offset-2">
                How the showroom works
              </Link>
            </p>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/60 text-sm">
              {fairShare.map((row) => (
                <li
                  key={row.key}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{row.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {SHOWROOM_LABELS[row.surface] ?? row.surface} · {row.eligiblePosts} live posts
                    </span>
                  </span>
                  <span className="text-right tabular-nums">
                    <span className="font-semibold">{row.appearances.toLocaleString("en-ZA")}</span>{" "}
                    <span className="text-xs text-muted-foreground">
                      {timesLabel(row.appearances)} · fair share {oneDecimal(row.fairShare)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
