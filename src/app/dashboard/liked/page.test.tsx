import { render, screen } from "@testing-library/react";
import { it, vi, expect } from "vitest";
import LikedPostsPage from "./page";
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerSession: async () => ({ api: { rpc } }),
}));
it("opens each live like on its own kind of page", async () => {
  const id = "3823297a-02fc-4c5e-a3e0-dc34a8830001";
  rpc.mockResolvedValueOnce({
    data: ["market", "business", "tourism_events"].map((area, i) => ({
      id: id.slice(0, -1) + i,
      area,
      title: "Example " + i,
    })),
  });
  render(await LikedPostsPage());
  expect(rpc).toHaveBeenCalledWith("list_my_liked_posts", {}, { get: false });
  ["listing", "mzansi-business", "tourism-events"].forEach((path, i) =>
    expect(screen.getByText("Example " + i).closest("a")).toHaveAttribute(
      "href",
      "/" + path + "/" + id.slice(0, -1) + i
    )
  );
});
it("distinguishes an unavailable list from no live likes", async () => {
  rpc
    .mockResolvedValueOnce({ data: [], error: null })
    .mockResolvedValueOnce({ data: null, error: {} });
  const { unmount } = render(await LikedPostsPage());
  expect(screen.getByText(/Tap the heart/)).toBeInTheDocument();
  unmount();
  render(await LikedPostsPage());
  expect(screen.getByRole("alert")).toHaveTextContent(/load your likes/);
});
