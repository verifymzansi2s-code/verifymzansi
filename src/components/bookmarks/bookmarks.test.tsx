import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import type { ReactElement } from "react";
import { BookmarkButton } from "./bookmarks";
import { BookmarkList } from "./bookmark-list";

const notify = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast: notify }));

const KEY = "verifymzansi.bookmarks.v1";
const item = "/listing/3823297a-02fc-4c5e-a3e0-dc34a8830001";
const shop = "/mzansi-business/3823297a-02fc-4c5e-a3e0-dc34a8830003";
const host = "/tourism-events/3823297a-02fc-4c5e-a3e0-dc34a8830002";
const fetchMock = vi.fn();
const store = (posts: unknown) => localStorage.setItem(KEY, JSON.stringify(posts));
const hrefs = () =>
  JSON.parse(localStorage.getItem(KEY) ?? "[]").map((p: { href: string }) => p.href);
/** Presses the Undo of the last message. */
const undo = () => {
  const action = notify.mock.lastCall![0].action as ReactElement<{ onClick: () => void }>;
  action.props.onClick();
};

beforeEach(() => {
  localStorage.clear();
  notify.mockClear();
  fetchMock.mockReset().mockResolvedValue({ ok: false });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it("saves without signing in and is still there after the page is opened again", async () => {
  const { unmount } = render(
    <>
      <BookmarkButton href={item + "?from=feed"} title="Bike" />
      <BookmarkButton href={host} title="Travel" />
    </>
  );
  const [bike, travel] = screen.getAllByRole("button", { name: "Bookmark this post" });
  fireEvent.click(bike!);
  expect(bike).toHaveAttribute("aria-pressed", "true");
  expect(bike).toHaveTextContent("Bookmark");
  expect(notify).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Bookmark saved in this browser" })
  );
  fireEvent.click(travel!);
  unmount();
  render(<BookmarkList />);
  expect((await screen.findAllByRole("link")).map((a) => a.getAttribute("href"))).toEqual([
    host,
    item,
  ]);
});

it("puts a removed bookmark, or all of them, back where they were", async () => {
  store([
    { href: item, title: "Bike" },
    { href: shop, title: "Shop" },
    { href: host, title: "Travel" },
  ]);
  render(<BookmarkList />);
  fireEvent.click(screen.getByRole("button", { name: "Remove bookmark: Shop" }));
  expect(hrefs()).toEqual([item, host]);
  undo();
  expect(hrefs()).toEqual([item, shop, host]);
  fireEvent.click(await screen.findByRole("button", { name: "Remove all" }));
  expect(await screen.findByText("No bookmarks yet")).toBeInTheDocument();
  expect(notify).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "3 bookmarks removed" })
  );
  undo();
  expect(hrefs()).toEqual([item, shop, host]);
});

it("keeps more than 100, ignores outside links and stays separate from likes", async () => {
  localStorage.setItem("likes", JSON.stringify([{ title: "Liked", href: item }]));
  render(<BookmarkList />);
  expect(screen.getByText("No bookmarks yet")).toBeInTheDocument();
  store([
    { href: "https://example.org", title: "Unsafe" },
    ...Array.from({ length: 108 }, (_, i) => ({
      href: item.slice(0, -3) + String(i).padStart(3, "0"),
      title: "Bike " + i,
    })),
  ]);
  fireEvent(window, new Event("storage"));
  expect(screen.getByText("108 bookmarks")).toBeInTheDocument();
  expect(screen.queryByText("Unsafe")).toBeNull();
  expect(await screen.findAllByRole("link")).toHaveLength(20);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(40));
});

const id = (href: string) => href.split("/")[2]!;
const slide = (href: string, more: object) => ({
  id: id(href),
  media: [],
  owner: { logoUrl: null, stickers: null },
  left: [],
  ...more,
});

it("shows the Market and Business card, and says when a post has ended", async () => {
  store([
    { href: item, title: "Bike" },
    { href: host, title: "Festival" },
    { href: shop, title: "Shop" },
  ]);
  fetchMock.mockResolvedValue({
    ok: true,
    json: async () => ({
      slides: [
        {
          ref: "l:" + id(item),
          slide: slide(item, {
            kind: "listing",
            targetType: "listing",
            title: "Bike, as new",
            headline: {
              chips: ["Sport"],
              figure: { value: "R900", note: "Negotiable" },
              meta: [{ icon: "location", text: "Ngwelezane, Empangeni, KwaZulu-Natal" }],
            },
            left: [{ type: "text", id: "description", title: "Description", body: "Hardly used." }],
          }),
        },
        {
          ref: "t:" + id(host),
          slide: slide(host, {
            kind: "event",
            targetType: "promotion",
            title: "Jazz day",
            headline: {
              chips: [],
              figure: { value: "Free entry" },
              meta: [],
              event: { start: "2027-03-20T08:00:00Z", end: "2027-03-20T18:00:00Z" },
            },
          }),
        },
        { ref: "b:" + id(shop), slide: null },
      ],
    }),
  });
  render(<BookmarkList />);
  expect(await screen.findByText("R900 · Neg")).toBeInTheDocument();
  expect(screen.getByText("Empangeni")).toBeInTheDocument();
  expect(screen.getByText(/20 MAR/)).toBeInTheDocument();
  expect(screen.queryByText(/Free entry/)).toBeNull();
  expect(screen.getByText("This post has ended or was removed")).toBeInTheDocument();
  expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([item, host]);
  expect(screen.getByRole("button", { name: "Remove bookmark: Shop" })).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // The second view keeps the card and puts the details beside it.
  expect(screen.queryByText("Hardly used.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "List view with details" }));
  expect(screen.getByText("Hardly used.")).toBeInTheDocument();
  expect(screen.getByText("Ngwelezane, Empangeni, KwaZulu-Natal")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "View post: Bike, as new" })).toHaveAttribute(
    "href",
    item
  );
  expect(screen.queryByRole("link", { name: "View post: Shop" })).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("never calls a post ended when the details could not be loaded", async () => {
  store([{ href: item, title: "Bike" }]);
  fetchMock.mockRejectedValue(new Error("offline"));
  render(<BookmarkList />);
  expect(await screen.findByRole("link", { name: /Bike/ })).toHaveAttribute("href", item);
  expect(screen.queryByText(/has ended/)).toBeNull();
});

it("recovers from damaged storage", () => {
  localStorage.setItem(KEY, "{not json");
  render(<BookmarkButton href={item} title="Bike" />);
  fireEvent.click(screen.getByRole("button"));
  expect(hrefs()).toEqual([item]);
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

it("explains blocked storage on the page", () => {
  const fail = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw Error("denied");
  });
  try {
    render(<BookmarkList />);
    expect(screen.getByRole("alert")).toHaveTextContent("Bookmarks are switched off");
  } finally {
    fail.mockRestore();
  }
});
