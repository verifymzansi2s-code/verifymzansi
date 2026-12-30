"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { CategoryShowroomVertical } from "./category-showroom-layout";

/** The pages that open with an area's welcome, and which one. */
const WELCOMES: Record<string, CategoryShowroomVertical> = {
  "/mzansi-market": "market",
  "/mzansi-business": "business",
  "/promotions": "tourism",
  "/tourism-events": "tourism",
};

/** Picks the welcome of the page being opened; other pages get `other`. */
export function LoadingShowroom({
  other,
  ...frames
}: Record<CategoryShowroomVertical, ReactNode> & { other: ReactNode }) {
  const vertical = WELCOMES[usePathname() ?? ""];
  return vertical ? frames[vertical] : other;
}
