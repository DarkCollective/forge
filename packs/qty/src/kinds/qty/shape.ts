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
 * The tier-1 shape check of a `qty` parameter (MATH.md section 9): a number, then a unit in [ ]. It is the parser module
 * that the page imports (and the worker, for positions). It imports nothing (`parser-imports`) and never refuses a text
 * that `parseQty` accepts. The number's size and the units themselves are tier 2's, `parseQty` in the worker.
 */

export type Shape =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      /** 1-based, in code points. */
      readonly line: number;
      readonly column: number;
    };

/** The line and column (1-based, code points) of a UTF-16 offset. Only a line feed ends a line. */
export function positionOf(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset).split("\n");
  return {
    line: before.length,
    column: Array.from(before[before.length - 1] as string).length + 1,
  };
}

/** White space as the text ops' `_trim` has it (`space?`): code points 9 to 13 and 32. */
const isOuterSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13);

/** The UTF-16 span of the text without white space before and after it. */
export function trimBounds(text: string): readonly [start: number, end: number] {
  let start = 0;
  let end = text.length;
  while (start < end && isOuterSpace(text.charCodeAt(start))) start++;
  while (end > start && isOuterSpace(text.charCodeAt(end - 1))) end--;
  return [start, end];
}

/** A refusal at a UTF-16 offset. */
interface Refusal {
  readonly offset: number;
  readonly message: string;
}

const OK = null;

const fail = (offset: number, message: string): Refusal => ({ offset, message });

/** The check of a text with its outer white space ignored, as `fromText` ignores it; the position is in the text as given. */
function outer(check: (text: string) => Refusal | null): (text: string) => Shape {
  return (text) => {
    const [start, end] = trimBounds(text);
    const found = check(text.slice(start, end));
    if (found === null) return { ok: true };
    return { ok: false, message: found.message, ...positionOf(text, start + found.offset) };
  };
}

// The numbers of `parseQty` (no nested repetition of the same characters, so linear).
const NUMBER = /-?[0-9]+(?:\/[0-9]+|(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;
const UNIT_CHAR = /[\p{L}0-9_^+\-*/()@ \t]/u;
const START = "Type a number and a unit in [ ], such as 2[m].";

function shapeQty(text: string): Refusal | null {
  let at: number;
  if (text.startsWith("(")) {
    const close = text.indexOf(")");
    if (close < 0) return fail(text.length, "Expected ) after the complex number.");
    at = close + 1;
  } else {
    NUMBER.lastIndex = 0;
    const m = NUMBER.exec(text);
    if (m === null) return fail(0, START);
    at = m[0].length;
  }
  if (text[at] !== "[") {
    return fail(
      at,
      at >= text.length ? "Add the unit in [ ], such as [m]." : "Expected [ after the number.",
    );
  }
  const close = text.indexOf("]", at + 1);
  if (close < 0) return fail(text.length, "Expected ] to close the unit.");
  if (close !== text.length - 1) return fail(close + 1, "Remove the text after ].");
  let depth = 0;
  let empty = true;
  for (let i = at + 1; i < close;) {
    const ch = String.fromCodePoint(text.codePointAt(i) as number);
    if (!UNIT_CHAR.test(ch)) return fail(i, "Type unit names with * / ^ and ( ) only.");
    if (ch === "(") depth++;
    if (ch === ")" && --depth < 0) return fail(i, "Remove the ) that closes nothing.");
    if (ch !== " " && ch !== "\t") empty = false;
    i += ch.length;
  }
  if (empty) return fail(at + 1, "Type a unit between [ and ].");
  return depth > 0 ? fail(close, "Expected ) before ].") : OK;
}

export const checkQty = outer(shapeQty);
