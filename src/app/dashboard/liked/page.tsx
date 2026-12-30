import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { readFoundationServerSession } from "@/lib/foundation/server-session";
import { readLikedPosts } from "@/lib/foundation/member-activity";

export const metadata = { title: "Liked posts", robots: { index: false, follow: false } };
const sections = {
  market: ["Mzansi Market", "/listing"],
  business: ["Mzansi Business", "/mzansi-business"],
  tourism_events: ["Tourism & Events", "/tourism-events"],
} as const;

export default async function LikedPostsPage() {
  const { api } = await readFoundationServerSession();
  const posts = await readLikedPosts(api).catch(() => null);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Liked posts"
        description="Your latest 100 likes while signed in. Only you can see this list, and only live posts appear."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Liked posts" }]}
      />
      {posts === null ? (
        <p role="alert">We couldn’t load your likes. Please try again later.</p>
      ) : posts.length === 0 ? (
        <p>Tap the heart on a post to find it here while it’s live.</p>
      ) : (
        <ul className="divide-y divide-border">
          {posts.map((post) => {
            const [label, path] = sections[post.area];
            return (
              <li key={post.id}>
                <Link
                  href={path + "/" + post.id}
                  prefetch={false}
                  className="flex min-h-14 items-center justify-between gap-4 py-4 hover:text-link"
                >
                  <span className="min-w-0 break-words font-semibold">
                    <span className="block text-sm font-normal text-muted-foreground">{label}</span>
                    {post.title}
                  </span>
                  <ArrowRight className="shrink-0" aria-hidden="true" size={18} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Link
        href="/video-mode"
        prefetch={false}
        className="inline-flex min-h-11 items-center font-semibold text-link"
      >
        Keep watching →
      </Link>
    </div>
  );
}
