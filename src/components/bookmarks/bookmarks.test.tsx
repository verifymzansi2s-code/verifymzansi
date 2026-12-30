import { render, screen, fireEvent } from "@testing-library/react";
import { beforeEach, it, expect, vi } from "vitest";
import { BookmarkButton, BookmarkList } from "./bookmarks";
const notify = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast: notify }));
const item = "/listing/3823297a-02fc-4c5e-a3e0-dc34a8830001";
const host = "/tourism-events/3823297a-02fc-4c5e-a3e0-dc34a8830002";
beforeEach(() => {
  localStorage.clear();
  notify.mockClear();
});
it("bookmarks without signing in and reopens the selected post after a remount", () => {
  const { unmount } = render(
    <>
      <BookmarkButton href={item + "?from=feed"} title="Bike" />
      <BookmarkButton href={host} title="Travel" />
      <BookmarkList />
    </>
  );
  const [bike, travel] = screen.getAllByRole("button", { name: "Bookmark this post" });
  fireEvent.click(bike!);
  expect(bike).toHaveAttribute("aria-pressed", "true");
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Saved to this browser" }));
  fireEvent.click(travel!);
  unmount();
  render(<BookmarkList />);
  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([host, item]);
  fireEvent.click(screen.getByRole("button", { name: "Remove bookmark for Bike" }));
  expect(screen.queryByText("Bike")).toBeNull();
  expect(screen.getByText("Travel")).toBeInTheDocument();
});
it("keeps every bookmark separate from likes, rejects outside links and follows storage changes", () => {
  localStorage.setItem("likes", JSON.stringify([{ title: "Liked", href: item }]));
  render(
    <>
      <BookmarkButton href={item} title="Bike" />
      <BookmarkList />
    </>
  );
  expect(screen.getByText("No bookmarks yet")).toBeInTheDocument();
  localStorage.setItem(
    "verifymzansi.bookmarks.v1",
    JSON.stringify([
      { href: "https://example.org", title: "Unsafe" },
      ...Array.from({ length: 108 }, (_, i) => ({
        href: item.slice(0, -3) + String(i).padStart(3, "0"),
        title: "Bike " + i,
      })),
    ])
  );
  fireEvent(window, new Event("storage"));
  expect(screen.getAllByRole("link")).toHaveLength(108);
  expect(screen.queryByText("Unsafe")).toBeNull();
  expect(screen.getByRole("button", { name: "Remove bookmark" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  localStorage.clear();
  fireEvent(window, new Event("storage"));
  expect(screen.getByText("No bookmarks yet")).toBeInTheDocument();
});
it("does not claim a bookmark was saved when storage fails", () => {
  const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("quota");
  });
  try {
    render(<BookmarkButton href={item} title="Bike" />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button")).toHaveAttribute("aria-pressed", "false");
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  } finally {
    fail.mockRestore();
  }
});
