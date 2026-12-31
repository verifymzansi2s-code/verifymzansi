import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Building2, Check, Handshake, Mail } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero, SectionHeading } from "@/components/safety/info-hero";
import { brandGoldButtonClassName, brandOutlineButtonClassName } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { readVatStatusWording } from "@/lib/foundation/vat-registration";
import {
  getConfiguredContactRows,
  getConfiguredLegalIdentityRows,
  getTrustPublicConfig,
} from "@/lib/trust-public-config";

export const metadata: Metadata = {
  title: "About VerifyMzansi",
  alternates: { canonical: "/about" },
  description:
    "Why we built VerifyMzansi in South Africa: a local marketplace and business directory where we review the ID of everyone who posts.",
};

const OPPORTUNITIES = [
  {
    who: "People selling something",
    what: "Show a car, a couch or a tool properly and speak to buyers yourself.",
  },
  {
    who: "Local businesses and hosts",
    what: "Let customers see your work, your shop or your rooms, even without a website or a big advertising budget.",
  },
  {
    who: "Customers",
    what: "Discover what is nearby, see it first, and know that a reviewed person is on the other side.",
  },
] as const;

const COMMITMENTS = [
  "We review the ID of everyone who posts, and we check each post before it goes live.",
  "Every live post gets a fair turn in the showroom.",
  "We take no commission, and we don’t come between you and your customer.",
  "We say plainly what our checks cover and what they don’t. We never promise sales.",
  "When someone reports a post, we look into it. We can remove posts and restrict accounts.",
] as const;

export default async function AboutPage() {
  const trustConfig = getTrustPublicConfig();
  const vatStatus = await readVatStatusWording();
  const legalRows = getConfiguredLegalIdentityRows(trustConfig);
  const contactRows = getConfiguredContactRows(trustConfig);

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main id="main-content" className="flex-1">
        <InfoHero
          title="Built so South Africans know who they're dealing with."
          description="Too many honest local businesses lose customers because people are tired of online scams. VerifyMzansi gives buyers a calmer place to browse, and gives real businesses a fair way to stand out."
          breadcrumbs={[{ label: "About" }]}
          tone="neutral"
          actions={
            <>
              <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
                <Link href="/search">Explore VerifyMzansi</Link>
              </Button>
              <Button asChild variant="outline" size="lg" className={brandOutlineButtonClassName}>
                <Link href="/advertise">Advertise with us</Link>
              </Button>
            </>
          }
        />

        <div className="container-page space-y-14 py-10 sm:space-y-20 sm:py-14">
          {/* ── The problem and the idea ────────────────────────── */}
          <section
            aria-labelledby="story-title"
            className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14"
          >
            <SectionHeading
              id="story-title"
              title="Why we started"
              lede="Our story began in KwaZulu-Natal."
            />
            <div className="max-w-prose space-y-4 leading-7 text-foreground">
              <p>
                Every day South Africans buy cars, book guesthouses, hire plumbers and order cakes
                from people they have never met. Fake pages and deposit scams have made everyone
                careful, and honest small businesses pay the price: customers scroll past because
                they can’t tell who is real.
              </p>
              <p>
                So we built one place where a real, ID-reviewed person stands behind every post, and
                where you can see the car, the room or the workmanship in photos and video before
                you call.
              </p>
            </div>
          </section>

          {/* ── Mission and vision ──────────────────────────────── */}
          <section aria-label="Our mission and vision" className="grid gap-4 md:grid-cols-2">
            <div className="rounded-3xl bg-gradient-to-br from-brand-green-800 to-brand-green-950 p-6 text-white sm:p-8">
              <h2 className="text-sm font-semibold text-brand-gold-200">Our mission</h2>
              <p className="mt-2 font-display text-2xl font-bold leading-snug">
                To help South Africans find, trust and support local sellers, businesses and hosts.
              </p>
            </div>
            <div className="rounded-3xl border border-border bg-card p-6 sm:p-8">
              <h2 className="text-sm font-semibold text-link">Our vision</h2>
              <p className="mt-2 font-display text-2xl font-bold leading-snug text-foreground">
                A South Africa where any honest business, in any town, can win customers by showing
                its work.
              </p>
            </div>
          </section>

          {/* ── What it opens up ────────────────────────────────── */}
          <section aria-labelledby="opens-title">
            <SectionHeading id="opens-title" title="What this opens up" />
            <dl className="mt-6 grid gap-6 md:grid-cols-3 md:gap-10">
              {OPPORTUNITIES.map(({ who, what }) => (
                <div key={who} className="border-t-2 border-brand-gold pt-4">
                  <dt className="font-body text-lg font-semibold text-foreground">{who}</dt>
                  <dd className="mt-1 leading-7 text-muted-foreground">{what}</dd>
                </div>
              ))}
            </dl>
          </section>

          {/* ── Commitments ─────────────────────────────────────── */}
          <section
            aria-labelledby="promise-title"
            className="hero-panel grid gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14"
          >
            <div>
              <SectionHeading id="promise-title" title="What we hold ourselves to" />
              <Link
                href="/trust-safety"
                className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline-offset-4 hover:underline"
              >
                What we check, and what we don’t
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            <ul className="space-y-4">
              {COMMITMENTS.map((text) => (
                <li key={text} className="flex gap-3 leading-7 text-foreground">
                  <Check className="mt-1 h-5 w-5 shrink-0 text-link" aria-hidden="true" />
                  {text}
                </li>
              ))}
            </ul>
          </section>

          {/* ── Company details & contact ────────────────────────── */}
          <section aria-labelledby="company-title" className="grid gap-6 lg:grid-cols-2">
            <div className="surface-card p-6">
              <div className="flex items-center gap-3">
                <span className="icon-tile area-business-tile">
                  <Building2 className="h-5 w-5" aria-hidden="true" />
                </span>
                <h2 id="company-title" className="font-display text-xl font-bold text-foreground">
                  Who runs VerifyMzansi
                </h2>
              </div>
              <dl className="mt-5 divide-y divide-border/60 text-sm">
                {legalRows.map((row) => (
                  <div
                    key={row.label}
                    className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:justify-between sm:gap-4"
                  >
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="font-medium text-foreground sm:text-right">{row.value}</dd>
                  </div>
                ))}
                {vatStatus && (
                  <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:justify-between sm:gap-4">
                    <dt className="text-muted-foreground">VAT status</dt>
                    <dd className="font-medium text-foreground sm:text-right">{vatStatus}</dd>
                  </div>
                )}
              </dl>
            </div>

            <div className="surface-card flex flex-col justify-between p-6">
              <div>
                <div className="flex items-center gap-3">
                  <span className="icon-tile area-tourism-tile">
                    <Handshake className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h2 className="font-display text-xl font-bold text-foreground">Get in touch</h2>
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  Have a question, an idea or a complaint? We’d like to hear it.
                </p>
                <dl className="mt-4 space-y-2 text-sm">
                  {contactRows.map((row) => (
                    <div key={row.label} className="flex items-center justify-between gap-4">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="break-all font-medium text-foreground">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="mt-6 flex flex-wrap gap-3 border-t border-border/60 pt-5">
                <Button asChild variant="outline">
                  <Link href="/contact">
                    <Mail className="h-4 w-4" aria-hidden="true" />
                    Contact support
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/sponsors">Business Sponsors</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/privacy">Privacy Policy</Link>
                </Button>
              </div>
            </div>
          </section>
        </div>
      </main>

      <Footer showPostBand={false} />
    </div>
  );
}
