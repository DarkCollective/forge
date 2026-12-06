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

// Per-pack sizes of a build (PACKS.md sections 2.4 and 3.5). Reads the report that `forgePacks()` wrote and checks every
// pack in it against two limits:
//
//   - its budget (`budget-exceeded`): the total, worker and page gzip sums of the manifest's `budget`;
//   - its `externalCode` ceiling (`externalCode.maxGzip`): the gzip size of the engine chunk alone, against the sum of
//     the `maxGzip` of the pack's `externalCode` entries (one entry in every pack planned so far).
//
// Prints one line per pack and exits 1 when a limit is breached. Packs are lazy, so none of this counts toward the
// 250 kB core budget that check-size.mjs enforces. `npm run size` runs it on the production report and
// `npm run size:internal` on the report of the build with internal packs.
/* global console, process, URL */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const PACKS_DIR = resolve(WEB, "..", "..", "packs");
const kb = (n) => (n / 1000).toFixed(2);

/** The engine chunk's gzip, summed over the chunks the report marks as `engine`. */
const engineGzip = (pack) =>
  pack.chunks.reduce((n, c) => (c.role === "engine" ? n + c.gzip : n), 0);
const hasEngine = (pack) => pack.chunks.some((c) => c.role === "engine");

/**
 * Every breach in `report`, one message each, naming the pack, the measured size and the limit. `manifests` maps a pack id
 * to its parsed manifest; a pack without one is a finding of its own, since its ceiling cannot be read.
 */
export function packFindings(report, manifests) {
  const findings = [];
  for (const p of report.packs) {
    const manifest = manifests.get(p.id);
    if (manifest === undefined) {
      findings.push(
        `pack ${p.id}: no manifest at packs/${p.id}/manifest.json to read its limits from`,
      );
      continue;
    }
    const b = p.budget;
    const over = [];
    if (p.total > b.total)
      over.push(`total ${kb(p.total)} kB is over its budget of ${kb(b.total)} kB`);
    if (b.worker !== undefined && p.worker > b.worker) {
      over.push(`worker ${kb(p.worker)} kB is over its budget of ${kb(b.worker)} kB`);
    }
    if (b.page !== undefined && p.page > b.page) {
      over.push(`page ${kb(p.page)} kB is over its budget of ${kb(b.page)} kB`);
    }
    for (const message of over) findings.push(`pack ${p.id}: ${message} (budget-exceeded)`);

    const ceiling = (manifest.externalCode ?? []).reduce((n, e) => n + e.maxGzip, 0);
    if (ceiling > 0 && !hasEngine(p)) {
      findings.push(
        `pack ${p.id}: externalCode declares a ceiling of ${kb(ceiling)} kB but the build has no engine chunk to measure (externalCode.maxGzip)`,
      );
    } else if (ceiling > 0 && engineGzip(p) > ceiling) {
      findings.push(
        `pack ${p.id}: engine chunk ${kb(engineGzip(p))} kB is over externalCode.maxGzip of ${kb(ceiling)} kB (externalCode.maxGzip)`,
      );
    }
  }
  return findings;
}

/** The one line a pack prints: its gzip totals, each against its budget when it has one. */
function summaryLine(p) {
  const b = p.budget;
  const of = (limit) => (limit === undefined ? "" : ` of ${kb(limit)}`);
  const engine = hasEngine(p) ? `, engine ${kb(engineGzip(p))} kB` : "";
  return `pack ${p.id}: total ${kb(p.total)} kB${of(b.total)}, worker ${kb(p.worker)} kB${of(b.worker)}, page ${kb(p.page)} kB${of(b.page)}${engine} (gzip)`;
}

/** Runs the check on the report at `rel` (relative to apps/web, or absolute). Returns the exit code. */
export function main(rel) {
  const file = resolve(WEB, rel);
  if (!existsSync(file)) {
    console.error(`pack-sizes: ${file} not found. Run the build that writes it first.`);
    return 1;
  }
  const report = JSON.parse(readFileSync(file, "utf8"));
  const manifests = new Map();
  for (const p of report.packs) {
    const path = join(PACKS_DIR, p.id, "manifest.json");
    if (existsSync(path)) manifests.set(p.id, JSON.parse(readFileSync(path, "utf8")));
  }
  console.log("");
  if (report.packs.length === 0) console.log("pack-sizes: this build has no packs");
  for (const p of report.packs) console.log(summaryLine(p));

  const findings = packFindings(report, manifests);
  if (findings.length > 0) {
    for (const f of findings) console.error(`pack-sizes: ${f}`);
    console.error("pack-sizes: over budget");
    return 1;
  }
  console.log("pack-sizes: every pack within budget");
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv[2] ?? "reports/packs-internal.json");
}
