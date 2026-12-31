import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";

import { CipcDocumentGuide } from "@/components/business-verification/cipc-document-guide";
import { Footer } from "@/components/layout/footer";
import { Header } from "@/components/layout/header";
import { InfoHero, SectionHeading } from "@/components/safety/info-hero";
import { TrustPatchArt, type TrustPatchKind } from "@/components/trust/trust-patch";
import { TRUST_PATCH_COPY } from "@/components/trust/trust-patch-copy";
import { brandGoldButtonClassName } from "@/components/brand";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Business verification",
  alternates: { canonical: "/help/business-verification" },
  description:
    "How to get your business verified on VerifyMzansi: who can apply, the documents you need, how long it takes and what happens next.",
};

const ROUTES: {
  kind: TrustPatchKind;
  who: string;
  need: readonly string[];
  time: string;
}[] = [
  {
    kind: "cipc",
    who: "Companies registered with CIPC. Apply as a director, a member or an authorised representative.",
    need: [
      "Your own ID, already reviewed on your account",
      "One original CIPC PDF, sent as you downloaded it",
      "If you are not a director: a director’s ID, with permission, and a work email on the company’s website domain",
    ],
    time: "We usually check documents in one business day.",
  },
  {
    kind: "seen",
    who: "Any business, and items on Mzansi Market. You don’t need to be registered with CIPC.",
    need: [
      "Your own ID, already reviewed on your account",
      "Your verified number on WhatsApp for a video call, or your ID for a visit",
      "The business or item ready to show",
    ],
    time: "You choose a date and a one-hour slot. We confirm it or suggest another.",
  },
];

const STEPS = [
  {
    title: "Get your ID reviewed",
    body: "Phone number, South African ID and a selfie. This comes first for everyone.",
  },
  {
    title: "Choose your check",
    body: "Open Get verified and choose CIPC registered, Viewed by VerifyMzansi, or both.",
  },
  {
    title: "Send your document or book a time",
    body: "Upload the CIPC PDF, or pick a slot for the video call or visit.",
  },
  {
    title: "We check and tell you",
    body: "Follow the progress, and answer any questions from us, on your Get verified page.",
  },
] as const;

const OUTCOMES = [
  {
    title: "Approved",
    body: "The badge shows on your business or item. It lasts 12 months, then you can renew it.",
  },
  {
    title: "We need more",
    body: "We tell you what is missing. Reply, or send the document we ask for.",
  },
  {
    title: "Not approved",
    body: "We show you the reason. Fix it, then apply again when you are ready.",
  },
] as const;

const DOCUMENTS = [
  {
    name: "Free disclosure",
    how: "Sign in to CIPC BizPortal and use BizProfile to find your company. It has limited information and is for initial review.",
  },
  {
    name: "Disclosure Certificate",
    how: "CIPC eServices → disclosure for official use (R30). Shows current directors and history.",
  },
  {
    name: "Registration Certificate (CoR14.3)",
    how: "Sent to you when the company was registered. Also downloadable from BizPortal.",
  },
];

const NEEDS_INFO = [
  {
    title: "We couldn't find you as a director",
    fix: "If you are a director, check that your verified ID is the one on CIPC's records. If you are a manager or other staff member, choose the company representative option.",
  },
  {
    title: "The document looked edited",
    fix: "Download a fresh PDF from CIPC and send it as-is. Don't open and save it in another app, print it to PDF, or type on it.",
  },
  {
    title: "The status isn't In Business",
    fix: "Bring your annual returns up to date with CIPC, then send a new disclosure.",
  },
  {
    title: "We couldn't read the file",
    fix: "Send the PDF you downloaded from CIPC rather than a photo or scan.",
  },
];

