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
 * The `unitlib` kind of the qty pack: a library of units, prefixes and constants (MATH.md sections 5.1 and 7.3). A
 * library is not a number, so the kind has no rank (every math method declines it) and no methods or verbs. The
 * payload is `UnitlibPayload` (`types.ts`), built by `build.ts`; the text form is in `parse.ts`; `merge.ts` and `api.ts`
 * are what the words and the `qty` kind call.
 *
 * Equality is the canonical text (so the hash too): two libraries are equal when they hold the same entries, whatever
 * order, spaces, comments or number spellings the texts they were read from had. The text form is the canonical text,
 * which `fromText` reads back to an equal library. A library with `unitlib"..."` is a literal of at most 64 KiB.
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { parseUnitlib } from "./parse.js";
import type { UnitlibPayload } from "./types.js";

export type { UnitlibPayload } from "./types.js";

/** The text cut to `max` code units, a cut text ending in `...`. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return max <= 3 ? text.slice(0, Math.max(0, max)) : `${text.slice(0, max - 3)}...`;
}

export const unitlibKind: ExtKind<UnitlibPayload> = {
  kind: "unitlib",
  equals: (a, b) => a === b || a.text === b.text,
  sizeOf: (p) => p.bytes,
  toText: (p, max) => cut(p.text, max),
  fromText: (text) => parseUnitlib(text),
};

/** The tagged-literal tag `unitlib"..."` (the manifest's `kinds[].tag`). */
export const unitlibTag: LiteralTag = {
  tag: "unitlib",
  kind: "unitlib",
  parse: (text) => parseUnitlib(text),
};
