"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback } from "react";
import {
  LayoutDashboard,
  Package,
  MessageSquare,
  ShieldCheck,
  CreditCard,
  Store,
  Briefcase,
  Megaphone,
  Settings,
  LogOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Header } from "@/components/layout/header";
import { MobileNav } from "@/components/layout/mobile-nav";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { createClient } from "@/lib/supabase/client";

const NAV_ITEMS = [
  { href: "/dashboard", icon: LayoutDashboard, label: "Overview" },
  { href: "/dashboard/listings", icon: Package, label: "My Listings" },
  { href: "/dashboard/leads", icon: MessageSquare, label: "Leads" },
  { href: "/dashboard/storefronts", icon: Store, label: "Storefronts" },
  { href: "/dashboard/business-profiles", icon: Briefcase, label: "Business" },
  { href: "/dashboard/promotions", icon: Megaphone, label: "Promotions" },
  { href: "/verification", icon: ShieldCheck, label: "Verification" },
  { href: "/billing", icon: CreditCard, label: "Billing" },
  { href: "/dashboard/settings", icon: Settings, label: "Settings" },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/");
    router.refresh();
  }, [router]);

  return (
    <div className="flex min-h-screen flex-col">
      <Header isAuthenticated />

      <div className="flex flex-1">
        {/* Sidebar — hidden on mobile */}
        <aside className="hidden md:flex md:w-60 lg:w-64 flex-col border-r bg-background py-4 px-3">
          <nav className="space-y-1 flex-1">
            {NAV_ITEMS.map((item) => {
              const isActive =
                item.href === "/dashboard"
                  ? pathname === "/dashboard"
                  : pathname.startsWith(item.href);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-brand-green-50 text-brand-green dark:bg-brand-green-950"
                      : "text-muted-foreground hover:text-foreground hover:bg-muted"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <Separator className="my-3" />
          <Button
            variant="ghost"
            size="sm"
            className="justify-start gap-3 text-muted-foreground hover:text-destructive"
            onClick={handleSignOut}
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </Button>
        </aside>

        {/* Main content */}
        <main className="flex-1 overflow-y-auto pb-20 md:pb-0">
          <div className="container-page py-6">{children}</div>
        </main>
      </div>

      <MobileNav />
    </div>
  );
}
