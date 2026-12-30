import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Building2, Handshake, Mail, MapPin } from "lucide-react";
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
          actions={
            <>
              <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
                <Link href="/search">Explore VerifyMzansi</Link>
              </Button>
              <Button asChild variant="outline" size="lg" className={brandOutlineButtonClassName}>
                <Link href="/trust-safety">How our checks work</Link>
              </Button>
            </>
          }
        />

        <div className="container-page space-y-14 py-10 sm:space-y-20 sm:py-14">
          {/* ── Why we built it ─────────────────────────────────── */}
          <section
            aria-labelledby="story-title"
            className="hero-panel grid gap-8 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:items-center"
          >
            <div className="space-y-4">
              <SectionHeading
                id="story-title"
                title="Why we started VerifyMzansi"
                lede="Our story began in KwaZulu-Natal."
              />
              <p className="max-w-prose text-[15px] leading-7 text-foreground">
                Across South Africa, everyday people buy cars, book guesthouses, hire plumbers,
                order celebration cakes, and support local shops online. Yet fake pages and deposit
                scams have made everyone hesitate — hurting honest small businesses most of all.
              </p>
              <p className="max-w-prose text-[15px] leading-7 text-foreground">
                VerifyMzansi was started in KwaZulu-Natal with a straightforward idea: make it easy
                to see that a real, ID-reviewed person stands behind every post, let sellers show
                their work with photos and short video, and keep the platform affordable and
                transparent for everyone.
              </p>
            </div>

            <div className="surface-card space-y-4 p-5 sm:p-6">
              <div className="flex items-center gap-3">
                <span className="icon-tile area-market-tile">
                  <MapPin className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">
                    Built in South Africa
                  </p>
                  <p className="font-body text-base font-semibold text-foreground">
                    KwaZulu-Natal &amp; nationwide
                  </p>
                </div>
              </div>
              <p className="text-sm leading-6 text-muted-foreground">
                We are launching neighbourhood by neighbourhood — starting in KwaZulu-Natal while
                staying open to businesses, sellers, and events across all nine provinces.
              </p>
              <div className="border-t border-border/70 pt-3">
                <Link
                  href="/help/showroom"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-link underline underline-offset-4"
                >
                  See how our fair showroom works
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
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
                  Questions about posting your business, verification, or partnering with us as a
                  local chamber or sponsor? Reach us directly.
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
