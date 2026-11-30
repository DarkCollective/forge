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
 * The `demo-tally` ext kind (PACKS.md section 2.6): how many times each byte value occurs. The payload is the list of
 * `[byte, count]` entries in ascending byte order (at most 256), frozen. The text form and its reader are in `parse.ts`,
 * which the page shares.
 */
import { ForgeError } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import { formatTally, parseTally, sameCounts } from "./parse.js";
import type { TallyCounts } from "./parse.js";

export interface TallyPayload {
  readonly counts: TallyCounts;
}

/** What the viewer gets (structured-clone-safe): the first rows, and the totals of the whole tally. */
export interface TallyView {
  /** The first rows, ascending by byte value. */
  readonly rows: readonly (readonly [byte: number, count: number])[];
  /** How many different byte values the tally holds (not only the rows shown). */
  readonly distinct: number;
  /** The sum of all counts. */
  readonly total: number;
}

/** A frozen payload from counts that are in order already. */
export function payloadOf(counts: TallyCounts): TallyPayload {
  return Object.freeze({
    counts: Object.freeze(counts.map((e) => Object.freeze([...e]))),
  }) as never;
}

/** The text cut to `max` code units with `...` (the text is ASCII, so no pair can be split). */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return max <= 3 ? text.slice(0, Math.max(0, max)) : text.slice(0, max - 3) + "...";
}

export const demoTallyKind: ExtKind<TallyPayload> = {
  kind: "demo-tally",
  equals: (a, b) => sameCounts(a.counts, b.counts),
  // O(1) and an upper bound: the object, plus an entry of two numbers for each byte value held.
  sizeOf: (p) => 64 + 16 * p.counts.length,
  toText: (p, max) => cut(formatTally(p.counts), max),
  fromText(text): TallyPayload {
    const r = parseTally(text);
    if (!r.ok) {
      throw new ForgeError({
        code: "E_COERCE",
        message: `not a byte tally: ${r.message} (at offset ${r.offset})`,
        detail: { from: "str", to: "demo-tally", offset: r.offset },
      });
    }
    return payloadOf(r.counts);
  },
  view(p, o): TallyView {
    const shown = Math.min(p.counts.length, Math.max(0, Math.floor(o.maxRows)));
    let total = 0;
    for (const e of p.counts) total += e[1];
    return { rows: p.counts.slice(0, shown), distinct: p.counts.length, total };
  },
};
