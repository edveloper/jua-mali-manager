import { Sale } from '@/types/inventory';

/**
 * Adding up profit without pretending to know what we do not.
 *
 * A sale whose item has no cost on file carries `profit: null`, which is not
 * zero and must not be summed as zero either. Both mistakes have the same
 * shape - a number that looks finished - and only one of them is loud enough
 * to notice, so this returns the gap alongside the total and every screen that
 * shows the total is expected to show the gap too.
 */
export interface ProfitTotal {
  /** Profit across the sales we can actually work out. */
  known: number;
  /** How many sales had no cost recorded. */
  unknownCount: number;
  /** What those sales took, so the size of the hole is visible. */
  unknownRevenue: number;
}

export const totalProfit = (sales: Sale[]): ProfitTotal => {
  let known = 0;
  let unknownCount = 0;
  let unknownRevenue = 0;

  for (const sale of sales) {
    if (sale.profit === null || sale.profit === undefined) {
      unknownCount += 1;
      unknownRevenue += Number(sale.totalAmount || 0);
      continue;
    }
    known += Number(sale.profit);
  }

  return { known, unknownCount, unknownRevenue };
};

/**
 * How to say it.
 *
 * Deliberately names the item count rather than the money, because the fix is
 * per item: one cost filled in silences several sales at once.
 */
export const describeUnknownProfit = (total: ProfitTotal, itemCount: number): string | null => {
  if (total.unknownCount === 0) return null;

  const items = itemCount === 1 ? '1 item has' : `${itemCount} items have`;
  const sales = total.unknownCount === 1 ? '1 sale' : `${total.unknownCount} sales`;

  return `${items} no cost recorded, so ${sales} are left out of profit.`;
};
