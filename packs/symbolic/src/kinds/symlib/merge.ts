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
 * Merging two libraries (MATH.md section 7.2): `merge(a, b)` is a pure function of its two arguments.
 *
 *  - Sections merge by name. Within a section the entries of `b` come FIRST, then those of `a`: the later library
 *    overrides, because the first rule that applies wins, and the order of the arguments is the whole story.
 *  - An entry that both libraries hold in the same section is kept once, at its place among the entries of `b` (a rule
 *    that comes after an identical one could never be the first to apply, so dropping it changes no result).
 *  - In the section `fn` a name that both define must be defined identically, and then it is kept once; a name defined
 *    differently is a conflict: `E_RANGE` with `detail { reason: "conflict", conflict, section, symbol, left, right }`
 *    (the two definitions as text; `left` is `a`'s). A list of rules has no notion of conflict.
 *  - At most `MAX_SECTIONS` sections and `MAX_ENTRIES` entries in the result, else `E_LIMIT_VALUE`.
 *
 * Merging is associative (`merge(merge(a, b), c)` and `merge(a, merge(b, c))` have the same text, so the same hash),
 * idempotent (`merge(a, a)` is `a`) and has the empty library as its identity on both sides. It is not commutative: that is
 * the point.
 */
import { buildPayload } from "./build.js";
import { limit, range } from "./errors.js";
import { MAX_ENTRIES } from "../../kernel/types.js";
import type { FnEntry, SymlibEntry, SymlibPayload } from "../../kernel/types.js";

export function mergeSymlib(a: SymlibPayload, b: SymlibPayload): SymlibPayload {
  // an early refusal, before any work, of what cannot fit even if every entry is shared
  if (a.entries + b.entries > 2 * MAX_ENTRIES) {
    throw limit("entries", MAX_ENTRIES, a.entries + b.entries);
  }
  const names = new Set<string>();
  for (const s of a.sections) names.add(s.name);
  for (const s of b.sections) names.add(s.name);
  const fromA = new Map(a.sections.map((s) => [s.name, s.entries]));
  const fromB = new Map(b.sections.map((s) => [s.name, s.entries]));
  const out: [string, SymlibEntry[]][] = [];
  for (const name of names) {
    const first = fromB.get(name) ?? [];
    const second = fromA.get(name) ?? [];
    if (name === "fn") {
      // the same function name in both must agree
      const defined = new Map<string, FnEntry>();
      for (const e of second) if (e.kind === "fn") defined.set(e.name, e);
      for (const e of first) {
        if (e.kind !== "fn") continue;
        const old = defined.get(e.name);
        if (old !== undefined && old.text !== e.text) {
          throw range(
            "conflict",
            `the function '${e.name}' is defined differently in the two libraries: ${old.text} and ${e.text}`,
            { conflict: e.name, section: "fn", symbol: e.name, left: old.text, right: e.text },
          );
        }
      }
    }
    out.push([name, [...first, ...second]]);
  }
  return buildPayload(out);
}
