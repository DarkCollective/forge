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
 * The tier-1 shape check of a `relix-expr` parameter (RELIX.md section 2.3), the one parser that the worker and the page
 * share. It imports nothing (`parser-imports`, T20), runs in one pass over the text and does not parse Relix: that is the
 * engine's job (tier 2). It checks what any clause must satisfy before the engine is asked:
 *
 * - the text is not empty (nor only whitespace and comments) and is at most `MAX_EXPR_CHARS` code points long;
 * - it holds no NUL, and no `;` outside a string, delimited name or comment (a clause has no statement separator);
 * - its quotes, delimited names, block comments and brackets are balanced.
 *
 * The lexical rules are the engine lexer's: `'...'` and `"..."` strings (a backslash escapes the next character, a doubled
 * quote is one quote), a backtick name that ends on its own line (a doubled backtick is one backtick, a backslash is
 * nothing special), `--` to the end of the line and `/* ... *\/` comments, and the brackets `()`, `[]` and `{}`. A quote
 * inside a comment is not a quote, and a bracket inside a string is not a bracket.
 *
 * Positions are the first wrong character: `line` and `column` are 1-based and count code points, `offset` is the UTF-16
 * index (the `detail.offset` of `E_COERCE`). Only a line feed ends a line, as in the engine.
 */

/** The longest clause in code points (RELIX.md section 2.3; the recipe validator's `maxExtChars`). */
export const MAX_EXPR_CHARS = 4096;

export type ShapeResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      /** Plain text; show it with `textContent`. */
      readonly message: string;
      /** 1-based, in code points. */
      readonly line: number;
      readonly column: number;
      /** UTF-16 offset of the first wrong character (the `detail.offset` of `E_COERCE`). */
      readonly offset: number;
    };

/** A place in the text, as the scan knows it. */
interface Spot {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

const CLOSE: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };

/** The line and column (1-based, code points) of the code point that starts at a UTF-16 offset. */
function positionOf(text: string, offset: number): Spot {
  let line = 1;
  let column = 1;
  for (let i = 0; i < offset;) {
    const cp = text.codePointAt(i) ?? 0;
    i += cp > 0xffff ? 2 : 1;
    if (cp === 10) {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return { offset, line, column };
}

/** The UTF-16 offset of the code point after the first `limit` ones, or -1 when the text holds no more than `limit`. */
function offsetPastCodePoints(text: string, limit: number): number {
  let n = 0;
  for (let i = 0; i < text.length;) {
    if (n === limit) return i;
    const c = text.charCodeAt(i);
    i += c >= 0xd800 && c <= 0xdbff && i + 1 < text.length ? 2 : 1;
    n++;
  }
  return -1;
}

function fail(spot: Spot, message: string): ShapeResult {
  return { ok: false, message, line: spot.line, column: spot.column, offset: spot.offset };
}

const describe = (s: Spot): string => `line ${s.line}, column ${s.column}`;

/** Whether the clause passes the tier-1 check. */
export function checkShape(text: string): ShapeResult {
  // A text of at most 4096 code points is at most 8192 code units, so the count only runs on a text that may be over.
  if (text.length > MAX_EXPR_CHARS) {
    const over = offsetPastCodePoints(text, MAX_EXPR_CHARS);
    if (over >= 0) {
      return fail(
        positionOf(text, over),
        `an expression is at most ${MAX_EXPR_CHARS} characters long`,
      );
    }
  }

  const open: { ch: string; at: Spot }[] = [];
  /** The quote or backtick that opened the string or name the scan is in. */
  let quote: { ch: string; at: Spot } | null = null;
  let lineComment = false;
  let blockComment: Spot | null = null;
  let tokens = 0;
  let line = 1;
  let column = 1;

  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i) as number;
    const width = cp > 0xffff ? 2 : 1;
    const ch = text[i] as string;
    const here: Spot = { offset: i, line, column };
    const next = text[i + 1];
    let step = width;

    if (cp === 0) return fail(here, "an expression holds no NUL character");

    if (lineComment) {
      if (cp === 10) lineComment = false;
    } else if (blockComment !== null) {
      if (ch === "*" && next === "/") {
        blockComment = null;
        step = 2;
        column++;
      }
    } else if (quote !== null) {
      if (cp === 10 && quote.ch === "`") {
        return fail(quote.at, "a ` is not closed before the end of its line");
      }
      if (ch === quote.ch) {
        // A doubled quote is one quote, inside the string or the name.
        if (next === quote.ch) {
          step = 2;
          column++;
        } else {
          quote = null;
        }
      } else if (ch === "\\" && quote.ch !== "`" && i + 1 < text.length) {
        // The escaped character is taken whole, whatever it is.
        const escaped = text.codePointAt(i + 1) as number;
        step = 1 + (escaped > 0xffff ? 2 : 1);
        if (escaped === 10) {
          line++;
          column = 0;
        } else {
          column++;
        }
      }
    } else if (ch === "-" && next === "-") {
      lineComment = true;
      step = 2;
      column++;
    } else if (ch === "/" && next === "*") {
      blockComment = here;
      step = 2;
      column++;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      quote = { ch, at: here };
      tokens++;
    } else if (ch === ";") {
      return fail(here, "a clause has no ';': a statement separator belongs outside it");
    } else if (ch === "(" || ch === "[" || ch === "{") {
      open.push({ ch, at: here });
      tokens++;
    } else if (ch in CLOSE) {
      const top = open.pop();
      if (top === undefined) return fail(here, `'${ch}' closes nothing`);
      if (top.ch !== CLOSE[ch]) {
        return fail(here, `'${ch}' does not match the '${top.ch}' opened at ${describe(top.at)}`);
      }
      tokens++;
    } else if (cp !== 32 && (cp < 9 || cp > 13) && cp !== 0xa0 && cp !== 0xfeff) {
      tokens++;
    }

    if (cp === 10) {
      line++;
      column = 1;
    } else {
      column++;
    }
    i += step;
  }

  if (quote !== null) {
    return fail(quote.at, `a ${quote.ch} is not closed`);
  }
  if (blockComment !== null) return fail(blockComment, "a /* comment is not closed");
  const unclosed = open.pop();
  if (unclosed !== undefined) return fail(unclosed.at, `'${unclosed.ch}' is not closed`);
  if (tokens === 0) {
    return fail(
      { offset: 0, line: 1, column: 1 },
      text.trim() === "" ? "an expression is empty" : "an expression is only a comment",
    );
  }
  return { ok: true };
}
