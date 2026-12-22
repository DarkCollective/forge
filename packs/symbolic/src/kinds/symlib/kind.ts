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
 * The `symlib` kind of the symbolic pack: a library of rewrite rules and function definitions, in named sections (MATH.md
 * sections 5.1 and 7.2). A library is not a number, so the kind has no rank (every math method declines it) and no
 * methods or verbs. The payload is `SymlibPayload` (`kernel/types.ts`), built by `build.ts`; the text form is in
 * `parse.ts`; `merge.ts` is what `symlib:merge` calls and `kernel/rules.ts` is what applies the rules.
 *
 * Equality is the canonical text (so the hash too): two libraries are equal when they hold the same entries in the same
 * order, whatever spaces, comments or spellings of an expression the texts they were read from had. The text form is the
 * canonical text, which `fromText` reads back to an equal library. A library written `symlib"..."` is a literal of at
 * most 64 KiB.
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import type { SymlibPayload } from "../../kernel/types.js";
import { parseSymlib } from "./parse.js";

export type { SymlibPayload } from "../../kernel/types.js";

/** The text cut to `max` code units, a cut text ending in `...`. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  return max <= 3 ? text.slice(0, Math.max(0, max)) : `${text.slice(0, max - 3)}...`;
}

export const symlibKind: ExtKind<SymlibPayload> = {
  kind: "symlib",
  equals: (a, b) => a === b || a.text === b.text,
  sizeOf: (p) => p.bytes,
  toText: (p, max) => cut(p.text, max),
  fromText: (text) => parseSymlib(text),
};

/** The tagged-literal tag `symlib"..."` (the manifest's `kinds[].tag`). */
export const symlibTag: LiteralTag = {
  tag: "symlib",
  kind: "symlib",
  parse: (text) => parseSymlib(text),
};
