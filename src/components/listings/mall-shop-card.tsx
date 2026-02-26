import Link from "next/link";
import Image from "next/image";
import { Store, MapPin } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { TrustBadge } from "@/components/trust/trust-badge";
import { Badge } from "@/components/ui/badge";
import { MALL_SHOP_CATEGORIES } from "@/lib/constants/categories";
import type { TrustLevel } from "@/types/enums";

interface MallShopCardProps {
    id: string;
    name: string;
    description?: string;
    coverPhoto?: string | null;
    logoUrl?: string | null;
    province: string;
    city: string;
    trustLevel?: TrustLevel;
    category?: string;
}

export function MallShopCard({
    id,
    name,
    description,
    coverPhoto,
    logoUrl,
    province,
    city,
    trustLevel = 0,
    category,
}: MallShopCardProps) {
    const categoryData = MALL_SHOP_CATEGORIES.find((c) => c.value === category);

    return (
        <Link href={`/mall-shops/${id}`} className="group block h-full">
            <Card
                className="h-full overflow-hidden transition-all duration-300 hover:shadow-xl hover:-translate-y-1 border-brand-gold/20 hover:border-brand-gold/60 flex flex-col"
                trustLevel={trustLevel}
            >
                {/* Banner Image */}
                <div className="relative h-32 sm:h-40 bg-gradient-to-br from-brand-gold-50 to-brand-gold-100 dark:from-brand-gold-950 dark:to-brand-gold-900 overflow-hidden shrink-0">
                    {coverPhoto ? (
                        <Image
                            src={coverPhoto}
                            alt={name}
                            fill
                            className="object-cover transition-transform duration-500 group-hover:scale-105"
                            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                        />
                    ) : (
                        <div className="absolute inset-0 flex items-center justify-center opacity-10">
                            <Store className="w-16 h-16" />
                        </div>
                    )}

                    {/* Trust Badge overlay */}
                    {trustLevel > 0 && (
                        <div className="absolute top-2 right-2">
                            <TrustBadge level={trustLevel} size="sm" />
                        </div>
                    )}

                    {/* Category Badge overlay */}
                    {categoryData && (
                        <div className="absolute top-2 left-2">
                            <Badge className="bg-background/90 backdrop-blur-sm text-foreground hover:bg-background/90 shadow-sm font-medium border-brand-gold/20">
                                <categoryData.icon className="w-3 h-3 mr-1 text-brand-gold" />
                                {categoryData.label}
                            </Badge>
                        </div>
                    )}
                </div>

                <CardContent className="flex-1 p-5 pt-0 relative flex flex-col">
                    {/* Floating Logo/Icon */}
                    <div className="relative -mt-8 mb-4">
                        <div className="w-16 h-16 rounded-xl border-4 border-background bg-background shadow-sm flex items-center justify-center overflow-hidden transition-transform group-hover:scale-105">
                            {logoUrl ? (
                                <Image src={logoUrl} alt={`${name} logo`} fill className="object-cover" />
                            ) : (
                                <Store className="h-7 w-7 text-brand-gold" />
                            )}
                        </div>
                    </div>

                    <div className="space-y-2 flex-1 flex flex-col">
                        {/* Title */}
                        <h3 className="font-display font-semibold text-lg text-foreground group-hover:text-brand-gold-700 dark:group-hover:text-brand-gold-400 transition-colors line-clamp-1">
                            {name}
                        </h3>

                        {/* Description */}
                        {description && (
                            <p className="text-sm text-muted-foreground line-clamp-2 flex-1">
                                {description}
                            </p>
                        )}

                        {/* Location */}
                        <div className="pt-3 mt-auto flex items-center gap-1.5 text-xs font-medium text-foreground/80">
                            <MapPin className="h-3.5 w-3.5 text-brand-gold" />
                            <span className="truncate">
                                {city}, {province}
                            </span>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </Link>
    );
}
