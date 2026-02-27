import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  Package,
  Eye,
  MessageSquare,
  TrendingUp,
  ArrowRight,
  ShieldCheck,
  Plus,
  Megaphone,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/layout/page-header";
import { TrustBadge } from "@/components/trust/trust-badge";
import { VerificationProgress } from "@/components/trust/verification-progress";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import type { VerificationStepType, VerificationStatus } from "@/types/enums";

export const metadata = {
  title: "Dashboard | VerifyMzansi",
};

export default async function DashboardPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  // Fetch seller profile
  const { data: profile } = await supabase
    .from("seller_profiles")
    .select("*")
    .eq("user_id", user.id)
    .single();

  // Fetch verification steps
  const { data: verificationSteps } = await supabase
    .from("verification_steps")
    .select("step_type, status")
    .eq("user_id", user.id);

  // Fetch listing stats
  const { count: activeListings } = await supabase
    .from("listings")
    .select("*", { count: "exact", head: true })
    .eq("seller_id", user.id)
    .eq("status", "live");

  // Fetch total views from listing_views table.
  // First get listing IDs, then query views — avoids nested await in .in() arg.
  const { data: sellerListings } = await supabase
    .from("listings")
    .select("id")
    .eq("seller_id", user.id);
  const listingIds = sellerListings?.map((l) => l.id) ?? [];

  const { count: totalViews } =
    listingIds.length > 0
      ? await supabase
          .from("listing_views")
          .select("*", { count: "exact", head: true })
          .in("target_id", listingIds)
      : { count: 0 };

  // Fetch lead count
  const { count: leadCount } = await supabase
    .from("contact_events")
    .select("*", { count: "exact", head: true })
    .eq("seller_id", user.id);

  // Fetch active promotions count (boosted, featured, or urgent listings)
  const now = new Date().toISOString();
  const { count: activePromos } = await supabase
    .from("listings")
    .select("*", { count: "exact", head: true })
    .eq("seller_id", user.id)
    .eq("status", "live")
    .or(`boost_until.gt.${now},featured_until.gt.${now},urgent_until.gt.${now}`);

  const trustLevel = computeTrustLevel(profile?.seller_verification_status ?? "incomplete");

  const verificationProgressSteps =
    verificationSteps?.map((s: { step_type: string; status: string }) => ({
      type: s.step_type as VerificationStepType,
      status: s.status as VerificationStatus,
    })) || [];

  const displayName = profile?.display_name || user.user_metadata?.display_name || "Seller";

  return (
    <div className="space-y-8">
      <PageHeader title={`Welcome back, ${displayName}`}>
        <Button asChild variant="trust-verified" size="sm" className="gap-2">
          <Link href="/post/create">
            <Plus className="h-4 w-4" />
            Post Ad
          </Link>
        </Button>
      </PageHeader>

      {/* Trust & Verification */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base font-display flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-brand-green" />
              Trust Status
            </CardTitle>
            <TrustBadge level={trustLevel} />
          </div>
        </CardHeader>
        <CardContent>
          <VerificationProgress steps={verificationProgressSteps} />
          {trustLevel < 4 && (
            <Button asChild variant="outline" size="sm" className="mt-3 inline-flex gap-1">
              <Link href="/verification">
                Increase Trust Level
                <ArrowRight className="h-3 w-3" />
              </Link>
            </Button>
          )}
        </CardContent>
      </Card>

      {/* Stats Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-brand-green-50 dark:bg-brand-green-950 text-brand-green">
                <Package className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-bold font-display">{activeListings || 0}</p>
                <p className="text-xs text-muted-foreground">Active Listings</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-brand-blue-50 dark:bg-brand-blue-950 text-brand-blue">
                <Eye className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-bold font-display">{totalViews || 0}</p>
                <p className="text-xs text-muted-foreground">Total Views</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-brand-gold-50 dark:bg-brand-gold-950 text-brand-gold-700">
                <MessageSquare className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-bold font-display">{leadCount || 0}</p>
                <p className="text-xs text-muted-foreground">Leads</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-brand-red-50 dark:bg-brand-red-950 text-brand-red">
                <TrendingUp className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-bold font-display capitalize">
                  {profile?.seller_verification_status === "verified" ? "Verified" : "Free"}
                </p>
                <p className="text-xs text-muted-foreground">Plan</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-3">
              <div className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-red-50 dark:bg-red-950 text-red-500">
                <Megaphone className="h-5 w-5" />
              </div>
              <div>
                <p className="text-2xl font-bold font-display">{activePromos || 0}</p>
                <p className="text-xs text-muted-foreground">Active Promos</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link href="/dashboard/listings">
          <Card className="hover:bg-muted/50 transition-colors cursor-pointer">
            <CardContent className="flex items-center gap-3 py-4">
              <Package className="h-5 w-5 text-muted-foreground" />
              <span className="text-sm font-medium">Manage Listings</span>
              <ArrowRight className="h-4 w-4 ml-auto text-muted-foreground" />
            </CardContent>
          </Card>
        </Link>
        <Link href="/dashboard/promotions">
          <Card className="hover:bg-muted/50 transition-colors cursor-pointer">
            <CardContent className="flex items-center gap-3 py-4">
              <Megaphone className="h-5 w-5 text-muted-foreground" />
              <span className="text-sm font-medium">Manage Promotions</span>
              <ArrowRight className="h-4 w-4 ml-auto text-muted-foreground" />
            </CardContent>
          </Card>
        </Link>
        <Link href="/dashboard/leads">
          <Card className="hover:bg-muted/50 transition-colors cursor-pointer">
            <CardContent className="flex items-center gap-3 py-4">
              <MessageSquare className="h-5 w-5 text-muted-foreground" />
              <span className="text-sm font-medium">View Leads</span>
              <ArrowRight className="h-4 w-4 ml-auto text-muted-foreground" />
            </CardContent>
          </Card>
        </Link>
        <Link href="/billing">
          <Card className="hover:bg-muted/50 transition-colors cursor-pointer">
            <CardContent className="flex items-center gap-3 py-4">
              <TrendingUp className="h-5 w-5 text-muted-foreground" />
              <span className="text-sm font-medium">Upgrade Plan</span>
              <ArrowRight className="h-4 w-4 ml-auto text-muted-foreground" />
            </CardContent>
          </Card>
        </Link>
      </div>
    </div>
  );
}
