import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BarChart3, Check, MapPin, Users } from "lucide-react";
import { SponsorPrices } from "@/components/billing/sponsor-prices";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero, SectionHeading } from "@/components/safety/info-hero";
import { QuestionList } from "@/components/shared/question-list";
import { brandGoldButtonClassName, brandOutlineButtonClassName } from "@/components/brand";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AnalyticsImpressions } from "@/components/analytics/analytics-impressions";
import { SponsorLink } from "@/components/organisations/sponsor-link";
import { SponsorLogo } from "@/components/organisations/sponsor-logo";
import {
  getPublicSponsors,
  organisationTypeLabel,
  sponsorArea,
} from "@/lib/organisations/sponsors";
import {
  SPONSOR_PLACE_PRICE_CENTS_PER_30_DAYS,
  SPONSOR_PROGRAMME_ADMINS,
  SPONSOR_PROGRAMME_PRICES,
  formatPlanPrice,
} from "@/lib/constants/pricing";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Business Sponsors",
  description:
    "Sponsor posts for the local businesses you support on VerifyMzansi: who can apply, what everyone receives, programme prices and reports.",
  alternates: { canonical: "/sponsors" },
};

const WHO = [
  "Chambers of commerce and business associations",
  "Municipalities and local economic development units",
  "Enterprise and supplier development programmes",
  "Companies and funders backing local businesses",
] as const;

const RECEIVES = [
  {
    who: "Each business you support",
    items: [
      "A live post with up to 10 photos and 1 video, paid for by you",
      "Calls, WhatsApp messages and enquiries straight from customers, with no commission",
      "A “Supported by” tag with your organisation’s name, where you approve it",
    ],
  },
  {
    who: "Your organisation",
    items: [
      `A programme console for ${SPONSOR_PROGRAMME_ADMINS} named administrators`,
      "The choice of which businesses take part and who shows your tag",
      "A report of totals to share with your board or funder",
    ],
  },
] as const;

const QUESTIONS = [
  {
    q: "Does “Supported by” mean a business is verified?",
    a: (
      <p>
        No. It means your organisation pays for that business’s place. “Part of the … programme”
        means the business is in your programme and pays for its own posts. “Member of” means a
        chamber or association confirmed the membership. We review every person’s ID separately, and
        a tag never moves a post up.
      </p>
    ),
  },
  {
    q: "Can we claim B-BBEE or ESD points?",
    a: (
      <p>
        Your own B-BBEE verification agency decides that. We give you a report of totals, but we
        can’t promise recognition or points.
      </p>
    ),
  },
  {
    q: "Do you guarantee results for the businesses?",
    a: (
      <p>
        No. We can’t promise views, enquiries, sales or business success. The report shows you what
        happened on VerifyMzansi.
      </p>
    ),
  },
  {
    q: "Does the programme renew by itself?",
    a: <p>No. It ends on the date in your agreement unless you choose to continue.</p>,
  },
];

