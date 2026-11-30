#!/usr/bin/env node
/**
 * Ratchet: one rounding module. Fails when a file outside src/money.ts does its own
 * VAT or öre rounding. In the production codebase a BASELINE map lists the few
 * intentional exceptions (analytics values, file sizes); counts may only go down.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = "src";
const MODULE = join("src", "money.ts");
const BASELINE = new Map(); // path → allowed count; lower it when you migrate one, never raise it

const PATTERNS = [
  /\*\s*1\.25\b/, // × 1.25
  /\/\s*1\.25\b/, // ÷ 1.25
  /Math\.round\([^)]*\*\s*100\)\s*\/\s*100/, // Math.round(x * 100) / 100
  /\.toFixed\(2\)/, // parseFloat(x.toFixed(2))
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) yield path;
  }
}

let failed = false;
for (const path of files(ROOT)) {
  if (path === MODULE) continue;
  const hits = readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => PATTERNS.some((p) => p.test(line))).length;
  const allowed = BASELINE.get(path) ?? 0;
  if (hits > allowed) {
    console.error(`${path}: ${hits} ad-hoc money rounding(s), ${allowed} allowed — use src/money.ts`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log("money rounding: OK");
