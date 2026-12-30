import Link from "next/link";
import { ArrowRight, Play, ShieldCheck } from "lucide-react";
import { GetAppCard } from "@/components/pwa/get-app-card";

const link =
  "inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline";

export function HomeAboutSection() {
  return (
    <section aria-label="How VerifyMzansi works" className="border-t border-border/60">
      <div className="container-page py-8 lg:py-12">
        <div className="grid overflow-hidden rounded-3xl border border-border bg-card lg:grid-cols-2">
          <div className="flex flex-col justify-center p-6 sm:p-10 lg:p-12">
            <p className="text-xs font-bold uppercase tracking-widest text-link">
              How VerifyMzansi works
            </p>
            <h2 className="section-title mt-3">Seen something you like?</h2>
            <p className="mt-3 max-w-lg leading-7 text-muted-foreground">
              Open the post to contact the seller, business or host directly. We review the ID of
              everyone who posts.
            </p>
            <div className="mt-4 flex flex-wrap gap-x-6 text-link">
              <Link className={link} href="/video-mode" prefetch={false}>
                <Play aria-hidden="true" size={16} />
                Keep watching
              </Link>
              <Link className={link} href="/trust-safety#badges" prefetch={false}>
                <ShieldCheck aria-hidden="true" size={17} />
                What we check
              </Link>
            </div>
          </div>
          <div className="bg-gradient-to-br from-brand-green-800 to-brand-green-950 p-6 text-white sm:p-10 lg:p-12">
            <p className="text-xs font-bold uppercase tracking-widest text-brand-gold-200">
              Advertise on VerifyMzansi
            </p>
            <h2 className="mt-3 font-display text-3xl font-bold leading-tight sm:text-4xl">
              Show local customers <span className="text-brand-gold-300">what you offer.</span>
            </h2>
            <p className="mt-3 max-w-lg leading-7 text-white/90">
              Add photos or a short video. Customers can call, WhatsApp or send an enquiry. We take
              no commission.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-1">
              <Link
                href="/post/create"
                prefetch={false}
                className="inline-flex min-h-12 items-center gap-2 rounded-full bg-brand-gold-300 px-6 text-sm font-bold text-brand-green-950 hover:bg-brand-gold-200"
              >
                Create a post <ArrowRight aria-hidden="true" size={17} />
              </Link>
              <Link href="/pricing" prefetch={false} className={link}>
                See pricing
              </Link>
              <Link href="/advertise" prefetch={false} className={link}>
                How to advertise <ArrowRight aria-hidden="true" size={16} />
              </Link>
            </div>
          </div>
        </div>
        <GetAppCard className="mt-6" />
      </div>
    </section>
  );
}
