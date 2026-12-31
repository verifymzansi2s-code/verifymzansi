import Link from "next/link";
import { ArrowRight, Play, ShieldCheck } from "lucide-react";
import { GetAppCard } from "@/components/pwa/get-app-card";
import { cn } from "@/lib/utils";

const textLink =
  "inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2";
const outlineLink =
  "inline-flex min-h-12 items-center gap-2 rounded-full border border-border bg-background px-5 text-sm font-semibold text-foreground transition-colors hover:border-link hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function HomeAboutSection() {
  return (
    <section aria-label="How VerifyMzansi works" className="border-t border-border/60">
      <div className="container-page py-8 lg:py-14">
        <div className="grid overflow-hidden rounded-3xl border border-border bg-card elev-xs lg:grid-cols-2">
          <div className="flex flex-col justify-center p-6 sm:p-10 lg:p-12">
            <p className="text-sm font-semibold text-link">How VerifyMzansi works</p>
            <h2 className="mt-2 font-display text-3xl font-bold leading-tight text-foreground sm:text-4xl">
              Seen something you like?
            </h2>
            <p className="mt-3 max-w-lg leading-7 text-muted-foreground">
              Open the post to contact the seller, business or host directly. We review the ID of
              everyone who posts.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
              {/* Video mode is for phones and tablets; desktops go back up to the posts. */}
              <Link className={cn(outlineLink, "lg:hidden")} href="/video-mode" prefetch={false}>
                <Play aria-hidden="true" size={16} />
                Keep watching
              </Link>
              <a className={cn(outlineLink, "hidden lg:inline-flex")} href="#latest-posts">
                <Play aria-hidden="true" size={16} />
                Keep watching
              </a>
              <Link
                className={cn(textLink, "text-link focus-visible:ring-ring")}
                href="/trust-safety#badges"
                prefetch={false}
              >
                <ShieldCheck aria-hidden="true" size={17} />
                What we check
              </Link>
            </div>
          </div>
          <div className="relative flex flex-col justify-center overflow-hidden bg-gradient-to-br from-brand-green-800 to-brand-green-950 p-6 text-white sm:p-10 lg:p-12">
            <div
              aria-hidden="true"
              className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.05] invert"
            />
            <div className="relative">
              <p className="text-sm font-semibold text-brand-gold-200">Advertise on VerifyMzansi</p>
              <h2 className="mt-2 font-display text-3xl font-bold leading-tight sm:text-4xl">
                Show local customers <span className="text-brand-gold-300">what you offer.</span>
              </h2>
              <p className="mt-3 max-w-lg leading-7 text-white/90">
                Add photos or a short video. Customers can call, WhatsApp or send an enquiry. We
                take no commission.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">
                <Link
                  href="/post/create"
                  prefetch={false}
                  className="inline-flex min-h-12 items-center gap-2 rounded-full bg-brand-gold-300 px-6 text-sm font-bold text-brand-green-950 transition-colors hover:bg-brand-gold-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  Create a post <ArrowRight aria-hidden="true" size={17} />
                </Link>
                <Link
                  href="/pricing"
                  prefetch={false}
                  className={cn(textLink, "focus-visible:ring-white")}
                >
                  See pricing
                </Link>
                <Link
                  href="/advertise"
                  prefetch={false}
                  className={cn(textLink, "focus-visible:ring-white")}
                >
                  How to advertise
                </Link>
              </div>
            </div>
          </div>
        </div>
        <GetAppCard className="mt-6" />
      </div>
    </section>
  );
}
