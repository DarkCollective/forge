/*
 * Copyright 2026 Darkcollective, LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Per-pack sizes of the build with internal packs (PACKS.md section 3.5): reads the report that `forgePacks()` wrote
// (reports/packs-internal.json by default) and prints one line per pack with its gzip total, worker and page sizes
// against the manifest's budget. Exits 1 when a size is over its budget. Packs are lazy, so none of this counts
// toward the 250 kB core budget that check-size.mjs enforces.
/* global console, process, URL */
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rel = process.argv[2] ?? "reports/packs-internal.json";
const file = fileURLToPath(new URL(`../${rel}`, import.meta.url));
if (!existsSync(file)) {
  console.error(`pack-sizes: ${file} not found. Run "npm run build:internal" first.`);
  process.exit(1);
}
const report = JSON.parse(readFileSync(file, "utf8"));
const kb = (n) => (n / 1000).toFixed(2);
let over = 0;
console.log("");
for (const p of report.packs) {
  const b = p.budget;
  const bad = [];
  if (p.total > b.total) bad.push("total");
  if (b.worker !== undefined && p.worker > b.worker) bad.push("worker");
  if (b.page !== undefined && p.page > b.page) bad.push("page");
  over += bad.length;
  console.log(
    `pack ${p.id}: total ${kb(p.total)} kB of ${kb(b.total)}, worker ${kb(p.worker)} kB` +
      `${b.worker === undefined ? "" : ` of ${kb(b.worker)}`}, page ${kb(p.page)} kB` +
      `${b.page === undefined ? "" : ` of ${kb(b.page)}`} (gzip)${bad.length > 0 ? `  OVER BUDGET: ${bad.join(", ")}` : ""}`,
  );
}
if (over > 0) {
  console.error("pack-sizes: over budget");
  process.exit(1);
}
console.log("pack-sizes: every pack within budget");
