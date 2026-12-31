import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LiquidEdgeTab } from "./liquid-edge-tab";

describe("LiquidEdgeTab", () => {
  it("defers bounds measurement on tap and activates cleanly", () => {
    const onActivate = vi.fn();
    const bounds = vi.fn(() => ({ min: -200, max: 0 }));

    render(
      <LiquidEdgeTab
        label="Open listing filters"
        onActivate={onActivate}
        storageKey="vm:test:tab-y"
        bounds={bounds}
      >
        <span>Icon</span>
      </LiquidEdgeTab>
    );

    const button = screen.getByRole("button", { name: "Open listing filters" });
    bounds.mockClear();

    fireEvent.pointerDown(button, { isPrimary: true, pointerId: 1, clientX: 390, clientY: 700 });
    fireEvent.pointerUp(button, { isPrimary: true, pointerId: 1, clientX: 390, clientY: 700 });
    fireEvent.click(button);

    expect(bounds).not.toHaveBeenCalled();
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("measures bounds lazily when dragged vertically past axis lock", () => {
    const onActivate = vi.fn();
    const bounds = vi.fn(() => ({ min: -200, max: 0 }));

    render(
      <LiquidEdgeTab
        label="Open listing filters"
        onActivate={onActivate}
        storageKey="vm:test:tab-drag-y"
        bounds={bounds}
      >
        <span>Icon</span>
      </LiquidEdgeTab>
    );

    const button = screen.getByRole("button", { name: "Open listing filters" });
    bounds.mockClear();

    fireEvent.pointerDown(button, { isPrimary: true, pointerId: 2, clientX: 390, clientY: 700 });
    expect(bounds).not.toHaveBeenCalled();

    fireEvent.pointerMove(button, { isPrimary: true, pointerId: 2, clientX: 390, clientY: 660 });
    expect(bounds).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(button, { isPrimary: true, pointerId: 2, clientX: 390, clientY: 660 });
    expect(onActivate).not.toHaveBeenCalled();
  });
});
