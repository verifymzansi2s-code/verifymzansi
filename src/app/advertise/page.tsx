import Link from "next/link";
import {
  ArrowRight,
  Building2,
  Globe,
  Landmark,
  Layers,
  MessageCircle,
  Search,
  ShoppingBag,
  TreePalm,
  User,
} from "lucide-react";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import { BrandSurface, brandGoldButtonClassName } from "@/components/brand";
import { SectionHeading } from "@/components/safety/info-hero";
import { QuestionList } from "@/components/shared/question-list";
import { Button } from "@/components/ui/button";
import { LiveVideoShowcase } from "@/components/marketing/live-video-showcase";
import { PACKAGE_MIN_SLOTS } from "@/lib/billing/slot-packages";
import { SHOW_ADVERTISE_YOUTUBE_LINE } from "@/lib/hidden-features";
import { cn } from "@/lib/utils";

export const metadata = {
  title: "Advertise",
  description:
    "Show local customers what you offer with photos or a short video. Get calls, WhatsApp messages and enquiries directly through VerifyMzansi.",
  alternates: { canonical: "/advertise" },
};

const link =
  "inline-flex min-h-11 items-center gap-1.5 rounded-sm font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const STEPS = [
  {
    title: "Get verified",
    body: "Confirm your phone number, then take a photo of your South African ID and a selfie. You do this once.",
  },
  {
    title: "Create your post",
    body: "Add photos or a short video, your price and your area. Walk through the room, show the car inside and out, or film yourself at work.",
  },
  {
    title: "Hear from customers",
    body: "We check your post before it goes live. Then customers can call, WhatsApp or send you a private enquiry.",
  },
] as const;

const SECTIONS = [
  {
    icon: ShoppingBag,
    tile: "area-market-tile",
    name: "Mzansi Market",
    body: "Things you want to sell: cars, phones, furniture, equipment.",
    action: "Sell something",
    href: "/post/create-listing",
  },
  {
    icon: Building2,
    tile: "area-business-tile",
    name: "Mzansi Business",
    body: "Your shop, trade or service, with your area and opening hours.",
    action: "List your business",
    href: "/post/create-business",
  },
  {
    icon: TreePalm,
    tile: "area-tourism-tile",
    name: "Tourism & Events",
    body: "Stays, tours and venues. Posting an event is always free.",
    action: "Add your place or event",
    href: "/post/create-tourism",
  },
] as const;

const REACH = [
  {
    icon: Search,
    title: "They find your post",
    body: "In its section and in search. Every live post also gets a fair turn in the showroom at the top of our pages.",
  },
  {
    icon: MessageCircle,
    title: "They contact you directly",
    body: "Your buttons can include Call, WhatsApp, a private enquiry, directions, your website or your booking page.",
  },
  {
    icon: Globe,
    title: "You see what happened",
    body: "Your dashboard shows views, contact taps and enquiries received.",
  },
] as const;

const OPTIONS = [
  {
    id: "individual",
    icon: User,
    name: "Individual",
    who: "One item, one business or up to 4 posts live at once.",
    note: "Your first post is free for 7 days from approval.",
    href: "/pricing#plans",
    cta: "Individual pricing",
  },
  {
    id: "multi-listing",
    icon: Layers,
    name: "Multi-listing",
    who: `${PACKAGE_MIN_SLOTS} or more posts live at once, for dealers, agencies and shops with stock.`,
    note: "Includes templates, bulk actions and spreadsheet upload.",
    href: "/pricing/multi-listing",
    cta: "Multi-listing pricing",
  },
  {
    id: "programmes",
    icon: Landmark,
    name: "Business Sponsors",
    who: "Organisations that pay for local businesses to be seen.",
    note: "You choose the businesses. We review every person’s ID.",
    href: "/sponsors",
    cta: "How sponsorship works",
  },
] as const;

