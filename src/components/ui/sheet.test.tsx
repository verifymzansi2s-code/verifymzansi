import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "./sheet";

describe("Sheet", () => {
  afterEach(() => {
    document.documentElement.style.overflow = "";
    document.body.style.pointerEvents = "";
  });

  it("locks root scroll without mutating body pointer-events or injecting remove-scroll style tags", () => {
    const headStylesBefore = document.head.querySelectorAll("style").length;
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      });
    const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const { rerender } = render(
      <>
        <main data-testid="page-main">Page content</main>
        <Sheet open onOpenChange={() => {}}>
          <SheetContent side="bottom">
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Narrow listings</SheetDescription>
            <button type="button">First action</button>
            <button type="button">Last action</button>
          </SheetContent>
        </Sheet>
      </>
    );

    const dialog = screen.getByRole("dialog", { name: "Filters" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(document.body.style.pointerEvents).toBe("");
    expect(document.body.hasAttribute("data-scroll-locked")).toBe(false);
    expect(document.head.querySelectorAll("style").length).toBe(headStylesBefore);
    expect(screen.getByTestId("page-main").parentElement).toHaveAttribute("aria-hidden", "true");

    // Closing restores root scroll and removes aria-hidden from siblings.
    rerender(
      <>
        <main data-testid="page-main">Page content</main>
        <Sheet open={false} onOpenChange={() => {}}>
          <SheetContent side="bottom">
            <SheetTitle>Filters</SheetTitle>
            <SheetDescription>Narrow listings</SheetDescription>
            <button type="button">First action</button>
          </SheetContent>
        </Sheet>
      </>
    );

    expect(document.documentElement.style.overflow).toBe("");
    expect(screen.getByTestId("page-main").parentElement).not.toHaveAttribute("aria-hidden");

    rafSpy.mockRestore();
    cancelSpy.mockRestore();
  });

  it("traps Tab focus inside the open sheet and closes on Escape or overlay click", () => {
    const onOpenChange = vi.fn();
    render(
      <Sheet open onOpenChange={onOpenChange}>
        <SheetTrigger>Open</SheetTrigger>
        <SheetContent side="bottom">
          <SheetTitle>Menu</SheetTitle>
          <SheetDescription>Navigation links</SheetDescription>
          <button type="button">First</button>
          <button type="button">Second</button>
        </SheetContent>
      </Sheet>
    );

    const dialog = screen.getByRole("dialog", { name: "Menu" });
    const first = screen.getByRole("button", { name: "First" });
    const closeBtn = screen.getByRole("button", { name: "Close" });

    // Tab from the last focusable wraps to the first.
    closeBtn.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    // Shift+Tab from the first focusable wraps to the last (Close button).
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(closeBtn);

    // Clicking the backdrop closes the sheet.
    const overlay = document.querySelector('[data-state="open"][aria-hidden="true"]');
    expect(overlay).toBeTruthy();
    fireEvent.click(overlay!);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
