"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useViewerAppearance } from "@/components/providers/viewer-appearance";

interface SheetContextValue {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isModal: boolean;
}

const SheetContext = React.createContext<SheetContextValue>({
  open: false,
  onOpenChange: () => {},
  isModal: true,
});

// Ref-counted root scroll lock on <html> (never mutates <body> or injects a
// <style> tag into <head>, avoiding full-document style recalculations on
// mobile INP while keeping sticky headers intact).
let rootScrollLockCount = 0;
let previousRootOverflow = "";

function acquireRootScrollLock() {
  if (typeof document === "undefined") return () => {};
  const root = document.documentElement;
  if (rootScrollLockCount === 0) {
    previousRootOverflow = root.style.overflow;
    root.style.overflow = "hidden";
  }
  rootScrollLockCount += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    rootScrollLockCount = Math.max(0, rootScrollLockCount - 1);
    if (rootScrollLockCount === 0) {
      root.style.overflow = previousRootOverflow;
    }
  };
}

// Ref-counted background aria-hidden isolation applied post-paint so screen
// readers stay scoped to the open sheet without blocking the opening frame.
const hiddenSiblingCounts = new WeakMap<Element, number>();

function hideBackgroundSiblings(contentNode: HTMLElement): () => void {
  if (typeof document === "undefined") return () => {};
  const tagged: Element[] = [];
  for (const child of Array.from(document.body.children)) {
    if (child === contentNode || child.contains(contentNode)) continue;
    if (child.tagName === "SCRIPT" || child.tagName === "STYLE" || child.tagName === "TEMPLATE") {
      continue;
    }
    const existingCount = hiddenSiblingCounts.get(child) ?? 0;
    if (existingCount === 0 && child.getAttribute("aria-hidden") === "true") {
      continue;
    }
    hiddenSiblingCounts.set(child, existingCount + 1);
    if (existingCount === 0) {
      child.setAttribute("aria-hidden", "true");
    }
    tagged.push(child);
  }
  return () => {
    for (const child of tagged) {
      const next = (hiddenSiblingCounts.get(child) ?? 1) - 1;
      if (next <= 0) {
        hiddenSiblingCounts.delete(child);
        child.removeAttribute("aria-hidden");
      } else {
        hiddenSiblingCounts.set(child, next);
      }
    }
  };
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function trapTabKey(container: HTMLElement, event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== "Tab") return;
  const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getAttribute("aria-hidden") !== "true" && !el.hasAttribute("inert")
  );
  if (focusables.length === 0) {
    event.preventDefault();
    container.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !container.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

type SheetProps = React.ComponentPropsWithoutRef<typeof DialogPrimitive.Root>;

/**
 * Modal edge sheet built on Radix Dialog with modal={false} internally so
 * opening never injects a <style> tag into <head> (react-remove-scroll) or
 * sets document.body.style.pointerEvents = "none" (which forces a full-document
 * style recalculation across every node on mobile). Instead, the full-viewport
 * backdrop blocks outside pointers, overscroll-contain + html.style.overflow
 * locks background scroll, Tab focus stays trapped inside the sheet, and
 * post-paint aria-hidden isolates siblings for assistive technologies.
 */
function Sheet({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  modal = true,
  children,
  ...props
}: SheetProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const isControlled = openProp !== undefined;
  const open = isControlled ? openProp : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange]
  );

  const ctx = React.useMemo<SheetContextValue>(
    () => ({ open, onOpenChange: handleOpenChange, isModal: modal }),
    [open, handleOpenChange, modal]
  );

  return (
    <SheetContext.Provider value={ctx}>
      <DialogPrimitive.Root open={open} onOpenChange={handleOpenChange} modal={false} {...props}>
        {children}
      </DialogPrimitive.Root>
    </SheetContext.Provider>
  );
}

const SheetTrigger = DialogPrimitive.Trigger;
const _SheetClose = DialogPrimitive.Close;
const SheetPortal = DialogPrimitive.Portal;

const SheetOverlay = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, onClick, ...props }, ref) => {
    const { open, onOpenChange } = React.useContext(SheetContext);
    return (
      <div
        ref={ref}
        aria-hidden="true"
        data-state={open ? "open" : "closed"}
        onClick={(event) => {
          onClick?.(event);
          if (!event.defaultPrevented && open) onOpenChange(false);
        }}
        className={cn(
          "fixed inset-0 z-50 overflow-hidden overscroll-contain bg-warm-950/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
          className
        )}
        {...props}
      />
    );
  }
);
SheetOverlay.displayName = DialogPrimitive.Overlay.displayName;

interface SheetContentProps extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  side?: "top" | "right" | "bottom" | "left";
}

const sheetVariants: Record<string, string> = {
  top: "inset-x-0 top-0 border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
  bottom:
    "inset-x-0 bottom-0 border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
  left: "inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
  right:
    "inset-y-0 right-0 h-full w-[calc(100%-1rem)] border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:w-3/4 sm:max-w-xl",
};

function SheetModalEffects({
  active,
  contentRef,
}: {
  active: boolean;
  contentRef: React.RefObject<HTMLDivElement | null>;
}) {
  React.useEffect(() => {
    if (!active) return;
    const releaseScroll = acquireRootScrollLock();
    let restoreSiblings: (() => void) | null = null;
    const frame = window.requestAnimationFrame(() => {
      if (contentRef.current) {
        restoreSiblings = hideBackgroundSiblings(contentRef.current);
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      restoreSiblings?.();
      releaseScroll();
    };
  }, [active, contentRef]);
  return null;
}

const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  SheetContentProps
>(({ side = "right", className, children, onKeyDown, ...props }, ref) => {
  const appearance = useViewerAppearance();
  const { open, isModal } = React.useContext(SheetContext);
  const localRef = React.useRef<HTMLDivElement | null>(null);

  const composedRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      localRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );

  return (
    <SheetPortal>
      {isModal ? <SheetOverlay /> : null}
      <DialogPrimitive.Content
        ref={composedRef}
        aria-modal={isModal ? true : undefined}
        data-viewer-theme={appearance?.theme}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (!event.defaultPrevented && isModal && localRef.current) {
            trapTabKey(localRef.current, event);
          }
        }}
        className={cn(
          "fixed z-50 gap-4 overscroll-contain bg-background p-6 shadow-xl transition-transform ease-in-out will-change-transform data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-300 data-[state=open]:duration-500",
          sheetVariants[side],
          className
        )}
        {...props}
      >
        <SheetModalEffects active={open && isModal} contentRef={localRef} />
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-full opacity-70 ring-offset-background transition-all hover:opacity-100 hover:bg-secondary focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </SheetPortal>
  );
});
SheetContent.displayName = DialogPrimitive.Content.displayName;

const SheetHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-2 text-left", className)} {...props} />
);
SheetHeader.displayName = "SheetHeader";

const SheetFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)}
    {...props}
  />
);
SheetFooter.displayName = "SheetFooter";

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold font-display", className)}
    {...props}
  />
));
SheetTitle.displayName = DialogPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
SheetDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