export default async function SponsorsPage() {
  const sponsors = await getPublicSponsors();

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1 scroll-mt-24">
        <InfoHero
          title="Help local businesses"
          accent="get seen."
          description="Pay for posts on VerifyMzansi for the businesses you support, and see the views and enquiries they receive."
          breadcrumbs={[{ label: "Business Sponsors" }]}
          tone="neutral"
          actions={
            <>
              <Button
                asChild
                variant="trust-gold"
                size="lg"
                className={cn("h-12 rounded-full", brandGoldButtonClassName)}
              >
                <Link href="/contact?topic=organisation_proposal">Become a Business Sponsor</Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className={cn("h-12 rounded-full", brandOutlineButtonClassName)}
              >
                <a href="#programmes">See programme prices</a>
              </Button>
            </>
          }
        />

        <section aria-labelledby="sponsors-who" className="container-page py-10 sm:py-14">
          <SectionHeading
            id="sponsors-who"
            title="Who can be a sponsor"
            lede="Any organisation that backs local businesses."
          />
          <ul className="mt-6 grid gap-x-10 gap-y-3 sm:grid-cols-2">
            {WHO.map((text) => (
              <li key={text} className="flex gap-3 leading-7">
                <Check aria-hidden="true" className="mt-1 h-5 w-5 shrink-0 text-link" />
                {text}
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="sponsors-gets" className="border-y border-border/60 bg-muted/40">
          <div className="container-page py-10 sm:py-14">
            <h2 id="sponsors-gets" className="section-title">
              What everyone receives
            </h2>
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              {RECEIVES.map(({ who, items }) => (
                <div key={who} className="surface-card p-5 sm:p-7">
                  <h3 className="font-body text-lg font-semibold">{who}</h3>
                  <ul className="mt-3 space-y-2.5">
                    {items.map((text) => (
                      <li key={text} className="flex gap-3 text-sm leading-6">
                        <Check aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-link" />
                        {text}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="programmes"
          aria-labelledby="sponsors-cta"
          className="container-page grid scroll-mt-28 gap-8 py-10 sm:py-14 lg:grid-cols-2 lg:gap-14"
        >
          <div>
            <SectionHeading
              id="sponsors-cta"
              title="Programme prices"
              lede={`${formatPlanPrice(SPONSOR_PLACE_PRICE_CENTS_PER_30_DAYS)} per place for 30 days. One place keeps one post live for one business. Choose 90 or 180 days, from ${SPONSOR_PROGRAMME_PRICES[0]!.capacity} places.`}
            />
            <h3 className="mt-6 font-body text-base font-semibold">How to start</h3>
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6">
              <li>Tell us who you support, how many businesses and for how long.</li>
              <li>We send a proposal, and you sign a written agreement.</li>
              <li>
                You choose the businesses. We review each person’s ID before their first post.
              </li>
            </ol>
            <p className="mt-5 text-sm leading-6 text-muted-foreground">
              Not included: site visits, on-site verification, professional filming, travel, or any
              promise of views, enquiries, sales or B-BBEE recognition.
            </p>
            <div className="mt-6 rounded-2xl bg-muted/60 p-5">
              <h3 className="font-body text-base font-semibold">Chamber or association?</h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                List your members for free. Each member pays for its own posts.
              </p>
              <Link
                href="/organisations/register"
                className="mt-1 inline-flex min-h-11 items-center font-semibold text-link underline-offset-4 hover:underline"
              >
                Register your institution
              </Link>
            </div>
          </div>
          <SponsorPrices />
        </section>

        <section
          aria-labelledby="advertise-report-title"
          className="border-y border-border/60 bg-muted/40"
        >
          <div className="container-page grid gap-6 py-10 sm:py-14 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-14">
            <SectionHeading
              id="advertise-report-title"
              title="See what your support does"
              lede="Your console adds up the views and enquiries of the live posts that show your tag. You see totals, never a customer’s details."
            />
            <figure className="rounded-2xl border border-border/70 bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold">
                  <BarChart3 aria-hidden="true" className="h-5 w-5 text-link" />
                  Report of totals
                </p>
                <span className="rounded-full bg-muted px-2.5 py-1 text-[13px] font-bold text-foreground">
                  Example — not real results
                </span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {[
                  ["Linked businesses", "25"],
                  ["Places used", "21 of 25"],
                  ["Live posts with your tag", "19"],
                  ["Views", "1,240"],
                  ["Enquiries", "37"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-muted/60 p-3">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-display text-xl font-bold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <figcaption className="mt-4 text-xs leading-5 text-muted-foreground">
                Known limitations: we count only what happens on VerifyMzansi, for posts that are
                live now. An enquiry is a message sent through the site, not a confirmed sale. Calls
                and WhatsApp messages are not included.
              </figcaption>
            </figure>
          </div>
        </section>
        <section aria-labelledby="sponsors-what" className="container-page py-10 sm:py-14">
          <h2 id="sponsors-what" className="section-title">
            Our Business Sponsors
          </h2>

          {sponsors.length === 0 ? (
            <div className="mt-8 rounded-2xl border border-dashed p-8 text-center">
              {/* No promise of sponsors joining (review of launch checklist item 71). */}
              <p className="font-display text-lg font-semibold">No Business Sponsors listed yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Chambers, programmes and companies can apply to support local businesses.
              </p>
            </div>
          ) : (
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {sponsors.map((sponsor) => {
                const area = sponsorArea(sponsor);
                return (
                  <li key={sponsor.id}>
                    <SponsorLink
                      href={`/organisation/${sponsor.slug}`}
                      organisationId={sponsor.id}
                      surface="sponsors_index"
                      className="flex h-full flex-col rounded-2xl border border-border/70 bg-card p-5 elev-xs transition-shadow hover:elev-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex items-center gap-3">
                        <SponsorLogo src={sponsor.logo_url} name={sponsor.name} size={52} />
                        <span className="min-w-0">
                          <span className="block font-display text-lg font-bold leading-tight text-foreground">
                            {sponsor.name}
                          </span>
                          <span className="block text-sm text-muted-foreground">
                            {organisationTypeLabel(sponsor.organisation_type)}
                          </span>
                        </span>
                      </span>
                      <span className="mt-4 flex flex-1 flex-wrap content-start items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
                        {area ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin aria-hidden="true" className="h-4 w-4" />
                            {area}
                          </span>
                        ) : null}
                        <span className="inline-flex items-center gap-1">
                          <Users aria-hidden="true" className="h-4 w-4" />
                          {sponsor.live_businesses > 0
                            ? `${sponsor.live_businesses} supported ${sponsor.live_businesses === 1 ? "business" : "businesses"}`
                            : "Adding businesses"}
                        </span>
                        {sponsor.programme_status === "founding_trial" ? (
                          <Badge variant="secondary">Launch group</Badge>
                        ) : null}
                      </span>
                      <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-link">
                        View businesses
                        <ArrowRight aria-hidden="true" className="h-4 w-4" />
                      </span>
                    </SponsorLink>
                  </li>
                );
              })}
            </ul>
          )}
          <AnalyticsImpressions
            items={sponsors.map((sponsor) => ({ table: "organisations", id: sponsor.id }))}
            surface="sponsors_index"
          />
        </section>

        <section
          aria-labelledby="sponsors-questions"
          className="container-page max-w-4xl py-10 sm:py-14"
        >
          <SectionHeading id="sponsors-questions" title="Questions from organisations" />
          <div className="mt-6">
            <QuestionList items={QUESTIONS} />
          </div>
        </section>
      </main>
      <Footer showPostBand={false} />
    </div>
  );
}
