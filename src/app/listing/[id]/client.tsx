"use client";

import { useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, Play, Copy, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ListingDetailClientProps {
    photos: string[];
    videos: string[];
    title: string;
    listingId: string;
}

function isVideoUrl(url: string): boolean {
    return /\.(mp4|webm|ogg)(\?.*)?$/i.test(url);
}

export function ListingDetailClient({ photos, videos, title, listingId }: ListingDetailClientProps) {
    const allMedia = [...photos, ...videos].filter(Boolean);
    const [activeIndex, setActiveIndex] = useState(0);
    const [copied, setCopied] = useState(false);

    const activeUrl = allMedia[activeIndex] || "";
    const isVideo = isVideoUrl(activeUrl);

    function goTo(index: number) {
        if (index >= 0 && index < allMedia.length) {
            setActiveIndex(index);
        }
    }

    async function copyShareLink() {
        try {
            const url = `${window.location.origin}/listing/${listingId}`;
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            /* ignore */
        }
    }

    if (allMedia.length === 0) {
        return (
            <div className="aspect-video rounded-xl bg-muted flex items-center justify-center">
                <p className="text-muted-foreground">No images</p>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            {/* ── Main Image / Video ──────────────────────────── */}
            <div className="relative group rounded-xl overflow-hidden bg-warm-100 dark:bg-warm-800">
                <div className="aspect-video relative">
                    {isVideo ? (
                        <video
                            key={activeUrl}
                            src={activeUrl}
                            controls
                            className="w-full h-full object-contain bg-black rounded-xl"
                            playsInline
                        />
                    ) : (
                        <Image
                            src={activeUrl}
                            alt={`${title} - image ${activeIndex + 1}`}
                            fill
                            className="object-cover transition-transform duration-500"
                            sizes="(max-width: 1024px) 100vw, 66vw"
                            priority={activeIndex === 0}
                        />
                    )}

                    {/* Navigation arrows */}
                    {allMedia.length > 1 && (
                        <>
                            <button
                                type="button"
                                onClick={() => goTo(activeIndex - 1)}
                                disabled={activeIndex === 0}
                                className="absolute left-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-0 hover:bg-black/60"
                                aria-label="Previous image"
                            >
                                <ChevronLeft className="h-5 w-5" />
                            </button>
                            <button
                                type="button"
                                onClick={() => goTo(activeIndex + 1)}
                                disabled={activeIndex === allMedia.length - 1}
                                className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 text-white backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-0 hover:bg-black/60"
                                aria-label="Next image"
                            >
                                <ChevronRight className="h-5 w-5" />
                            </button>
                        </>
                    )}

                    {/* Image counter */}
                    {allMedia.length > 1 && (
                        <div className="absolute bottom-3 right-3 bg-black/50 text-white text-xs font-medium px-2.5 py-1 rounded-full backdrop-blur-sm">
                            {activeIndex + 1} / {allMedia.length}
                        </div>
                    )}
                </div>
            </div>

            {/* ── Thumbnail Strip ─────────────────────────────── */}
            {allMedia.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
                    {allMedia.map((url, i) => {
                        const isVid = isVideoUrl(url);
                        return (
                            <button
                                key={i}
                                type="button"
                                onClick={() => setActiveIndex(i)}
                                className={cn(
                                    "relative flex-shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden border-2 transition-all duration-200",
                                    i === activeIndex
                                        ? "border-brand-green ring-2 ring-brand-green/20 shadow-md"
                                        : "border-transparent hover:border-brand-green/40 opacity-60 hover:opacity-100"
                                )}
                            >
                                {isVid ? (
                                    <div className="w-full h-full bg-warm-200 dark:bg-warm-700 flex items-center justify-center">
                                        <Play className="h-5 w-5 text-muted-foreground" />
                                    </div>
                                ) : (
                                    <Image
                                        src={url}
                                        alt={`Thumbnail ${i + 1}`}
                                        fill
                                        className="object-cover"
                                        sizes="80px"
                                    />
                                )}
                            </button>
                        );
                    })}
                </div>
            )}

            {/* ── Share Button ─────────────────────────────────── */}
            <div className="flex items-center gap-2">
                <Button
                    variant="outline"
                    size="sm"
                    className="gap-1.5 text-xs"
                    onClick={copyShareLink}
                >
                    {copied ? (
                        <>
                            <Check className="h-3.5 w-3.5 text-brand-green" />
                            Link Copied!
                        </>
                    ) : (
                        <>
                            <Copy className="h-3.5 w-3.5" />
                            Copy Link
                        </>
                    )}
                </Button>
            </div>
        </div>
    );
}
