import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatKrExact,
  grossOre,
  lineNetOre,
  netOreFromGross,
  orderTotals,
  payableOre,
  splitKr,
  toOre,
  vatOre,
} from "../src/money.ts";

test("toOre removes binary float noise", () => {
  assert.equal(Math.round(1.005 * 100), 100); // the naive way loses an öre
  assert.equal(toOre(1.005), 101);
  assert.equal(toOre(0.1 + 0.2), 30);
  assert.equal(toOre(-2.5), -250);
});

test("net → gross → net round-trips exactly for every amount up to 100 000 kr", () => {
  for (let net = 0; net <= 10_000_000; net += 1) {
    if (netOreFromGross(grossOre(net)) !== net) {
      assert.fail(`round trip broke at ${net} öre`);
    }
  }
});

test("a line's net is rounded once, after the discount", () => {
  // 3 × 19,95 kr with 10 % off = 53,865 kr → 53,87 kr.
  assert.equal(lineNetOre(1995, 3, 10), 5387);
  // Rounding each unit first (17,955 → 17,96) and multiplying drifts an öre: 53,88 kr.
  const roundedPerUnitFirst = Math.round((1995 * 90) / 100) * 3;
  assert.equal(roundedPerUnitFirst, 5388);
});

test("VAT is per line, and the order always reconciles: net + vat === total", () => {
  const lines = [lineNetOre(13_50, 1), lineNetOre(13_50, 1), lineNetOre(13_50, 1)];
  const t = orderTotals(lines, 4900);
  assert.deepEqual(t.lineGrossOre, [1688, 1688, 1688]); // 13,50 + 3,375 → 16,88 each
  assert.equal(t.netOre + t.vatOre, t.totalOre);
  assert.equal(t.totalOre, 3 * 1688 + 6125);
});

test("reverse charge: 0 % VAT leaves net unchanged", () => {
  assert.equal(vatOre(40_000, 0), 0);
  assert.equal(grossOre(40_000, 0), 40_000);
});

test("every payment method is charged the exact amount; legacy whole_kronor orders keep theirs", () => {
  const exact = orderTotals([32_500]).totalOre; // 325 kr net → 406,25 kr
  assert.equal(exact, 40_625);
  assert.equal(payableOre(exact), 40_625);
  assert.equal(payableOre(exact, "whole_kronor"), 40_600);
  assert.equal(formatKrExact(exact), "406,25");
});

test("rows shown next to a total add up to it (largest remainder)", () => {
  const rows = [1050, 1050, 1050]; // 10,50 kr × 3 = 31,50 → shown total 32 kr
  const naive = rows.map((r) => Math.round(r / 100));
  assert.equal(naive.reduce((s, v) => s + v, 0), 33); // the bug: rows say 33, total says 32
  const shown = splitKr(rows);
  assert.deepEqual(shown, [11, 11, 10]);
  assert.equal(shown.reduce((s, v) => s + v, 0), 32);
});

test("splitKr is exact on random orders", () => {
  let seed = 42;
  const rand = () => (seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31) / 2 ** 31;
  for (let n = 0; n < 2_000; n++) {
    const parts = Array.from({ length: 1 + Math.floor(rand() * 8) }, () => Math.floor(rand() * 500_000));
    const total = Math.round(parts.reduce((s, p) => s + p, 0) / 100);
    const shown = splitKr(parts);
    assert.equal(shown.reduce((s, v) => s + v, 0), total);
    shown.forEach((v, i) => assert.ok(Math.abs(v - parts[i] / 100) < 1));
  }
});
