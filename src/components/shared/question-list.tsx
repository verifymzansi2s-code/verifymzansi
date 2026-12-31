import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Questions that open one at a time, so a page stays short until someone needs the answer. */
export function QuestionList({
  items,
}: {
  items: ReadonlyArray<{ q: string; a: ReactNode; id?: string }>;
}) {
  return (
    <div className="surface-card divide-y divide-border/60 px-4 sm:px-6">
      {items.map(({ q, a, id }) => (
        <details key={q} id={id} className="group scroll-mt-28">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-xl py-3 font-semibold text-foreground hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {q}
            <ChevronDown
              aria-hidden="true"
              className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
            />
          </summary>
          <div className="max-w-prose space-y-2 pb-5 text-sm leading-6 text-muted-foreground">
            {a}
          </div>
        </details>
      ))}
    </div>
  );
}
