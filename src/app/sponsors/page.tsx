import { SponsorPrices } from "@/components/billing/sponsor-prices";
import type { Metadata } from "next";
import Link from "next/link";
import { BarChart3, ArrowRight, MapPin, Users } from "lucide-react";
import { Header } from "@/components/layout/header";
import { Footer } from "@/components/layout/footer";
import { InfoHero } from "@/components/safety/info-hero";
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
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Business Sponsors",
  description:
    "Organisations that support local businesses on VerifyMzansi. Browse the businesses in each programme.",
  alternates: { canonical: "/sponsors" },
};

export default async function SponsorsPage() {
  const sponsors = await getPublicSponsors();

  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1 scroll-mt-24">
        <InfoHero
          title="Business Sponsors"
          accent="and who they support."
          description="Organisations that support local businesses on VerifyMzansi."
          breadcrumbs={[{ label: "Business Sponsors" }]}
          actions={
            <>
              <Button
                asChild
                variant="trust-gold"
                size="lg"
                className={cn("h-12 rounded-full", brandGoldButtonClassName)}
              >
                <Link href="/mzansi-business">Browse Mzansi Business</Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className={cn("h-12 rounded-full", brandOutlineButtonClassName)}
              >
                <Link href="/contact?topic=organisation_proposal">Become a Business Sponsor</Link>
              </Button>
            </>
          }
        />

        <section aria-labelledby="sponsors-what" className="container-page py-10 sm:py-12">
          <h2 id="sponsors-what" className="section-title">
            What the tags mean
          </h2>
          <p className="section-lede max-w-3xl">
            &ldquo;Supported by&rdquo; means the organisation pays for that business&rsquo;s place.
            &ldquo;Part of the &hellip; programme&rdquo; means the business is in the
            organisation&rsquo;s programme and pays for its own posts. &ldquo;Member of&rdquo; means
            a chamber or association confirmed the membership. The organisation decides who shows
            its tag; VerifyMzansi reviews every person&rsquo;s ID. A tag never moves a post up.
          </p>

          {sponsors.length === 0 ? (
            <div className="mt-8 rounded-2xl border border-dashed p-8 text-center">
              {/* No promise of sponsors joining (review of launch checklist item 71). */}
              <p className="font-display text-lg font-semibold">No Business Sponsors listed yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Chambers, programmes, and organisations can apply below to support local businesses.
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

        <section aria-labelledby="advertise-report-title">
          <div className="container-page py-12 sm:py-16">
            <h2 id="advertise-report-title" className="section-title">
              What a sponsor report looks like
            </h2>
            <figure className="mt-7 max-w-3xl rounded-2xl border border-border/70 bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 font-semibold">
                  <BarChart3 aria-hidden="true" className="h-5 w-5 text-link" />
                  Report of totals
                </p>
                <span className="rounded-full bg-muted px-2.5 py-1 text-[13px] font-bold text-foreground">
                  Example — not real results
                </span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Businesses activated", "21 of 25"],
                  ["Live profiles", "19"],
                  ["Profile views", "1,240"],
                  ["Unique contact clicks", "86"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-muted/60 p-3">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="font-display text-xl font-bold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <figcaption className="mt-4 text-xs leading-5 text-muted-foreground">
                Known limitations: views and clicks are counted on VerifyMzansi only. A click on
                &ldquo;Call&rdquo; or &ldquo;WhatsApp&rdquo; is not a confirmed enquiry or sale, and
                visitors who block tracking are not counted.
              </figcaption>
            </figure>
          </div>
        </section>
        <section
          id="programmes"
          aria-labelledby="sponsors-cta"
          className="container-page scroll-mt-28 pb-14 sm:pb-20"
        >
          <div className="flex flex-col gap-5 rounded-3xl bg-muted/70 p-6 sm:p-8 md:flex-row md:items-center md:justify-between">
            <div className="max-w-2xl">
              <h2
                id="sponsors-cta"
                className="font-display text-2xl font-bold tracking-tight text-foreground"
              >
                Run a programme or a membership body?
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground sm:text-base">
                Pay R150 per place per 30 days to give the businesses you choose a live post. Choose
                90 or 180 days, starting at 10 places. Chambers and associations can list members
                for free when members pay for their own posts. Sponsorship is separate from ID
                review and does not guarantee sales or recognition.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
              <Button asChild variant="outline" className="h-11 rounded-full px-5">
                <Link href="/contact?topic=organisation_proposal">Become a Business Sponsor</Link>
              </Button>
              <Button asChild variant="outline" className="h-11 rounded-full px-5">
                <Link href="/organisations/register">Register your institution</Link>
              </Button>
            </div>
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer py-3 font-semibold text-link">
              Compare sponsor fees for 90 and 180 days
            </summary>
            <SponsorPrices />
          </details>
        </section>
      </main>
      <Footer showPostBand={false} />
    </div>
  );
}
