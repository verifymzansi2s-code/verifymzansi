import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const countOutcome = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/outcome-beacon", () => ({ countOutcome }));

import { watchVideoStarts } from "./video-start-watch";

let stop: () => void;
let video: HTMLVideoElement;

function make(src = "https://media.verifymzansi.com/media/a.mp4", paused = false) {
  const element = document.createElement("video");
  element.src = src;
  Object.defineProperty(element, "paused", { get: () => paused, configurable: true });
  document.body.append(element);
  return element;
}
const fire = (type: string, on = video) => on.dispatchEvent(new Event(type));
const setError = (code: number) =>
  Object.defineProperty(video, "error", { value: { code }, configurable: true });
const counted = () => countOutcome.mock.calls.map(([name]) => name);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("MediaError", { MEDIA_ERR_ABORTED: 1 });
  countOutcome.mockClear();
  stop = watchVideoStarts();
  video = make();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("watching videos start", () => {
  it("counts a start once, however often it is paused and played", () => {
    fire("play");
    vi.advanceTimersByTime(2000);
    fire("playing");
    fire("pause");
    fire("play");
    fire("playing");
    vi.advanceTimersByTime(60_000);
    expect(counted()).toEqual(["video_started"]);
  });

  it("tells a late start from one that never came", () => {
    fire("play");
    vi.advanceTimersByTime(4000);
    fire("playing");
    const other = make();
    fire("play", other);
    vi.advanceTimersByTime(15_000);
    expect(counted()).toEqual(["video_slow", "video_not_started"]);
  });

  it("counts a file that fails, but not a load the page itself stopped", () => {
    fire("play");
    setError(1);
    fire("error");
    expect(counted()).toEqual([]);
    setError(4);
    fire("error");
    fire("error");
    expect(counted()).toEqual(["video_failed"]);
  });

  it("counts a file that fails before it was asked to play, once", () => {
    setError(4);
    fire("error");
    fire("error");
    fire("play");
    expect(counted()).toEqual(["video_failed"]);
    const local = make("blob:https://verifymzansi.com/1");
    Object.defineProperty(local, "error", { value: { code: 4 } });
    fire("error", local);
    expect(counted()).toEqual(["video_failed"]);
  });

  it("does not count a missing light copy: the video plays on in HD", () => {
    const hd = "https://media.verifymzansi.com/media/11111111-1111-4111-8111-111111111111";
    video.src = `${hd}.light.mp4`;
    fire("play");
    setError(4);
    fire("error");
    video.src = hd;
    fire("play");
    fire("playing");
    vi.advanceTimersByTime(20_000);
    expect(counted()).toEqual(["video_started"]);
  });

  it("counts one stop to load after the start, and none for moving the slider", () => {
    fire("play");
    fire("waiting");
    fire("playing");
    Object.defineProperty(video, "seeking", { value: true, configurable: true });
    fire("waiting");
    Object.defineProperty(video, "seeking", { value: false, configurable: true });
    fire("waiting");
    fire("waiting");
    expect(counted()).toEqual(["video_started", "video_stalled"]);
  });

  it("never counts one that did not start as one that stopped to load", () => {
    fire("play");
    vi.advanceTimersByTime(16_000);
    fire("waiting");
    fire("playing");
    fire("waiting");
    expect(counted()).toEqual(["video_not_started"]);
  });

  it("ignores a video scrolled past before it started, and asks afresh later", () => {
    fire("play");
    fire("pause");
    vi.advanceTimersByTime(20_000);
    expect(counted()).toEqual([]);
    fire("play");
    fire("playing");
    expect(counted()).toEqual(["video_started"]);
  });

  it("counts a new file in the same player, and never a file on the phone", () => {
    fire("play");
    fire("playing");
    video.src = "https://media.verifymzansi.com/media/b.mp4";
    fire("play");
    fire("playing");
    const local = make("blob:https://verifymzansi.com/1");
    fire("play", local);
    fire("playing", local);
    expect(counted()).toEqual(["video_started", "video_started"]);
  });

  it("stops watching", () => {
    fire("play");
    stop();
    vi.advanceTimersByTime(20_000);
    fire("playing");
    expect(counted()).toEqual([]);
  });
});
