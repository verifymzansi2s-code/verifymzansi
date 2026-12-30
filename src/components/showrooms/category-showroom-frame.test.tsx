import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MarketplaceLoading from "@/app/(marketplace)/loading";
import { CATEGORY_SHOWROOMS } from "./category-showroom-content";
import { CategoryShowroomFrame } from "./category-showroom-frame";

const path = vi.hoisted(() => ({ current: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.current }));

describe("the welcome in a loading frame", () => {
  beforeEach(() => {
    path.current = "/";
  });

  it.each([
    ["/mzansi-market", "market"],
    ["/mzansi-business", "business"],
    ["/tourism-events", "tourism"],
    ["/promotions", "tourism"],
  ] as const)("%s shows its real picture and words at once", (address, vertical) => {
    path.current = address;
    const { container } = render(<MarketplaceLoading />);
    const { background, headline } = CATEGORY_SHOWROOMS[vertical];
    expect(screen.getByText(headline)).toBeInTheDocument();
    const art = container.querySelectorAll("img");
    expect(art).toHaveLength(1);
    expect(art[0]).toHaveAttribute("src", background.mobileSrc ?? background.src);
    expect(art[0]).toHaveAttribute("fetchpriority", "high");
  });

  it.each(["/promotions/events", "/mzansi-market/abc"])("%s keeps the plain shapes", (address) => {
    path.current = address;
    const { container } = render(<MarketplaceLoading />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".category-showroom-art")).toBeNull();
  });

  it("repeats none of the page's ids, headings, links or viewer data", () => {
    const { container } = render(<CategoryShowroomFrame vertical="business" />);
    expect(
      container.querySelector("[id], h1, h2, a, button, [data-feed-source], [data-testid]")
    ).toBeNull();
  });
});
