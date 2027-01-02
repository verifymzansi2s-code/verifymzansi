import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventCountdown, EventCountdownPanel, useEventState } from "./event-countdown";

const remaining = ((7 * 24 + 4) * 3600 + 57 * 60 + 47) * 1000;

describe("EventCountdownPanel", () => {
  it("says what it counts down to and reads as one sentence", () => {
    const { container } = render(
      <EventCountdownPanel remaining={remaining} phase="upcoming" calendarUrl="https://cal.test/" />
    );
    expect(screen.getByText("Event starts in")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("7 days 4 hours 57 minutes");
    expect([...container.querySelectorAll(".font-display")].map((n) => n.textContent)).toEqual([
      "07",
      "04",
      "57",
      "47",
    ]);
    expect(screen.getByRole("link", { name: "Add to calendar" })).toHaveAttribute(
      "href",
      "https://cal.test/"
    );
  });

  it("counts to the end while the event is on, without a missing calendar link", () => {
    render(<EventCountdownPanel remaining={remaining} phase="ongoing" calendarUrl={null} />);
    expect(screen.getByText("Event ends in")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows nothing once the time has passed", () => {
    const { container } = render(
      <EventCountdownPanel remaining={0} phase="upcoming" calendarUrl={null} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe("EventCountdown", () => {
  const NOW = Date.parse("2027-03-01T10:00:00Z");
  const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
  const pass = (seconds: number) => act(() => vi.advanceTimersByTime(seconds * 1000));

  function Event({ renderedAt = NOW, ...dates }: EventProps) {
    const state = useEventState({ ...dates, renderedAt });
    return (
      <>
        <b data-testid="stage">{state ?? "none"}</b>
        <EventCountdown {...dates} renderedAt={renderedAt} calendarUrl={null} />
      </>
    );
  }
  type EventProps = { start: string | null; end: string | null; renderedAt?: number | null };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("is in the first page from the server, and the browser draws the same", () => {
    const page = <Event start={at(90_061)} end={at(99_999)} />;
    const html = renderToString(page);
    expect(html).toContain("Event starts in");
    // The visitor opens it three seconds after it was made.
    vi.setSystemTime(NOW + 3000);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = html;
    render(page, { container, hydrate: true });
    expect(errors).not.toHaveBeenCalled();
    expect(container.querySelector("[data-event-countdown]")).toHaveTextContent("58sec");
    errors.mockRestore();
  });

  it("moves from the start to the end, then stops its timers and keeps its place", () => {
    const { container } = render(<Event start={at(2)} end={at(5)} />);
    expect(screen.getByText("Event starts in")).toBeInTheDocument();
    pass(2);
    expect(screen.getByText("Event ends in")).toBeInTheDocument();
    expect(screen.getByTestId("stage")).toHaveTextContent("ongoing");
    pass(4);
    expect(screen.getByTestId("stage")).toHaveTextContent("ended");
    expect(container.querySelector("[data-event-countdown]")).toHaveTextContent("Event ended");
    expect(screen.queryByRole("timer")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("says the event is on when it has no end", () => {
    render(<Event start={at(1)} end={null} />);
    pass(2);
    expect(screen.getByText("Happening now")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["already ended", { start: at(-9), end: at(-5) }, "ended"],
    ["has no dates", { start: null, end: null }, "ongoing"],
    ["has dates that cannot be read", { start: "soon", end: "later" }, "ongoing"],
  ])("shows no panel and runs no timer when the event %s", (_name, dates, stage) => {
    const { container } = render(<Event {...dates} />);
    expect(container.querySelector("[data-event-countdown]")).toBeNull();
    expect(screen.getByTestId("stage")).toHaveTextContent(stage);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("catches up after the tab was asleep", () => {
    render(<Event start={at(60)} end={at(7200)} />);
    vi.setSystemTime(NOW + 3_600_000);
    pass(1);
    expect(screen.getByRole("timer")).toHaveTextContent("0 days 0 hours 59 minutes");
    expect(screen.getByTestId("stage")).toHaveTextContent("ongoing");
  });
});
