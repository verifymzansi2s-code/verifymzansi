import { readFileSync } from "node:fs";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  Sheet,
  focusSheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "./sheet";

function FilterSheet() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button">Behind</button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger>Open filters</SheetTrigger>
        <SheetContent side="bottom" onOpenAutoFocus={focusSheet}>
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>Narrow the list</SheetDescription>
          <input aria-label="Search" />
          <button type="button">Show results</button>
        </SheetContent>
      </Sheet>
      <button type="button">After</button>
    </>
  );
}

describe("a sheet that starts on itself (focusSheet)", () => {
  it("keeps the keyboard inside from opening to closing, then goes back to the button", async () => {
    const user = userEvent.setup();
    render(<FilterSheet />);
    const trigger = screen.getByRole("button", { name: "Open filters" });
    trigger.focus();
    await user.keyboard("{Enter}");

    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    // On the sheet, not its text box: a phone keyboard stays closed.
    await waitFor(() => expect(sheet).toHaveFocus());
    for (const name of ["Search", "Show results", "Close", "Search"]) {
      await user.tab();
      expect(document.activeElement).toHaveAccessibleName(name);
    }
    await user.tab({ shift: true });
    expect(document.activeElement).toHaveAccessibleName("Close");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("keeps Shift+Tab, pressed first, inside the sheet", async () => {
    const user = userEvent.setup();
    render(<FilterSheet />);
    await user.click(screen.getByRole("button", { name: "Open filters" }));
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => expect(sheet).toHaveFocus());
    await user.tab({ shift: true });
    expect(sheet.contains(document.activeElement)).toBe(true);
  });

  it("hides the page behind from assistive technology only while it is open", async () => {
    const user = userEvent.setup();
    render(<FilterSheet />);
    await user.click(screen.getByRole("button", { name: "Open filters" }));
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Behind" })).toBeNull();
    await act(async () => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Behind" })).toBeVisible());
  });
});

describe("opening a sheet does not restyle the whole page", () => {
  const css = readFileSync("src/styles/globals.css", "utf8").replace(/\s+/g, " ");

  it("marks its backdrop, a direct child of <body>, for the pointer-events rule", async () => {
    const user = userEvent.setup();
    render(<FilterSheet />);
    await user.click(screen.getByRole("button", { name: "Open filters" }));
    await screen.findByRole("dialog");
    const backdrop = document.querySelector("body > [data-sheet-backdrop]");
    // It covers the screen, above the page (z-40 header, z-50 tab bar), and takes the taps itself.
    expect(backdrop).toHaveClass("fixed", "inset-0", "z-50");
    expect(backdrop).toHaveStyle({ pointerEvents: "auto" });
    expect(css).toContain("body:has(> [data-sheet-backdrop]) { pointer-events: auto !important; }");
  });

  it("keeps the scroll lock's width variable from being inherited", () => {
    expect(css).toMatch(/@property --removed-body-scroll-bar-size \{[^}]*inherits: false;/);
  });

  it("closes, and lets nothing behind it be pressed, when the backdrop is tapped", async () => {
    const user = userEvent.setup();
    render(<FilterSheet />);
    await user.click(screen.getByRole("button", { name: "Open filters" }));
    await screen.findByRole("dialog");
    await user.click(document.querySelector("[data-sheet-backdrop]")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
