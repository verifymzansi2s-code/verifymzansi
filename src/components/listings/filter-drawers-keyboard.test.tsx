import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BusinessFilterDrawer } from "./business-filter-drawer";
import { ListingFilterDrawer } from "./listing-filter-drawer";
import { PromotionFilterDrawer } from "./promotion-filter-drawer";

// The real drawers, sheet and edge tab: nothing customers use is replaced here.
const drawers = [
  ["Market", "Open listing filters", <ListingFilterDrawer key="market" />],
  ["Business", "Open business filters", <BusinessFilterDrawer key="business" />],
  [
    "Promotions and tourism",
    "Open tourism and events filters",
    <PromotionFilterDrawer
      key="promotions"
      filters={{}}
      activeTab="all"
      cities={[]}
      businessMap={new Map()}
      onSectionChange={vi.fn()}
      onTypeChange={vi.fn()}
      onCategoryChange={vi.fn()}
      onSubcategoryChange={vi.fn()}
      onEventTypeChange={vi.fn()}
      onProvinceChange={vi.fn()}
      onCityChange={vi.fn()}
      onEventStateChange={vi.fn()}
      onClearQuery={vi.fn()}
      onClearAll={vi.fn()}
      onDetailChange={vi.fn()}
    />,
  ],
] as const;

describe.each(drawers)("%s filters with a keyboard", (_name, label, drawer) => {
  const setup = async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Before</button>
        {drawer}
        <button type="button">After</button>
      </>
    );
    return { user, tab: await screen.findByRole("button", { name: label }) };
  };
  const closed = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  it("Escape goes back to the filter tab, and Tab carries on from there", async () => {
    const { user, tab } = await setup();
    tab.focus();
    await user.keyboard("{Enter}");
    const sheet = await screen.findByRole("dialog");
    await waitFor(() => expect(sheet).toHaveFocus());
    await user.tab();
    expect(sheet.contains(document.activeElement)).toBe(true);
    await user.keyboard("{Escape}");
    await closed();
    await waitFor(() => expect(tab).toHaveFocus());
    await user.tab();
    expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  });

  it("goes back to the tab after Close, and again when opened a second time", async () => {
    const { user, tab } = await setup();
    for (let time = 0; time < 2; time++) {
      tab.focus();
      await user.keyboard("{Enter}");
      await screen.findByRole("dialog");
      await user.click(screen.getByRole("button", { name: "Close" }));
      await closed();
      await waitFor(() => expect(tab).toHaveFocus());
    }
  });

  it("goes back to the tab in a browser that does not focus a tapped button (Safari)", async () => {
    const { tab } = await setup();
    // fireEvent, unlike a real press, leaves the focus where it was.
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    fireEvent.click(tab);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await closed();
    await waitFor(() => expect(tab).toHaveFocus());
  });
});