// Built on each render: one answer follows a switch in hidden-features.
const questions = () => [
  {
    q: "Do you take commission?",
    a: (
      <p>
        No. Customers deal with you directly, and what they pay you is yours. We sell posting slots
        only.
      </p>
    ),
  },
  {
    q: "What do you check before my post goes live?",
    a: (
      <p>
        Your phone, ID and selfie, once, and then each post. We don’t check your products or the
        quality of your work.{" "}
        <Link href="/trust-safety#badges" className={link}>
          What we check
        </Link>
      </p>
    ),
  },
  {
    q: "Will my plan renew by itself?",
    a: (
      <p>
        No. You pay once for a fixed number of days, and nothing is charged again unless you buy
        again.{" "}
        <Link href="/terms#refunds" className={link}>
          Refunds and cancelling in the Terms
        </Link>
      </p>
    ),
  },
  {
    q: "Will you share my post on social media?",
    a: (
      <>
        <p>
          Only with your permission. We may select your post for our Facebook, Instagram, TikTok or
          YouTube. Sharing is optional and isn’t guaranteed. You choose when you submit your post
          and can change it in your dashboard.
        </p>
        {SHOW_ADVERTISE_YOUTUBE_LINE && (
          <p>
            On YouTube, our presenter interviews clients about their businesses, products and
            services, and we run programmes on tourism, business, events and markets.
          </p>
        )}
      </>
    ),
  },
  {
    q: "Can you promise me customers?",
    a: (
      <p>
        No. We can’t promise views, enquiries or sales. Clear photos, a short video, a price and
        quick replies give your post its best chance.
      </p>
    ),
  },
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
              Post photos or a short video and let customers contact you directly. Your first post
              is free, and we take no commission.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
              <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
                <Link href="/post/create" prefetch={false}>
                  Create a post <ArrowRight size={18} aria-hidden="true" />
                </Link>
              </Button>
              <Link
                href="/pricing"
                className="inline-flex min-h-11 items-center rounded-sm font-semibold text-white underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                See pricing
              </Link>
            </div>
          </div>
        </BrandSurface>

        <section
          id="video"
          aria-labelledby="advertise-video-title"
          className="container-page grid scroll-mt-28 items-center gap-10 py-10 lg:grid-cols-[1.2fr_1fr] lg:py-16"
        >
          <div className="max-w-2xl">
            <SectionHeading id="advertise-video-title" title="How to advertise" />
            <ol className="mt-6 space-y-6">
              {STEPS.map(({ title, body }, index) => (
                <li className="flex gap-4" key={title}>
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-green/10 font-display text-lg font-bold text-link"
                    aria-hidden="true"
                  >
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="font-body text-lg font-semibold">{title}</h3>
                    <p className="mt-1 leading-7 text-muted-foreground">{body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
          <LiveVideoShowcase />
        </section>

        <section
          aria-labelledby="what-title"
          className="border-y border-border/60 bg-muted/40 py-10 lg:py-14"
        >
          <div className="container-page">
            <SectionHeading id="what-title" title="What would you like to advertise?" />
            <ul className="mt-6 grid gap-4 md:grid-cols-3">
              {SECTIONS.map(({ icon: Icon, tile, name, body, action, href }) => (
                <li key={name} className="surface-card flex flex-col p-5">
                  <div className="flex items-center gap-3">
                    <span className={cn("icon-tile h-11 w-11 rounded-2xl", tile)}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <h3 className="font-body text-lg font-semibold">{name}</h3>
                  </div>
                  <p className="mt-3 flex-1 leading-7 text-muted-foreground">{body}</p>
                  <Link href={href} prefetch={false} className={cn(link, "mt-2 self-start")}>
                    {action} <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section aria-labelledby="reach-title" className="container-page py-10 lg:py-14">
          <SectionHeading id="reach-title" title="How customers reach you" />
          <ul className="mt-6 grid gap-6 md:grid-cols-3 md:gap-8">
            {REACH.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-4 md:block">
                <Icon className="mt-1 h-6 w-6 shrink-0 text-link md:mt-0" aria-hidden="true" />
                <div>
                  <h3 className="font-body text-lg font-semibold md:mt-3">{title}</h3>
                  <p className="mt-1 leading-7 text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section
          id="packages"
          aria-labelledby="options"
          className="scroll-mt-28 border-t border-border/60 bg-muted/40"
        >
          <div className="container-page py-10 lg:py-14">
            <SectionHeading id="options" title="Which option fits you?" />
            <ul className="mt-6 grid gap-4 lg:grid-cols-3">
              {OPTIONS.map(({ id, icon: Icon, name, who, note, href, cta }) => (
                <li key={id} id={id} className="surface-card flex scroll-mt-32 flex-col p-5 sm:p-6">
                  <h3 className="flex items-center gap-2.5 font-display text-xl font-bold">
                    <Icon className="h-5 w-5 text-link" aria-hidden="true" />
                    {name}
                  </h3>
                  <p className="mt-2 leading-7">{who}</p>
                  <p className="mb-4 mt-1 flex-1 text-sm leading-6 text-muted-foreground">{note}</p>
                  <Button asChild variant="outline" className="h-11 self-start rounded-full px-5">
                    <Link href={href} prefetch={false}>
                      {cta}
                    </Link>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          aria-labelledby="advertise-questions"
          className="container-page max-w-4xl py-10 lg:py-14"
        >
          <SectionHeading
            id="advertise-questions"
            title="Before you post"
            lede={
              <>
                Need to speak to us about an interview or a proposal?{" "}
                <Link href="/contact?topic=organisation_proposal" className={link}>
                  Send us a message
                </Link>
              </>
            }
          />
          <div className="mt-6">
            <QuestionList items={questions()} />
          </div>
        </section>
      </main>
      <Footer showPostBand={false} />
    </>
  );
}
