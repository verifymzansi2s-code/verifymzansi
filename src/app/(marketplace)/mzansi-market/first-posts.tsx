import { restoredMarketFirstPage } from "@/lib/foundation/marketplace-server";
import {
  parseMarketplaceFiltersFromSearchParams,
  serializeMarketplaceFiltersToSearchParams,
} from "@/lib/utils/marketplace-query";
import { MzansiMarketGrid, type ListingRow } from "./grid";
import { MARKET_PAGE_SIZE } from "./page-size";

export type MarketSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Whether the address asks for page 1 without filters. Names the page does not
 * know, such as the ones a social media link adds, do not count as filters. */
function asksForFirstPage(searchParams: Awaited<MarketSearchParams>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(searchParams))
    for (const entry of [value ?? []].flat()) params.append(name, entry);
  const filters = parseMarketplaceFiltersFromSearchParams(params);
  return serializeMarketplaceFiltersToSearchParams(filters, filters.page).size === 0;
}

/** The grid with its first posts already in the page, so they show before the
 * page's scripts have run. Any other address leaves the asking to the browser. */
export async function MarketGridWithFirstPosts({
  searchParams,
}: {
  searchParams: MarketSearchParams;
}) {
  if (!asksForFirstPage(await searchParams)) return <MzansiMarketGrid />;
  const first = await restoredMarketFirstPage(MARKET_PAGE_SIZE);
  if (!first) return <MzansiMarketGrid />;
  return (
    <MzansiMarketGrid
      firstPosts={{
        // The cards never show the description, so it is not sent twice.
        listings: first.rows.map((row) => ({ ...row, description: null })) as ListingRow[],
        total: first.total,
      }}
    />
  );
}
