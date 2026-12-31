import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.unmock("./outcome-beacon");

const sendBeacon = vi.fn((_url: string, _body: Blob) => true);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  sendBeacon.mockClear();
  vi.stubGlobal("navigator", { sendBeacon, doNotTrack: null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const sent = () =>
  Promise.all(sendBeacon.mock.calls.map(async ([, body]) => JSON.parse(await body.text())));

describe("the browser's counts", () => {
  it("go together after 30 seconds, and once", async () => {
    const { countOutcome } = await import("./outcome-beacon");
    countOutcome("video_started");
    countOutcome("video_started");
    countOutcome("upload_no_answer");
    expect(sendBeacon).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    window.dispatchEvent(new Event("pagehide"));
    expect(await sent()).toEqual([{ counts: { video_started: 2, upload_no_answer: 1 } }]);
  });

  it("go when the page is left, at most 50 of one name", async () => {
    const { countOutcome } = await import("./outcome-beacon");
    for (let i = 0; i < 60; i++) countOutcome("video_failed");
    window.dispatchEvent(new Event("pagehide"));
    expect(await sent()).toEqual([{ counts: { video_failed: 50 } }]);
  });

  it("wait for the connection to return", async () => {
    const { countOutcome } = await import("./outcome-beacon");
    vi.stubGlobal("navigator", { sendBeacon, doNotTrack: null, onLine: false });
    countOutcome("upload_no_answer");
    vi.advanceTimersByTime(60_000);
    expect(sendBeacon).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { sendBeacon, doNotTrack: null, onLine: true });
    window.dispatchEvent(new Event("online"));
    expect(await sent()).toEqual([{ counts: { upload_no_answer: 1 } }]);
  });

  it("are not made for a browser that asks not to be tracked", async () => {
    vi.stubGlobal("navigator", { sendBeacon, doNotTrack: "1" });
    const { countOutcome } = await import("./outcome-beacon");
    countOutcome("video_failed");
    vi.advanceTimersByTime(60_000);
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});
