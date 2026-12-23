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
 * The tier-1 shape checks of the `rat`, `cplx` and `matrix` parameters (MATH.md section 9): the parser module of the
 * three kinds, which the page imports (and the worker, for positions). It imports nothing (`parser-imports`), makes one
 * pass over the text and never refuses a text that the kind's `fromText` accepts. When unsure it passes and leaves the
 * answer to tier 2, the kind's own `fromText` in the worker.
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

const FRACTION = "Type a whole number or a fraction, such as -7/2.";

/** `-?digits`, then optionally `/digits`. */
function shapeRat(text: string): Refusal | null {
  let slash = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c >= "0" && c <= "9") continue;
    if (c === "-" && i === 0) continue;
    if (c === "/" && !slash && i > 0 && text[i - 1] !== "-") {
      slash = true;
      continue;
    }
    return fail(i, FRACTION);
  }
  return text === "" || text.endsWith("-") || text.endsWith("/") ? fail(text.length, FRACTION) : OK;
}
export const checkRat = outer(shapeRat);

const COMPLEX = "Type a number such as 3+4i, -i or 1/2, with no spaces.";

/** Digits, `+ - / .`, an exponent and a last `i`. */
function shapeCplx(text: string): Refusal | null {
  const bad = /[^0-9+\-/.eEi]/.exec(text);
  if (bad !== null) return fail(bad.index, COMPLEX);
  if (text.startsWith("+")) return fail(0, "Do not start with +.");
  const i = text.indexOf("i");
  if (i >= 0 && i < text.length - 1) return fail(i + 1, "Put i last, as in 3+4i.");
  return /^$|[+\-/.eE]$/.test(text)
    ? fail(text.length, "Finish the number with a digit or i.")
    : OK;
}
export const checkCplx = outer(shapeCplx);

const isSpace = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\n" || c === "\r";
const isCellChar = (c: string): boolean => (c >= "0" && c <= "9") || "+-/.eEi".includes(c);
const NESTED = "A cell cannot be a matrix. Remove the inner [.";

/** Brackets, characters of a cell, and rows of equal length. The cells themselves are tier 2's. */
function shapeMatrix(text: string): Refusal | null {
  let i = 0;
  const skip = (): void => {
    while (isSpace(text[i])) i++;
  };

  /** Reads the cells up to and past the `]` of a row or a vector: how many, or the failure. */
  const cells = (): number | Refusal => {
    let count = 0;
    let comma = false;
    for (;;) {
      skip();
      const c = text[i];
      if (c === undefined) return fail(i, "Expected ] to close the row.");
      if (c === "]") {
        if (comma) return fail(i, "Type a number after the comma.");
        i++;
        return count;
      }
      if (c === "[") return fail(i, NESTED);
      if (c === ",") {
        comma = true;
        i++;
        continue;
      }
      while (i < text.length && !isSpace(text[i]) && !",[]".includes(text[i] as string)) {
        if (!isCellChar(text[i] as string)) {
          return fail(i, "Type numbers, commas and [ ] only.");
        }
        i++;
      }
      comma = false;
      count++;
    }
  };

  const end = (): Refusal | null => {
    skip();
    return i < text.length ? fail(i, "Remove the text after the last ].") : OK;
  };

  skip();
  if (text[i] !== "[") return fail(i, "Start with [, as in [[1, 2], [3, 4]].");
  i++;
  skip();
  if (text[i] !== "[") {
    const at = i - 1;
    const n = cells();
    if (typeof n !== "number") return n;
    return n === 0 ? fail(at, "Type at least one number between [ and ].") : end();
  }
  let first = 0;
  for (;;) {
    skip();
    if (text[i] !== "[") return fail(i, "Expected [ to start the next row.");
    const start = i++;
    const n = cells();
    if (typeof n !== "number") return n;
    if (n === 0) return fail(start, "Type at least one number in the row.");
    if (first === 0) first = n;
    else if (n !== first) {
      return fail(
        start,
        `Give this row ${first} ${first === 1 ? "number" : "numbers"}, as in the first row.`,
      );
    }
    skip();
    const c = text[i];
    if (c === "]") {
      i++;
      return end();
    }
    if (c !== ",") {
      return fail(
        i,
        c === undefined ? "Expected ] to close the matrix." : "Expected , or ] after the row.",
      );
    }
    i++;
  }
}
export const checkMatrix = outer(shapeMatrix);
