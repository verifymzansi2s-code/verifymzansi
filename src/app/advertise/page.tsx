import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import { BrandSurface, brandGoldButtonClassName } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { LiveVideoShowcase } from "@/components/marketing/live-video-showcase";
import { SHOW_ADVERTISE_YOUTUBE_LINE } from "@/lib/hidden-features";
import { formatPlanPrice } from "@/lib/constants/pricing";
import {
  PACKAGE_MIN_SLOTS,
  PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS,
  PACKAGE_MAX_ONLINE_SLOTS,
  PACKAGE_POSTS_PER_SLOT_PER_30_DAYS,
} from "@/lib/billing/slot-packages";

export const metadata = {
  title: "Advertise",
  description:
    "Show local customers what you offer with photos or a short video. Get calls, WhatsApp messages and enquiries directly through VerifyMzansi.",
  alternates: { canonical: "/advertise" },
};

const link =
  "inline-flex min-h-11 items-center gap-2 font-semibold text-link underline-offset-4 hover:underline";
const steps = [
  [
    "Choose where to post",
    "Sell an item on Mzansi Market, list a service on Mzansi Business, or share a stay or event in Tourism & Events.",
  ],
  [
    "Show what customers will get",
    "Film a walk through the room, show the car inside and out or demonstrate your work. Include a price and your area.",
  ],
  [
    "Hear from customers",
    "Once approved, your post can appear in search and the showroom. Customers can call, WhatsApp or send a private enquiry. Follow up from your inbox.",
  ],
];

export default function AdvertisePage() {
  return (
    <>
      <Header />
      <main id="main-content" className="flex-1">
        <BrandSurface as="section" aria-labelledby="advertise-title">
          <div className="container-page relative py-8 sm:py-14">
            <Breadcrumbs items={[{ label: "Advertise" }]} tone="inverse" />
            <h1
              id="advertise-title"
              className="mt-5 max-w-3xl font-display text-4xl font-bold tracking-tight text-white sm:text-6xl"
            >
              Show local customers <span className="text-brand-gold-300">what you offer.</span>
            </h1>
            <p className="mt-4 max-w-xl text-lg leading-7 text-white/90">
              Reach people across South Africa with photos or a short video. Customers contact you
              directly. We take no commission.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-6">
              <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
                <Link href="/post/create" prefetch={false}>
                  Create a post <ArrowRight size={18} aria-hidden="true" />
                </Link>
              </Button>
              <Link
                href="/pricing"
                className="inline-flex min-h-11 items-center font-semibold text-white underline underline-offset-4"
              >
                See pricing
              </Link>
            </div>
          </div>
        </BrandSurface>
        <section
          id="video"
          aria-labelledby="advertise-video-title"
          className="container-page grid scroll-mt-28 items-center gap-8 py-10 lg:grid-cols-[1.2fr_1fr] lg:py-14"
        >
          <div className="max-w-2xl">
            <h2 className="section-title" id="advertise-video-title">
              How to advertise
            </h2>
            <ol className="my-6 space-y-6">
              {steps.map(([title, body], i) => (
                <li className="flex gap-4" key={title}>
                  <span className="font-display text-xl font-bold text-link" aria-hidden="true">
                    0{i + 1}
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold">{title}</h3>
                    <p className="mt-1 leading-7 text-muted-foreground">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <p className="border-t border-border pt-4 text-sm leading-6">
              We review your ID once and check each post before it goes live.{" "}
              <Link href="/trust-safety#badges" className="font-semibold text-link underline">
                What we check
              </Link>
            </p>
          </div>
          <LiveVideoShowcase />
        </section>
        <section
          id="packages"
          aria-labelledby="options"
          className="border-t border-border bg-muted/40"
        >
          <div className="container-page py-10">
            <h2 id="options" className="section-title">
              Which option fits?
            </h2>
            <div className="mt-6 grid gap-6 lg:grid-cols-3">
              <div className="scroll-mt-32" id="individual">
                <h3 className="text-lg font-semibold">Individual</h3>
                <p className="mt-2 leading-7 text-muted-foreground">
                  Keep 1 to 4 posts live. Your first eligible post is free for 7 days from approval.
                  Events are always free to post.
                </p>
                <Link href="/pricing#plans" className={link}>
                  Individual prices →
                </Link>
              </div>
              <div className="scroll-mt-32" id="multi-listing">
                <h3 className="text-lg font-semibold">Multi-listing</h3>
                <p className="mt-2 leading-7 text-muted-foreground">
                  Manage five or more posts with templates, bulk actions and spreadsheet uploads.
                </p>
                <Link href="/pricing/multi-listing" className={link}>
                  Multi-listing prices →
                </Link>
                <details className="text-sm text-muted-foreground">
                  <summary className="cursor-pointer py-2">Rates and payment limits</summary>From{" "}
                  {PACKAGE_MIN_SLOTS} slots at{" "}
                  {formatPlanPrice(PACKAGE_SLOT_PRICE_CENTS_PER_30_DAYS)} per slot per 30 days, for
                  30, 90 or 180 days. Up to {PACKAGE_POSTS_PER_SLOT_PER_30_DAYS} posts going live
                  per slot per 30 days. Above Ozow’s single-payment limit or{" "}
                  {PACKAGE_MAX_ONLINE_SLOTS} slots, pay by invoice at the same price.
                </details>
              </div>
              <div className="scroll-mt-32" id="programmes">
                <h3 className="text-lg font-semibold">Business Sponsors</h3>
                <p className="mt-2 leading-7 text-muted-foreground">
                  Fund posts for a group of local businesses and see how many people they reach.
                </p>
                <Link href="/sponsors#programmes" className={link}>
                  Explore sponsorship →
                </Link>
              </div>
            </div>
          </div>
        </section>
        <div className="container-page space-y-3 py-8">
          <details className="border-b border-border pb-3">
            <summary className="cursor-pointer py-2 font-semibold">
              Will you share my post on social media?
            </summary>
            <p className="max-w-2xl text-muted-foreground">
              Only with your permission. We may select your post for Facebook, Instagram, TikTok or
              YouTube. Sharing is optional and isn’t guaranteed. You can change your choice in your
              dashboard.
            </p>
            {SHOW_ADVERTISE_YOUTUBE_LINE && (
              <p>
                On YouTube, our presenter interviews clients about their businesses, products and
                services, and we run programmes on tourism, business, events and markets.
              </p>
            )}
          </details>
          <div className="flex flex-wrap gap-x-6 text-sm">
            <Link href="/post/create" className={link}>
              Start your post →
            </Link>
            <Link href="/terms#refunds" className={link}>
              Refunds &amp; cancelling in the Terms
            </Link>
            <Link href="/contact?topic=organisation_proposal" className={link}>
              Interviews and proposals
            </Link>
          </div>
        </div>
      </main>
      <Footer showPostBand={false} />
    </>
  );
}
