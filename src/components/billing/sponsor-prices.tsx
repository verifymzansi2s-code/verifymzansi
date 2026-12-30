import {
  SPONSOR_PROGRAMME_ADMINS,
  SPONSOR_PROGRAMME_PRICES,
  formatPlanPrice,
} from "@/lib/constants/pricing";
export function SponsorPrices() {
  const sponsorMax = SPONSOR_PROGRAMME_PRICES[SPONSOR_PROGRAMME_PRICES.length - 1]!;
  return (
    <div id="programme-prices" className="mt-4 scroll-mt-28 space-y-4">
      <div className="overflow-hidden rounded-2xl border border-border/70">
        <table className="w-full text-sm">
          <caption className="bg-muted/60 px-4 py-3 text-left font-semibold text-foreground">
            Sponsor fee (total for the term)
          </caption>
          <thead>
            <tr className="border-t border-border/60 text-left text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">
                Businesses
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                90 days
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                180 days
              </th>
            </tr>
          </thead>
          <tbody>
            {SPONSOR_PROGRAMME_PRICES.map((row) => (
              <tr key={row.capacity} className="border-t border-border/60">
                <th scope="row" className="px-4 py-2.5 text-left font-semibold">
                  Up to {row.capacity}
                </th>
                <td className="px-4 py-2.5 tabular-nums">{formatPlanPrice(row.price90Cents)}</td>
                <td className="px-4 py-2.5 tabular-nums">{formatPlanPrice(row.price180Cents)}</td>
              </tr>
            ))}
            <tr className="border-t border-border/60">
              <th scope="row" className="px-4 py-2.5 text-left font-semibold">
                More than {sponsorMax.capacity}
              </th>
              <td colSpan={2} className="px-4 py-2.5 text-muted-foreground">
                Custom proposal
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Includes {SPONSOR_PROGRAMME_ADMINS} named administrators. Nothing renews or charges
        automatically.
      </p>
    </div>
  );
}