export default function BusinessVerificationHelpPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <main id="main-content" className="flex-1">
        <InfoHero
          title="Business verification"
          description="Who can apply, what you need, and what happens next."
          breadcrumbs={[
            { label: "Help", href: "/help/verification" },
            { label: "Business verification" },
          ]}
          actions={
            <Button asChild variant="trust-gold" size="lg" className={brandGoldButtonClassName}>
              <Link href="/verification">Verify my business</Link>
            </Button>
          }
        />

        <div className="container-page py-10 sm:py-14">
          <div className="max-w-4xl space-y-14">
            <section aria-labelledby="routes-title">
              <SectionHeading
                id="routes-title"
                title="Who can apply, and what you need"
                lede={
                  <>
                    There are two business checks. You can do one or both.{" "}
                    <Link
                      className="font-semibold text-link underline underline-offset-4"
                      href="/trust-safety#badges"
                    >
                      What the badges mean
                    </Link>
                  </>
                }
              />
              <ul className="mt-6 grid gap-4 md:grid-cols-2">
                {ROUTES.map(({ kind, who, need, time }) => (
                  <li key={kind} className="surface-card flex flex-col p-5 sm:p-6">
                    <div className="flex items-center gap-3">
                      <TrustPatchArt kind={kind} size="md" />
                      <h3 className="font-body text-lg font-semibold">
                        {TRUST_PATCH_COPY[kind].name}
                      </h3>
                    </div>
                    <p className="mt-3 text-sm leading-6">{who}</p>
                    <h4 className="mt-4 text-sm font-semibold">What you need</h4>
                    <ul className="mt-1.5 flex-1 space-y-2">
                      {need.map((item) => (
                        <li key={item} className="flex gap-2.5 text-sm leading-6">
                          <Check className="mt-1 h-4 w-4 shrink-0 text-link" aria-hidden="true" />
                          {item}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-4 border-t border-border/60 pt-3 text-sm leading-6 text-muted-foreground">
                      {time}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-labelledby="steps-title">
              <SectionHeading id="steps-title" title="How to apply" />
              <ol className="mt-6 grid gap-5 sm:grid-cols-2">
                {STEPS.map(({ title, body }, index) => (
                  <li key={title} className="flex gap-4">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-green/10 font-display font-bold text-link"
                    >
                      {index + 1}
                    </span>
                    <div>
                      <h3 className="font-body text-base font-semibold">{title}</h3>
                      <p className="mt-0.5 text-sm leading-6 text-muted-foreground">{body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            <section aria-labelledby="after-title">
              <SectionHeading id="after-title" title="What happens after you apply" />
              <dl className="mt-6 grid gap-3 md:grid-cols-3">
                {OUTCOMES.map(({ title, body }) => (
                  <div key={title} className="surface-card p-5">
                    <dt className="font-semibold">{title}</dt>
                    <dd className="mt-1 text-sm leading-6 text-muted-foreground">{body}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                Think we got it wrong, or stuck?{" "}
                <Link
                  className="font-semibold text-link underline underline-offset-4"
                  href="/contact?topic=verification_appeal"
                >
                  Ask us to look again
                </Link>
              </p>
            </section>

            <section aria-labelledby="documents-title" id="documents">
              <SectionHeading
                id="documents-title"
                title="CIPC documents we accept"
                lede="Send one of these as the original PDF, with a fresh copy of your ID."
              />
              <ul className="mt-6 grid gap-3 sm:grid-cols-3">
                {DOCUMENTS.map((d) => (
                  <li key={d.name} className="surface-card p-5">
                    <h3 className="font-body text-base font-semibold">{d.name}</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{d.how}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-6">
                <CipcDocumentGuide />
              </div>
            </section>

            <section aria-labelledby="representative-title">
              <SectionHeading
                id="representative-title"
                title="Not a director?"
                lede="Managers and other staff can verify a company too."
              />
              <ol className="mt-6 list-decimal space-y-2 pl-5 text-sm leading-6">
                <li>Verify your own ID.</li>
                <li>
                  Choose the representative option. Send your ID and the ID of a director or member
                  on the CIPC document, with their permission.
                </li>
                <li>We send a code to your work email on the company&apos;s own website domain.</li>
                <li>
                  We phone the company on a number we find ourselves — never one you give us — to
                  confirm you work there and may represent it online.
                </li>
              </ol>
            </section>

            <section aria-labelledby="seen-title">
              <SectionHeading
                id="seen-title"
                title="Book a viewing"
                lede="Choose one date and a one-hour slot for video or a visit to your saved address. If visits are unavailable, request an alert. We’ll confirm your hour or suggest another for you to accept."
              />
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                Your booking confirmation shows the WhatsApp number we’ll call from. We call your
                verified number and compare your face with your account selfie before you show the
                business or item. You don’t need to show ID on video. If the faces don’t match, we
                stop. Another reviewer checks the report before approval. We don’t record calls.
              </p>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                A business badge can return when you repost the same business with matching details
                on the same account, until its original expiry. A Market badge is for one post only.
                Changing the item or its photos needs a new check.
              </p>
              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                For an in-person visit, have your ID ready. Photos and screenshots are taken only
                with your consent, stay private, and are deleted within 30 days of upload unless a
                hold applies. Your profile shows only the city we visited.
              </p>
            </section>

            <section aria-labelledby="needs-info-title">
              <SectionHeading
                id="needs-info-title"
                title="If we ask for more"
                lede="You'll get a message on your Verify page. Reply there or send a new document."
              />
              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {NEEDS_INFO.map((n) => (
                  <li key={n.title} className="surface-card p-5">
                    <h3 className="font-body text-base font-semibold">{n.title}</h3>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{n.fix}</p>
                  </li>
                ))}
              </ul>
            </section>

            <details className="surface-card px-5 sm:px-6">
              <summary className="flex min-h-14 cursor-pointer items-center font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                How we keep your documents private
              </summary>
              <ul className="space-y-2 pb-5 text-sm leading-6 text-muted-foreground">
                <li>
                  Documents are encrypted and seen only by our verification team; every view is
                  logged.
                </li>
                <li>
                  Business check files are encrypted and expire within 30 days of upload, including
                  undecided requests. Legal and fraud holds can delay deletion. Your verified
                  company stays on your account if you delete the profile. Choose its registration
                  number to request a link on another profile.
                </li>
                <li>
                  Your profile shows the suburb, city and province of your registered office. The
                  street address appears only if you choose to show it.
                </li>
                <li>
                  The CIPC and Viewed badges last 12 months. Send fresh documents to renew CIPC.
                  Renewing Viewed needs a new visit or video call.
                </li>
              </ul>
            </details>
          </div>
        </div>
      </main>
      <Footer showPostBand={false} />
    </div>
  );
}
