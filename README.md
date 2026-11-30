# Exact-öre pricing and Swedish VAT: a case study

How I made one rental and sales platform agree with itself on money, down to the öre, across the web shop, the back office, server checkout, the database and the accounting system.

> **Context.** [Stegbolaget](https://stegbolaget.com) is a Swedish company that rents out and sells ladders, scaffolding and work platforms. I build and maintain their whole system: React web shop, staff back office, Supabase (PostgreSQL + Deno edge functions), card/Swish/Klarna payments and Fortnox invoicing. That code is the client's and stays private. This repo explains the design and contains a **small rewrite of the mechanism written for this case study** ([`src/money.ts`](src/money.ts)) with tests you can run.

## The problem

One order showed **three different totals**: 406 kr in the admin edit dialog, 407 kr at checkout and 407,50 kr on the Fortnox receipt.

Nothing was badly wrong in any single place. Each code path did its own `price * 1.25` and `Math.round(x * 100) / 100`, in a different order and on different amounts (per unit or per line, before or after the discount, rows or total). Every one of those choices can move the result by an öre or a krona, and the paths disagreed.

## The decisions

### 1. Integer öre, one module

All money is integer öre (1 kr = 100 öre) inside one module that every layer imports: the browser, the edge functions (same file, plain TypeScript with no runtime APIs) and a SQL mirror of the total rule. Converting from kronor removes binary float noise first: `1.005` is stored as `1.00499999…`, so `Math.round(1.005 * 100)` gives 100 öre and `toOre(1.005)` gives 101.

Rounding is half away from zero, the same as PostgreSQL `ROUND(numeric)`, so TypeScript and SQL produce identical numbers.

### 2. Net prices, rounded once per line

Catalog prices are stored **excluding VAT** (B2B is the main market). A line's net is `unit × quantity × (1 − discount)`, **rounded once, after the discount**. Rounding each unit first drifts: 3 × 19,95 kr at 10 % off is 53,87 kr computed once, but 53,88 kr if you round 17,955 per unit first.

### 3. VAT per line, total derived

VAT (25 %) is computed **per line** on its net and rounded to the öre. The stored line amount is that exact gross. Total VAT is never summed separately; it is `total − net`, so **net + VAT = total holds by construction** on every order, invoice and receipt.

Per line rather than per cart because the invoice is per line. Fortnox books each row, and each stored row has to reproduce its own net and VAT without knowing the rest of the order.

### 4. Gross → net is lossless

Invoices are built later from stored gross amounts, so going back to net must never lose an öre. For 25 %:

```
gross = net + round(net / 4)            net / 4 has fraction .00, .25, .50 or .75
      = 1.25·net + e,  |e| ≤ 0.5
gross / 1.25 = net + e / 1.25,  |e / 1.25| ≤ 0.4 < 0.5   →   round(gross / 1.25) = net
```

The test suite checks this exhaustively for every amount from 0 to 100 000 kr.

### 5. Every payment method pays the exact amount

This rule changed twice in production, and that history shaped the data model:

1. Totals were briefly rounded to whole kronor for every order.
2. Then only cash was rounded (Swedish öresavrundning practice). Card, Swish and invoice paid the exact amount.
3. Since November 2026 nothing is rounded. Cash pays 406,25 too.

Each order stores its rule (`total_rounding: 'exact' | 'whole_kronor'`) **at insert, and it never changes**. Orders placed under an earlier rule keep their amounts, nothing is backfilled, and a receipt reprinted next year matches the one the customer got.

### 6. Display whole kronor, and rows add up

Product pages, cart and lists show whole kronor. Anywhere a payment is decided (the amount to pay, the order confirmation, the receipt), the exact amount is shown.

When rows are shown next to a total, rounding each row on its own breaks the sum: three rows of 10,50 kr display as 11 + 11 + 11 = 33 under a total of 32. `splitKr()` uses the **largest-remainder method**. Each row becomes the floor or ceiling of its exact value, the leftover kronor go to the largest fractions, and ties go deterministically to the earlier row. The result is 11 + 11 + 10 = 32.

### 7. The server decides

Checkout reprices the whole cart on the server from database prices. The client's total is never charged, only compared. A difference of 1 kr or more is written to the audit log and appears in the admin notification bell. Before that check existed, a one-day undercharge on a rental went unnoticed.

The database has the final word on the stored total: a trigger recomputes `orders.total_price` from the order lines (line amount = whole-line total) whenever lines change, using the same rule as the TypeScript module.

### 8. A ratchet keeps it that way

[`scripts/check-money-rounding.mjs`](scripts/check-money-rounding.mjs) runs in `lint` and `build`. It fails when any file outside the money module gains a `* 1.25`, `/ 1.25`, `Math.round(x * 100) / 100` or `.toFixed(2)`. In production it has a baseline for the few deliberate exceptions (analytics values, file sizes), and those counts can only go down. This is what stops the 406 / 407 / 407,50 bug from coming back through a new feature.

## Run it

Requires Node ≥ 22.18 (runs TypeScript directly, no dependencies).

```bash
npm test        # 8 tests: float noise, lossless round trip, per-line rounding, splitKr, legacy orders
npm run lint    # the rounding ratchet
```

## What's in this repo

| File | What it shows |
|---|---|
| [`src/money.ts`](src/money.ts) | The rules above in about 120 lines |
| [`test/money.test.ts`](test/money.test.ts) | Each rule as a test, including the bugs it prevents |
| [`scripts/check-money-rounding.mjs`](scripts/check-money-rounding.mjs) | The lint ratchet |

## Trade-offs

- **Per-line VAT can differ by an öre from VAT on the sum.** I accepted that because invoices are per line and every document has to reconcile on its own. The total is always `sum of lines`, never recomputed another way.
- **Rules are data, not code paths.** Storing `total_rounding` per order cost one column and made two policy changes safe to ship without touching historical orders.
- **One module beats careful reviewers.** The ratchet costs about 60 lines and turns a convention into a build failure.
