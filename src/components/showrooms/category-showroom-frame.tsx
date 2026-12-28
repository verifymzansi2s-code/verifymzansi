import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { CategoryShowroomLayout, type CategoryShowroomVertical } from "./category-showroom-layout";

/**
 * An area page's welcome while the page loads: its real picture and words,
 * with quiet shapes where the links and buttons will be. A phone paints this
 * first and shows the page itself only once its scripts let it, so a grey
 * placeholder here kept the picture off the screen long after it had arrived.
 */
export function CategoryShowroomFrame({ vertical }: { vertical: CategoryShowroomVertical }) {
  return (
    <CategoryShowroomLayout
      vertical={vertical}
      chips={
        <div
          className={cn(
            "mt-4 flex gap-2 overflow-hidden pb-1 sm:mt-5",
            vertical === "tourism" ? "flex-col" : "sm:flex-wrap"
          )}
        >
          {Array.from({ length: vertical === "tourism" ? 2 : 5 }, (_, i) => (
            <Skeleton
              key={i}
              className={cn(
                "h-11 shrink-0 rounded-full bg-white/10",
                vertical === "tourism" ? "w-full max-w-md" : "w-24"
              )}
            />
          ))}
        </div>
      }
      actions={
        <div className="mt-5 flex items-center gap-4">
          <Skeleton className="h-12 w-44 rounded-full bg-brand-gold-300/40" />
        </div>
      }
      deck={<div className="category-deck" />}
    />
  );
}
