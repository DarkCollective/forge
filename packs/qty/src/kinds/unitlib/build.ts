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

/*
 * Building the payload of a library from its entries, and the canonical text. Used by the parser and by merge, so a
 * library has one form however it was made.
 *
 * The canonical text lists the sections `[unit]`, `[prefix]`, `[const]` (only those with entries), each entry on a
 * line, sorted by symbol (code points), numbers and unit expressions in their canonical forms, one `\n` after every
 * line and a blank line between sections:
 *
 *   [unit]
 *   ft = 0.3048[m]
 *   L = 0.001[m^3] {prefix}
 *
 * The hash is SHA-256 of that text, so it does not depend on the order of the entries or on the spaces, comments and
 * number spellings of the text the library was read from (`0.30480` and `3048/10000` are the same entry).
 */
import { sha256 } from "@forge/lang";
import { numberText } from "./numbers.js";
import { termsText } from "./expr.js";
import { MAX_ENTRIES } from "./limits.js";
import { resolveAll } from "./resolve.js";
import type { Offsets } from "./resolve.js";
import { cmp, limit } from "./types.js";
import type { ConstEntry, Def, PrefixEntry, UnitEntry, UnitlibPayload } from "./types.js";

/** The canonical text of a definition: `0.3048[m]`, `1[K] + 273.15`. Equal text means an equal definition. */
export function defText(d: Def): string {
  const base = `${numberText(d.value)}[${termsText(d.terms)}]`;
  if (d.offset === null) return base;
  const neg = d.offset.n < 0n;
  const mag = numberText({ n: neg ? -d.offset.n : d.offset.n, d: d.offset.d });
  return `${base} ${neg ? "-" : "+"} ${mag}`;
}

const unitLine = (u: UnitEntry): string =>
  `${u.sym} = ${defText(u.def)}${u.prefix ? " {prefix}" : ""}`;
const prefixLine = (p: PrefixEntry): string => `${p.sym} = ${numberText(p.value)}`;
function constLine(c: ConstEntry): string {
  const attrs: string[] = [];
  if (c.year !== null) attrs.push(`year=${c.year}`);
  if (c.u !== null) attrs.push(`u=${numberText(c.u)}`);
  return `${c.sym} = ${defText(c.def)}${attrs.length > 0 ? ` {${attrs.join(", ")}}` : ""}`;
}

/** The text of one entry as it stands in the canonical text (for messages and merge reports). */
export const entryText = {
  unit: unitLine,
  prefix: prefixLine,
  const: constLine,
} as const;

export function canonicalText(
  units: readonly UnitEntry[],
  prefixes: readonly PrefixEntry[],
  consts: readonly ConstEntry[],
): string {
  const blocks: string[] = [];
  if (units.length > 0) blocks.push(`[unit]\n${units.map((u) => `${unitLine(u)}\n`).join("")}`);
  if (prefixes.length > 0) {
    blocks.push(`[prefix]\n${prefixes.map((p) => `${prefixLine(p)}\n`).join("")}`);
  }
  if (consts.length > 0) blocks.push(`[const]\n${consts.map((c) => `${constLine(c)}\n`).join("")}`);
  return blocks.join("\n");
}

/**
 * The payload of the given entries, which must have no symbol twice in a section. They are sorted here; everything is
 * resolved (`resolveAll`), so a cycle or an affine unit used in a definition is refused. `offsets` is as in
 * `resolveAll`.
 */
export function buildPayload(
  unitsIn: readonly UnitEntry[],
  prefixesIn: readonly PrefixEntry[],
  constsIn: readonly ConstEntry[],
  offsets?: Offsets,
): UnitlibPayload {
  const count = unitsIn.length + prefixesIn.length + constsIn.length;
  if (count > MAX_ENTRIES) throw limit("entries", MAX_ENTRIES, count);
  const units = [...unitsIn].sort((a, b) => cmp(a.sym, b.sym));
  const prefixes = [...prefixesIn].sort((a, b) => cmp(a.sym, b.sym));
  const consts = [...constsIn].sort((a, b) => cmp(a.sym, b.sym));
  const unitIndex = new Map(units.map((u) => [u.sym, u]));
  const prefixIndex = new Map(prefixes.map((p) => [p.sym, p]));
  const constIndex = new Map(consts.map((c) => [c.sym, c]));
  const resolved = resolveAll(units, prefixIndex, unitIndex, consts, offsets);
  const text = canonicalText(units, prefixes, consts);
  // a conservative count: the text twice over (UTF-16), and the entries, indexes and resolutions at 256 bytes each
  const bytes = 128 + 2 * text.length + 256 * count + 64;
  return Object.freeze({
    units: Object.freeze(units),
    prefixes: Object.freeze(prefixes),
    consts: Object.freeze(consts),
    unitIndex,
    prefixIndex,
    constIndex,
    resolvedUnits: resolved.units,
    resolvedConsts: resolved.consts,
    text,
    hash: sha256(text),
    bytes,
  });
}
