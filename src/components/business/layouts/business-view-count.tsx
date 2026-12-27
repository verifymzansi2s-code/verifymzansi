"use client";

import { useCallback, useState } from "react";
import { Eye } from "lucide-react";
import { useTrackContentView } from "@/hooks/use-track-content-view";

export function BusinessViewCount({
  businessId,
  initialCount,
  trackView,
}: {
  businessId: string;
  initialCount: number;
  trackView: boolean;
}) {
  const [viewCount, setViewCount] = useState(initialCount);
  const handleViewRecorded = useCallback(() => {
    setViewCount((currentCount) => currentCount + 1);
  }, []);
  useTrackContentView(businessId, "business", trackView, handleViewRecorded);
  const label = `${viewCount} ${viewCount === 1 ? "view" : "views"}`;
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      <Eye className="h-4 w-4 text-brand-blue" />
      <span>{label}</span>
    </div>
  );
}
