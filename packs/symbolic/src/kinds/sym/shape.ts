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
 * The tier-1 check of an `ext{sym}` parameter (MATH.md section 9; UI-TOOLKIT.md section 3.2), the parser module that the
 * page and the worker share. It imports nothing (`parser-imports`) and makes one pass to split the text and one to read
 * it, both without recursion. It follows the tokens and the syntax of `kernel/parse.ts` and checks nothing about what
 * names, numbers and units mean: that is the kind's `fromText`, asked in the worker (tier 2). It must never refuse a text
 * that `fromText` accepts, so whatever it is not sure of passes.
 *
 * Positions are 1-based `line` and `column` in code points; only a line feed ends a line.
 */

export type ShapeResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      readonly line: number;
      readonly column: number;
    };

/** The 1-based line and column, in code points, of a UTF-16 offset. */
export function positionAt(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    const cp = text.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    if (cp === 10) {
      line++;
      column = 1;
    } else column++;
  }
  return { line, column };
}

/** ASCII white space: tab to carriage return, and the space. */
const isSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13);

/**
 * The text with any vertical tab or form feed of its leading and trailing white space made a space. The parser skips
 * tab, line feed, carriage return and space only; the text ops trim all ASCII white space, and `fromText` matches them.
 * The length does not change, so offsets stay true.
 */
export function spaceEnds(text: string): string {
  let from = 0;
  while (from < text.length && isSpace(text.charCodeAt(from))) from++;
  let to = text.length;
  while (to > from && isSpace(text.charCodeAt(to - 1))) to--;
  const blank = (s: string): string => s.replace(/[\v\f]/g, " ");
  return blank(text.slice(0, from)) + text.slice(from, to) + blank(text.slice(to));
}

/** `v` is a number or a quantity, `n` a name; a comparison is its first character, `==` itself, and any other token its character. */
interface Tok {
  readonly t: string;
  readonly at: number;
  readonly end: number;
}

interface Fail {
  readonly message: string;
  readonly at: number;
}

const PRODUCT = "Write * for a product, such as 2*x.";
const NAME_START = /[\p{L}_]/u;
const NAME_PART = /[\p{L}\p{N}_]/u;
const HIDDEN = /[\p{C}\p{Z}]/u;
/** Past this the parser refuses the text for its length, which tier 2 says. */
const MAX_UNITS = 65_536;

const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/** The code point at `i` as a string, "" past the end. */
const charAt = (text: string, i: number): string => {
  const cp = text.codePointAt(i);
  return cp === undefined ? "" : String.fromCodePoint(cp);
};

