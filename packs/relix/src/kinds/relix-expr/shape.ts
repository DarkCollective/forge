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
 * share. It imports nothing (`parser-imports`, T20). It does not parse Relix: that is the engine's job (tier 2). It checks
 * what any clause must satisfy before the engine is asked: the text is not empty, is at most `MAX_EXPR_CHARS` code points
 * long, holds no NUL, and its quotes and brackets are balanced.
 *
 * Quotes are `'...'` and `"..."` (a backslash escapes the next character; a doubled quote is two quotes in a row, which
 * balance) and the backtick of a delimited identifier. Brackets are `()`, `[]` and `{}`.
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

const CLOSE: Readonly<Record<string, string>> = { ")": "(", "]": "[", "}": "{" };
const OPENERS = "([{";
const QUOTES = "'\"`";

/** The line and column (1-based, code points) of a UTF-16 offset. */
function positionOf(text: string, offset: number): { line: number; column: number } {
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
  return { line, column };
}

function countCodePoints(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    // A high surrogate followed by a low one is one code point.
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

function fail(text: string, offset: number, message: string): ShapeResult {
  const { line, column } = positionOf(text, offset);
  return { ok: false, message, line, column, offset };
}

/** Whether the clause passes the tier-1 check. */
export function checkShape(text: string): ShapeResult {
  if (text.trim() === "") return fail(text, 0, "an expression is empty");
  // A text of at most 4096 code points is at most 8192 code units, so the count only runs on a text that is not obviously over.
  const overlong =
    text.length > 2 * MAX_EXPR_CHARS ||
    (text.length > MAX_EXPR_CHARS && countCodePoints(text) > MAX_EXPR_CHARS);
  if (overlong) {
    return fail(text, 0, `an expression is at most ${MAX_EXPR_CHARS} characters long`);
  }
  const nul = text.indexOf("\u0000");
  if (nul >= 0) return fail(text, nul, "an expression holds no NUL character");

  const open: { ch: string; at: number }[] = [];
  let quote: { ch: string; at: number } | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote !== null) {
      if (ch === "\\" && quote.ch !== "`") i++;
      else if (ch === quote.ch) quote = null;
      continue;
    }
    if (QUOTES.includes(ch)) {
      quote = { ch, at: i };
    } else if (OPENERS.includes(ch)) {
      open.push({ ch, at: i });
    } else if (ch in CLOSE) {
      const top = open.pop();
      if (top === undefined) return fail(text, i, `'${ch}' closes nothing`);
      if (top.ch !== CLOSE[ch]) {
        return fail(text, i, `'${ch}' does not match the '${top.ch}' opened at offset ${top.at}`);
      }
    }
  }
  if (quote !== null) return fail(text, quote.at, `a ${quote.ch} is not closed`);
  const unclosed = open.pop();
  if (unclosed !== undefined) return fail(text, unclosed.at, `'${unclosed.ch}' is not closed`);
  return { ok: true };
}
