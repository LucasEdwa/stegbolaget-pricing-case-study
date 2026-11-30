/**
 * money.ts — the single rounding module (minimal re-implementation for this case study).
 *
 * Rules
 *   1. Money is integer öre internally (1 kr = 100 öre). No float arithmetic on kronor.
 *   2. Catalog prices are net (exkl. moms). A line's net is rounded ONCE, after discounts.
 *   3. VAT is computed per line on the net and rounded to the öre. gross = net + vat.
 *      The stored line amount is that exact gross.
 *   4. The order total is the sum of the exact line grosses. Every payment method is
 *      charged that exact amount. (Older orders may carry 'whole_kronor' — see payable().)
 *   5. Display is whole kronor. Rows shown next to a total are split with splitKr()
 *      so they always add up to the total that is shown.
 *
 * Every other file in the codebase calls into this module; scripts/check-money-rounding.mjs
 * fails the build if anyone writes `* 1.25` or `Math.round(x * 100) / 100` elsewhere.
 */

export const VAT_PERCENT = 25;

/** Half away from zero — the same rule as PostgreSQL ROUND(numeric). Never returns -0. */
export function roundHalfAway(x: number): number {
  const r = Math.round(Math.abs(x));
  return r === 0 ? 0 : x < 0 ? -r : r;
}

/**
 * Kronor → integer öre. Snaps binary float noise first:
 * 1.005 kr is stored as 1.00499999… — a naive Math.round(1.005 * 100) gives 100, this gives 101.
 */
export function toOre(kr: number): number {
  if (!Number.isFinite(kr)) return 0;
  return roundHalfAway(Math.round(kr * 1e6) / 1e4);
}

export function oreToKr(ore: number): number {
  return ore / 100;
}

/** Net for one order line: unit net × quantity, minus a percentage discount, rounded once. */
export function lineNetOre(unitNetOre: number, quantity: number, discountPercent = 0): number {
  return roundHalfAway((unitNetOre * quantity * (100 - discountPercent)) / 100);
}

/** VAT on a net amount, rounded to the öre. Rate 0 covers reverse charge (omvänd skattskyldighet). */
export function vatOre(netOre: number, percent: number = VAT_PERCENT): number {
  return roundHalfAway((netOre * percent) / 100);
}

/** Exact gross of a net amount. */
export function grossOre(netOre: number, percent: number = VAT_PERCENT): number {
  return netOre + vatOre(netOre, percent);
}

/**
 * Net recovered from a stored gross. For every gross produced by grossOre() this returns
 * the original net exactly (proof in the README), so invoices can be rebuilt from stored
 * order lines without drifting by an öre.
 */
export function netOreFromGross(gross: number, percent: number = VAT_PERCENT): number {
  return roundHalfAway((gross * 100) / (100 + percent));
}

export interface OrderTotals {
  lineGrossOre: number[];
  shippingGrossOre: number;
  netOre: number;
  vatOre: number;
  /** Exact gross total — what the customer pays. */
  totalOre: number;
}

/** Totals for a whole order from its line nets. Used by cart, server checkout and back office alike. */
export function orderTotals(lineNets: readonly number[], shippingNetOre = 0): OrderTotals {
  const lineGrossOre = lineNets.map((n) => grossOre(n));
  const shippingGrossOre = grossOre(shippingNetOre);
  const totalOre = lineGrossOre.reduce((s, g) => s + g, 0) + shippingGrossOre;
  const netOre = lineNets.reduce((s, n) => s + n, 0) + shippingNetOre;
  // VAT is derived, never summed separately: net + vat === total by construction.
  return { lineGrossOre, shippingGrossOre, netOre, vatOre: totalOre - netOre, totalOre };
}

/**
 * How the payable amount follows from the exact total. Stored on each order at insert and
 * never changed, so orders placed under an earlier rounding rule keep their amount.
 */
export type TotalRounding = "exact" | "whole_kronor";

export function payableOre(exactTotalOre: number, rounding: TotalRounding = "exact"): number {
  return rounding === "whole_kronor" ? roundHalfAway(exactTotalOre / 100) * 100 : exactTotalOre;
}

/**
 * Split amounts (öre) into whole kronor that add up EXACTLY to the rounded total
 * (largest-remainder method). Each part becomes the floor or ceiling of its exact value;
 * ties go to the earlier part, so the output is deterministic.
 */
export function splitKr(partsOre: readonly number[]): number[] {
  if (partsOre.length === 0) return [];
  const exact = partsOre.map((p) => p / 100);
  const target = roundHalfAway(exact.reduce((s, v) => s + v, 0));
  const floors = exact.map((v) => Math.floor(v + 1e-9));
  const remaining = target - floors.reduce((s, v) => s + v, 0);
  const byRemainder = exact
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  const out = [...floors];
  for (let k = 0; k < remaining; k++) out[byRemainder[k].i] += 1;
  return out;
}

/** Whole kronor, Swedish format ("1 406"). For lists, cart, product pages. */
export function formatKr(ore: number): string {
  return roundHalfAway(ore / 100).toLocaleString("sv-SE");
}

/** Exact amount for what decides a payment ("406,25", or "406" when there are no öre). */
export function formatKrExact(ore: number): string {
  return oreToKr(ore).toLocaleString("sv-SE", {
    minimumFractionDigits: ore % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}
