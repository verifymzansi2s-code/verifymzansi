import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HomeAboutSection } from "./home-about-section";

describe("HomeAboutSection", () => {
  it("helps viewers continue browsing and advertisers post directly", () => {
    render(<HomeAboutSection />);
    for (const [name, href] of Object.entries({
      "Keep watching": "/video-mode",
      "What we check": "/trust-safety#badges",
      "Create a post": "/post/create",
      "See pricing": "/pricing",
      "How to advertise": "/advertise",
    })) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    expect(screen.queryByRole("navigation", { name: "Learn more" })).toBeNull();
    expect(screen.queryByText(/Post for free/)).toBeNull();
  });
});
