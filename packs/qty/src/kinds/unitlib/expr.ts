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
 * Unit expressions (MATH.md section 7.3), the text inside `[...]` of a definition and the argument of a conversion:
 *
 *   expr   = factor { ( "*" | "/" ) factor }
 *   factor = atom [ "^" [ "+" | "-" ] digits ] | "(" expr ")" [ "^" [ "+" | "-" ] digits ]
 *   atom   = symbol | "@" name | "1"
 *   symbol = letter { letter | digit | "_" }          (a Unicode letter; at most 32 code points)
 *   name   = "L" | "M" | "T" | "I" | "Th" | "N" | "J" | "pi"
 *
 * `*` and `/` bind left to right, each to the one factor after it, so `kg*m/s^2` is kg m s^-2 and `m/s*kg` is m s^-1 kg;
 * a quotient of several units is written with parentheses, `J/(kg*K)`. `^` binds tighter than both, and an exponent
 * applies to the whole symbol after any prefix (`km^2` is (km)^2). `1` stands for no unit (`1/s`). White space is
 * allowed between tokens. The atoms `@L @M @T @I @Th @N @J` are the coherent SI units of the seven base dimensions
 * (metre, kilogram, second, ampere, kelvin, mole, candela), so a table can define the base units without any other
 * unit to refer to; `@pi` is the number pi (an irrational factor of the angle units, never evaluated).
 *
 * The value is a list of terms in canonical form: equal symbols merged, zero exponents dropped, sorted by code point.
 * Its text is the positive exponents joined by `*`, then each negative one after a `/` (`kg*m/s^2`, `1/s`, `1`).
 */
import { MAX_DEPTH, MAX_EXPONENT, MAX_SYMBOL, MAX_TERMS } from "./limits.js";
import { cmp, coerce, limit } from "./types.js";
import type { Term } from "./types.js";

const SYMBOL = /[\p{L}][\p{L}0-9_]*/uy;
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const ATOM_NAMES: ReadonlySet<string> = new Set(["L", "M", "T", "I", "Th", "N", "J", "pi"]);

/** Whether a name is a valid symbol (a unit, a prefix or a constant). */
export function isSymbol(s: string): boolean {
  SYMBOL.lastIndex = 0;
  const m = SYMBOL.exec(s);
  return m !== null && m[0] === s && [...s].length <= MAX_SYMBOL;
}

/** Whether a term symbol is an atom (`@L`, `@pi`) and not a unit symbol. */
export const isAtom = (sym: string): boolean => sym.startsWith("@");

export function canonicalTerms(m: ReadonlyMap<string, number>): Term[] {
  const out: Term[] = [];
  for (const [sym, exp] of m) if (exp !== 0) out.push({ sym, exp });
  return out.sort((a, b) => cmp(a.sym, b.sym));
}

/** The canonical text of terms: `kg*m/s^2`, `1/s`, `1`. */
export function termsText(terms: readonly Term[]): string {
  const part = (t: Term, e: number): string => (e === 1 ? t.sym : `${t.sym}^${e}`);
  const pos = terms.filter((t) => t.exp > 0).map((t) => part(t, t.exp));
  const neg = terms.filter((t) => t.exp < 0).map((t) => part(t, -t.exp));
  const head = pos.length > 0 ? pos.join("*") : "1";
  return neg.length > 0 ? `${head}/${neg.join("/")}` : head;
}

/**
 * Reads a unit expression from `text[i..end)` and stops at `end` or at a `]` that closes no parenthesis (`closing`
 * true) or, with `closing` false, reads to `end` and refuses anything left. Returns the canonical terms and the index
 * after the expression. `E_COERCE` at the offending character; `E_LIMIT_VALUE` past a cap.
 */
export function readExpr(
  text: string,
  start: number,
  end: number,
  closing: boolean,
): { readonly terms: Term[]; readonly end: number } {
  let i = start;
  const skip = (): void => {
    while (i < end && (text[i] === " " || text[i] === "\t")) i++;
  };

  const add = (into: Map<string, number>, sym: string, exp: number, at: number): void => {
    const sum = (into.get(sym) ?? 0) + exp;
    if (Math.abs(sum) > MAX_EXPONENT)
      throw limit("an exponent", MAX_EXPONENT, Math.abs(sum), { offset: at });
    if (sum === 0) into.delete(sym);
    else into.set(sym, sum);
    if (into.size > MAX_TERMS)
      throw limit("different symbols in a unit", MAX_TERMS, into.size, { offset: at });
  };

  const exponent = (): number => {
    skip();
    if (text[i] !== "^") return 1;
    i++;
    skip();
    let neg = false;
    if (text[i] === "+" || text[i] === "-") {
      neg = text[i] === "-";
      i++;
    }
    const s = i;
    while (i < end && isDigit(text[i])) i++;
    if (i === s) throw coerce("an integer exponent is expected after ^", s);
    if (i - s > 3)
      throw limit("an exponent", MAX_EXPONENT, Number(text.slice(s, i)), { offset: s });
    const e = Number(text.slice(s, i));
    if (e > MAX_EXPONENT) throw limit("an exponent", MAX_EXPONENT, e, { offset: s });
    return neg ? -e : e;
  };

  const expr = (depth: number): Map<string, number> => {
    if (depth > MAX_DEPTH) throw limit("parentheses nested", MAX_DEPTH, depth, { offset: i });
    const acc = new Map<string, number>();
    let sign = 1;
    for (;;) {
      skip();
      const at = i;
      const f = new Map<string, number>();
      if (text[i] === "(") {
        i++;
        const inner = expr(depth + 1);
        skip();
        if (text[i] !== ")") throw coerce("a closing ) is expected", i);
        i++;
        const e = exponent();
        for (const [s, x] of inner) add(f, s, x * e, at);
      } else if (text[i] === "@") {
        const m = /[A-Za-z]+/y;
        m.lastIndex = i + 1;
        const name = m.exec(text)?.[0] ?? "";
        if (!ATOM_NAMES.has(name))
          throw coerce("an atom is @L, @M, @T, @I, @Th, @N, @J or @pi", at);
        i += 1 + name.length;
        add(f, `@${name}`, exponent(), at);
      } else if (text[i] === "1" && !isDigit(text[i + 1])) {
        i++;
        exponent();
      } else {
        SYMBOL.lastIndex = i;
        const m = SYMBOL.exec(text);
        if (m === null) {
          throw coerce(
            i >= end ? "a unit expression ends too early" : "a unit symbol is expected",
            i,
          );
        }
        if ([...m[0]].length > MAX_SYMBOL)
          throw limit("symbol length", MAX_SYMBOL, [...m[0]].length, { offset: at });
        i += m[0].length;
        add(f, m[0], exponent(), at);
      }
      for (const [s, x] of f) add(acc, s, sign * x, at);
      skip();
      if (text[i] === "*" || text[i] === "/") {
        sign = text[i] === "*" ? 1 : -1;
        i++;
        continue;
      }
      return acc;
    }
  };

  const terms = expr(0);
  skip();
  if (!closing && i < end) {
    throw coerce(
      text[i] === ")" ? "a ) closes no (" : "unexpected character in a unit expression",
      i,
    );
  }
  return { terms: canonicalTerms(terms), end: i };
}