function digitsFrom(text: string, i: number): number {
  while (isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the number that starts at `i`. */
function numberEnd(text: string, i: number): number {
  let j = digitsFrom(text, i);
  if (text[j] === "." && isDigit(text.charCodeAt(j + 1))) j = digitsFrom(text, j + 1);
  if (text[j] === "e" || text[j] === "E") {
    const k = text[j + 1] === "+" || text[j + 1] === "-" ? j + 2 : j + 1;
    if (isDigit(text.charCodeAt(k))) j = digitsFrom(text, k);
  }
  return j;
}

function badCharacter(text: string, at: number): Fail {
  const c = charAt(text, at);
  if (c === "[") return { message: "Write a unit right after its number, such as 2[m].", at };
  if (c === "]") return { message: "This ] has no [ before it.", at };
  if (c === ".") return { message: "Write a digit on both sides of the point, such as 0.5.", at };
  const shown = HIDDEN.test(c)
    ? `U+${(c.codePointAt(0) as number).toString(16).toUpperCase().padStart(4, "0")}`
    : c;
  return { message: `Take out ${shown}: it is not part of an expression.`, at };
}

/** The tokens of the text, a quantity being one value, or the first thing that is no token. */
function split(text: string): Tok[] | Fail {
  const toks: Tok[] = [];
  const open: number[] = [];
  const unclosed = (at: number): Fail => ({ message: "This [ is not closed. Add ].", at });
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (isSpace(c)) {
      i++;
      continue;
    }
    const at = i;
    let t = text[i] as string;
    if (isDigit(c)) {
      t = "v";
      i = numberEnd(text, i);
      if (text[i] === "[") {
        const close = text.indexOf("]", i + 1);
        if (close < 0) return unclosed(i);
        i = close + 1;
      }
    } else if (NAME_START.test(charAt(text, t === "?" ? i + 1 : i))) {
      i += t === "?" ? 1 : 0;
      t = "n";
      do i += charAt(text, i).length;
      while (NAME_PART.test(charAt(text, i)));
    } else if (text.startsWith("==", i)) {
      t = "==";
      i += 2;
    } else if ("()+-*/^,=|".includes(t)) {
      i++;
      if (t === "(") open.push(toks.length);
      if (t === ")") {
        const from = open.pop();
        // `( complex )[unit]` is a quantity, whatever stands inside it
        if (from !== undefined && text[i] === "[" && toks[from - 1]?.t !== "n") {
          const close = text.indexOf("]", i + 1);
          if (close < 0) return unclosed(i);
          const start = (toks[from] as Tok).at;
          toks.length = from;
          i = close + 1;
          toks.push({ t: "v", at: start, end: i });
          continue;
        }
      }
    } else if (t === "<" || t === ">" || t === "!") {
      const two = text.slice(i, i + 2);
      if (two === "!=")
        return { message: "Write <> for not equal, or a space between ! and =.", at };
      i += ["<=", ">=", "<>"].includes(two) ? 2 : 1;
    } else return badCharacter(text, at);
    toks.push({ t, at, end: i });
  }
  return toks;
}

/** The first syntax error of the tokens, if there is one. */
function read(text: string, toks: readonly Tok[]): Fail | undefined {
  if (toks.length === 0) return { message: "Type an expression, such as x^2+1.", at: 0 };
  /** The open brackets, innermost last. */
  const open: { readonly call: boolean; readonly at: number }[] = [];
  let operand = true;
  let equals = false;
  /** The number of brackets open at each comparison not yet ended by a bracket, a comma or an equals sign. */
  const compared: number[] = [];
  const ended = (): void => {
    while ((compared[compared.length - 1] ?? -1) >= open.length) compared.pop();
  };
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i] as Tok;
    const { t, at } = tok;
    const word = t === "v" || t === "n";
    if (operand) {
      const next = toks[i + 1];
      if (t === "n" && next?.t === "(" && next.at === tok.end) {
        open.push({ call: true, at });
        i++;
      } else if (word) operand = false;
      else if (t === "(") open.push({ call: false, at });
      else if (t === ")" && toks[i - 1]?.t === "(") {
        if (open.pop()?.call !== true) return { message: "Write something between ( and ).", at };
        operand = false;
      } else if (t !== "-") {
        return t === ")" && open.length === 0
          ? { message: "This ) has no ( before it.", at }
          : { message: `Add a number or a name before ${t}.`, at };
      }
    } else if (word || t === "(") {
      const spaced = t === "(" && toks[i - 1]?.t === "n";
      return {
        message: spaced ? `${PRODUCT} A function takes ( right after its name: sin(x).` : PRODUCT,
        at,
      };
    } else if (t === "!") {
      // a factorial ends the number before it
    } else if (t === "<" || t === ">" || t === "==") {
      if (compared[compared.length - 1] === open.length)
        return { message: "Compare two numbers at a time.", at };
      compared.push(open.length);
      operand = true;
    } else if (t === ")") {
      ended();
      if (open.pop() === undefined) return { message: "This ) has no ( before it.", at };
    } else if (t === ",") {
      if (open[open.length - 1]?.call !== true)
        return { message: "Use , only between the arguments of a function: atan2(1, 2).", at };
      ended();
      operand = true;
    } else if (t === "=") {
      if (equals || open.length > 0)
        return {
          message: `Write = only once, and outside all brackets.${equals ? "" : " Two numbers are compared with ==."}`,
          at,
        };
      ended();
      equals = true;
      operand = true;
    } else if (t === "|") {
      return { message: "Take out the | and what follows it.", at };
    } else operand = true;
  }
  if (operand) {
    const last = toks[toks.length - 1] as Tok;
    const after = text.slice(last.at, last.end);
    return { message: `Add a number or a name after ${after}.`, at: text.length };
  }
  const bracket = open[open.length - 1];
  return bracket === undefined
    ? undefined
    : { message: "This ( is not closed. Add ).", at: bracket.at };
}

export function checkShape(text: string): ShapeResult {
  if (text.length > MAX_UNITS) return { ok: true };
  const toks = split(text);
  const fail = Array.isArray(toks) ? read(text, toks) : toks;
  if (fail === undefined) return { ok: true };
  return { ok: false, message: fail.message, ...positionAt(text, fail.at) };
}
