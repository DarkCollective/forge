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
 * Merging two libraries (MATH.md section 7.3): `a` then `b`, section by section, by symbol.
 *
 * The rule, where MATH.md says both "later overrides" and "a unit symbol defined twice with different dimension or
 * factor is a conflict": a symbol that only one library defines is kept. A symbol that both define is kept once, and
 * the later library's entry (its text, its attributes) wins, provided the two MEAN the same: written the same, or
 * resolving (each in its own library) to the same dimension, factor, power of pi and offset (`ft = 12[in]` in one and
 * `ft = 0.3048[m]` in the other agree). A symbol defined differently is a conflict, `E_RANGE` with
 * `detail { reason "conflict", section, symbol, left, right }` (the two definitions as text), and the merge gives no
 * library: nothing is overridden silently, so the result never depends on which library came later for the meaning of
 * a symbol, only for the spelling of an entry and its attributes. An entry that cannot be resolved in its own library
 * (it names a unit that library does not define) is the same as another only when written the same. For a prefix the
 * test is the value; for a constant it is the definition (`year` and `u` follow the later entry).
 *
 * The merged library is built and resolved afresh, so a cycle that only the two libraries together make
 * (`x = 2[y]` in one, `y = 3[x]` in the other) is refused, and so is a prefix split that becomes ambiguous.
 * Merging is associative, and commutative except for the spelling of entries that agree.
 */
import { buildPayload, defText, entryText } from "./build.js";
import { MAX_ENTRIES } from "./limits.js";
import { sameResolved } from "./resolve.js";
import { limit, range } from "./types.js";
import type { ConstEntry, PrefixEntry, Section, UnitEntry, UnitlibPayload } from "./types.js";

function conflict(section: Section, sym: string, left: string, right: string): never {
  throw range(
    "conflict",
    `the ${section} '${sym}' is defined differently in the two libraries: ${left} and ${right}`,
    { section, symbol: sym, left, right },
  );
}

export function mergeUnitlib(a: UnitlibPayload, b: UnitlibPayload): UnitlibPayload {
  const total =
    a.units.length +
    a.prefixes.length +
    a.consts.length +
    b.units.length +
    b.prefixes.length +
    b.consts.length;
  // an early refusal, before any work, of what cannot fit even if every symbol is shared
  if (total > 2 * MAX_ENTRIES) throw limit("entries", MAX_ENTRIES, total);

  const units = new Map<string, UnitEntry>(a.units.map((u) => [u.sym, u]));
  for (const u of b.units) {
    const old = units.get(u.sym);
    if (old !== undefined && defText(old.def) !== defText(u.def)) {
      const ra = a.resolvedUnits.get(u.sym);
      const rb = b.resolvedUnits.get(u.sym);
      if (
        ra === null ||
        ra === undefined ||
        rb === null ||
        rb === undefined ||
        !sameResolved(ra, rb)
      ) {
        conflict("unit", u.sym, defText(old.def), defText(u.def));
      }
    }
    units.set(u.sym, u);
  }

  const prefixes = new Map<string, PrefixEntry>(a.prefixes.map((p) => [p.sym, p]));
  for (const p of b.prefixes) {
    const old = prefixes.get(p.sym);
    if (old !== undefined && (old.value.n !== p.value.n || old.value.d !== p.value.d)) {
      conflict("prefix", p.sym, entryText.prefix(old), entryText.prefix(p));
    }
    prefixes.set(p.sym, p);
  }

  const consts = new Map<string, ConstEntry>(a.consts.map((c) => [c.sym, c]));
  for (const c of b.consts) {
    const old = consts.get(c.sym);
    if (old !== undefined && defText(old.def) !== defText(c.def)) {
      const ra = a.resolvedConsts.get(c.sym);
      const rb = b.resolvedConsts.get(c.sym);
      if (
        ra === null ||
        ra === undefined ||
        rb === null ||
        rb === undefined ||
        !sameResolved(ra, rb)
      ) {
        conflict("const", c.sym, defText(old.def), defText(c.def));
      }
    }
    consts.set(c.sym, c);
  }

  return buildPayload([...units.values()], [...prefixes.values()], [...consts.values()]);
}
