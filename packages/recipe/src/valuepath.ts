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
/**
 * The path grammar of `value:get` (packages/ops/README.md, "Structured values (WP V1: `value`)"; RECIPES.md
 * section 3.4.1). A reference with a path, `{ "ref": "solved", "path": "key" }`, carries a path of exactly that
 * grammar. This is a small checker that accepts exactly the paths `value:get` reads, written to follow
 * `vocab/value.fth` (`_segments`) step by step so the two agree; it has no dependency, so `@forge/recipe` stays
 * runtime-free.
 */

import { hasLoneSurrogate } from "./limits.js";

/** The most code points of a path (the `str[0..4096]` constraint of `value:get`). */
export const VALUE_PATH_MAX_CHARS = 4096;

/** Why a path is malformed and where: `pos` is the 0-based position in code points; the end of the path when something is missing. */
export interface ValuePathProblem {
  readonly pos: number;
  readonly why: string;
}

function nameStart(c: number): boolean {
  return c === 95 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

function nameChar(c: number): boolean {
  return nameStart(c) || c === 45 || (c >= 48 && c <= 57);
}

function digit(c: number): boolean {
  return c >= 48 && c <= 57;
}

/**
 * Checks a path against the grammar. Returns null when it is well formed (the empty path and `$` are the whole
 * value), else the first problem. The length limit is not part of this check (see `VALUE_PATH_MAX_CHARS`).
 */
export function checkValuePath(path: string): ValuePathProblem | null {
  const codes = Array.from(path, (ch) => ch.codePointAt(0) as number);
  const n = codes.length;
  const at = (i: number): number => (i >= 0 && i < n ? (codes[i] as number) : -1);
  const bad = (pos: number, why: string): ValuePathProblem => ({ pos, why });
  const start = at(0) === 36 ? 1 : 0;
  let pos = start;
  while (pos < n) {
    const c = at(pos);
    let nameAt: number;
    if (c === 46) nameAt = pos + 1;
    else if (c === 91) {
      const d = at(pos + 1);
      if (d === 34) {
        // ["key"]: the closing quote is the first unescaped one.
        let e = pos + 2;
        while (at(e) !== 34 && at(e) !== -1) e += at(e) === 92 ? 2 : 1;
        if (at(e) !== 34) return bad(pos + 1, "the quoted key has no closing quote");
        if (at(e + 1) !== 93) return bad(e + 1, "expected ] after the quoted key");
        const literal = String.fromCodePoint(...codes.slice(pos + 1, e + 1));
        try {
          // The runtime's strict parser also refuses an escape that makes a lone surrogate.
          const key: unknown = JSON.parse(literal);
          if (typeof key !== "string" || hasLoneSurrogate(key)) throw new Error("not a string");
        } catch {
          return bad(pos + 1, "the quoted key is not a JSON string");
        }
        pos = e + 2;
        continue;
      }
      if (d === 45 || digit(d)) {
        // [n]: -?(0|[1-9][0-9]*)
        const s = pos + 1;
        const first = d === 45 ? s + 1 : s;
        let e = first;
        while (digit(at(e))) e++;
        if (e === first) return bad(first, "expected digits in the index");
        if (at(e) !== 93) return bad(e, "expected ] after the index");
        if (e - first > 1 && at(first) === 48) return bad(first, "an index has no leading zero");
        pos = e + 1;
        continue;
      }
      return bad(pos + 1, "expected a number or a quoted key after [");
    } else if (pos === start && nameStart(c)) nameAt = pos;
    else return bad(pos, "expected . or [");
    // A name that starts at nameAt.
    if (!nameStart(at(nameAt))) {
      return bad(nameAt, "expected a name (a letter or _, then letters, digits, _ or -)");
    }
    let e = nameAt + 1;
    while (nameChar(at(e))) e++;
    pos = e;
  }
  return null;
}
