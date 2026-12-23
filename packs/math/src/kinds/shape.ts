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

const OK: Shape = { ok: true };

const fail = (text: string, offset: number, message: string): Shape => ({
  ok: false,
  message,
  ...positionOf(text, offset),
});

const FRACTION = "Type a whole number or a fraction, such as -7/2.";

/** `-?digits`, then optionally `/digits`. */
export function checkRat(text: string): Shape {
  let slash = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c >= "0" && c <= "9") continue;
    if (c === "-" && i === 0) continue;
    if (c === "/" && !slash && i > 0 && text[i - 1] !== "-") {
      slash = true;
      continue;
    }
    return fail(text, i, FRACTION);
  }
  return text === "" || text.endsWith("-") || text.endsWith("/")
    ? fail(text, text.length, FRACTION)
    : OK;
}

const COMPLEX = "Type a number such as 3+4i, -i or 1/2, with no spaces.";

/** Digits, `+ - / .`, an exponent and a last `i`. */
export function checkCplx(text: string): Shape {
  const bad = /[^0-9+\-/.eEi]/.exec(text);
  if (bad !== null) return fail(text, bad.index, COMPLEX);
  if (text.startsWith("+")) return fail(text, 0, "Do not start with +.");
  const i = text.indexOf("i");
  if (i >= 0 && i < text.length - 1) return fail(text, i + 1, "Put i last, as in 3+4i.");
  return /^$|[+\-/.eE]$/.test(text)
    ? fail(text, text.length, "Finish the number with a digit or i.")
    : OK;
}

const isSpace = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\n" || c === "\r";
const isCellChar = (c: string): boolean => (c >= "0" && c <= "9") || "+-/.eEi".includes(c);
const NESTED = "A cell cannot be a matrix. Remove the inner [.";

/** Brackets, characters of a cell, and rows of equal length. The cells themselves are tier 2's. */
export function checkMatrix(text: string): Shape {
  let i = 0;
  const skip = (): void => {
    while (isSpace(text[i])) i++;
  };

  /** Reads the cells up to and past the `]` of a row or a vector: how many, or the failure. */
  const cells = (): number | Shape => {
    let count = 0;
    let comma = false;
    for (;;) {
      skip();
      const c = text[i];
      if (c === undefined) return fail(text, i, "Expected ] to close the row.");
      if (c === "]") {
        if (comma) return fail(text, i, "Type a number after the comma.");
        i++;
        return count;
      }
      if (c === "[") return fail(text, i, NESTED);
      if (c === ",") {
        comma = true;
        i++;
        continue;
      }
      while (i < text.length && !isSpace(text[i]) && !",[]".includes(text[i] as string)) {
        if (!isCellChar(text[i] as string)) {
          return fail(text, i, "Type numbers, commas and [ ] only.");
        }
        i++;
      }
      comma = false;
      count++;
    }
  };

  const end = (): Shape => {
    skip();
    return i < text.length ? fail(text, i, "Remove the text after the last ].") : OK;
  };

  skip();
  if (text[i] !== "[") return fail(text, i, "Start with [, as in [[1, 2], [3, 4]].");
  i++;
  skip();
  if (text[i] !== "[") {
    const at = i - 1;
    const n = cells();
    if (typeof n !== "number") return n;
    return n === 0 ? fail(text, at, "Type at least one number between [ and ].") : end();
  }
  let first = 0;
  for (;;) {
    skip();
    if (text[i] !== "[") return fail(text, i, "Expected [ to start the next row.");
    const start = i++;
    const n = cells();
    if (typeof n !== "number") return n;
    if (n === 0) return fail(text, start, "Type at least one number in the row.");
    if (first === 0) first = n;
    else if (n !== first) {
      return fail(
        text,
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
        text,
        i,
        c === undefined ? "Expected ] to close the matrix." : "Expected , or ] after the row.",
      );
    }
    i++;
  }
}
