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
 * The text form of a `unitlib` (MATH.md section 7.3), also `fromText`, the literal `unitlib"..."` and a pipeline
 * parameter. The text is lines:
 *
 *   # a comment, from # to the end of a line (also after an entry); blank lines are ignored
 *   [unit]                                   a section header: unit, prefix or const
 *   furlong = 201.168[m]                     unit:   symbol = number [ unit-expression ] [ attributes ]
 *   kn      = 1852/3600[m/s]
 *   degC    = 1[K] + 273.15                  an affine unit: an offset in coherent units, after the bracket
 *   L       = 1/1000[m^3] {prefix}           {prefix}: SI prefixes may be put before the symbol
 *   [prefix]
 *   k = 1000                                 prefix: symbol = number
 *   [const]
 *   c = 299792458[m/s]                       const:  symbol = number [ unit-expression ] [ attributes ]
 *   G = 6.6743e-11[m^3/(kg*s^2)] {year=2018, u=1.5e-15}
 *
 * Numbers and unit expressions are in `numbers.ts` and `expr.ts`. The symbol of an entry is a Unicode letter followed
 * by letters, digits and `_` (at most 32 code points); symbols are case sensitive. An entry must follow a section
 * header; a header may stand more than once. A unit and a prefix are positive; a constant may be zero or negative. An
 * attribute block has `prefix` (unit, not on an affine unit) or `year` (1000 to 2999) and `u` (a number, not negative)
 * for a constant, separated by commas or spaces. The same symbol twice in a section is one entry when the two lines
 * mean the same and `E_COERCE` (reason `conflict`) when they do not.
 *
 * Every error is `E_COERCE` with `detail.offset`, the UTF-16 offset in the whole text of the first wrong character
 * (for a definition that cannot be resolved, of the start of its line), except the caps of `limits.ts`
 * (`E_LIMIT_VALUE`). Linear in the text: the text is cut to `MAX_TEXT` before anything is read, and each line to
 * `MAX_LINE`.
 */
import { ForgeError } from "@forge/lang";
import { rat } from "../../kernel/rational.js";
import type { Rat } from "../../kernel/rational.js";
import { buildPayload, defText } from "./build.js";
import { readExpr } from "./expr.js";
import { MAX_ENTRIES, MAX_LINE, MAX_SECTIONS, MAX_SYMBOL, MAX_TEXT } from "./limits.js";
import { readNumber } from "./numbers.js";
import { coerce, limit } from "./types.js";
import type { ConstEntry, Def, PrefixEntry, Section, UnitEntry, UnitlibPayload } from "./types.js";

const SYMBOL = /[\p{L}][\p{L}0-9_]*/uy;
const SECTION_NAMES: readonly string[] = ["unit", "prefix", "const"];

export function parseUnitlib(text: string): UnitlibPayload {
  if (text.length > MAX_TEXT) {
    throw new ForgeError({
      code: "E_LIMIT_VALUE",
      message: `unit library text of ${text.length} code units exceeds the limit of ${MAX_TEXT}`,
      detail: { limit: MAX_TEXT, value: text.length, what: "text" },
    });
  }
  const units = new Map<string, UnitEntry>();
  const prefixes = new Map<string, PrefixEntry>();
  const consts = new Map<string, ConstEntry>();
  const offsets = new Map<string, number>();
  let section: Section | null = null;
  let sections = 0;
  let entries = 0;

  let lineStart = 0;
  while (lineStart <= text.length) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd < 0) lineEnd = text.length;
    let end = lineEnd;
    if (end > lineStart && text[end - 1] === "\r") end--;
    if (end - lineStart > MAX_LINE)
      throw limit("a line", MAX_LINE, end - lineStart, { offset: lineStart });
    line(lineStart, end);
    lineStart = lineEnd + 1;
  }
  return buildPayload([...units.values()], [...prefixes.values()], [...consts.values()], offsets);

  function line(start: number, end: number): void {
    let i = start;
    const skip = (): void => {
      while (i < end && (text[i] === " " || text[i] === "\t")) i++;
    };
    /** The rest of the line is blank or a comment. */
    const rest = (): void => {
      skip();
      if (i < end && text[i] !== "#") throw coerce("unexpected character after the entry", i);
    };
    skip();
    if (i >= end || text[i] === "#") return;

    if (text[i] === "[") {
      const close = text.indexOf("]", i);
      if (close < 0 || close >= end) throw coerce("a section header ends with ]", end);
      const name = text.slice(i + 1, close).trim();
      if (!SECTION_NAMES.includes(name)) {
        throw coerce("a section is [unit], [prefix] or [const]", i + 1);
      }
      sections++;
      if (sections > MAX_SECTIONS) throw limit("sections", MAX_SECTIONS, sections, { offset: i });
      section = name as Section;
      i = close + 1;
      rest();
      return;
    }

    // an entry
    if (section === null) throw coerce("an entry follows a section header such as [unit]", i);
    const symAt = i;
    SYMBOL.lastIndex = i;
    const m = SYMBOL.exec(text);
    if (m === null || m.index + m[0].length > end) throw coerce("a symbol is expected", i);
    const sym = m[0];
    if ([...sym].length > MAX_SYMBOL)
      throw limit("symbol length", MAX_SYMBOL, [...sym].length, { offset: i });
    i += sym.length;
    skip();
    if (text[i] !== "=") throw coerce("= is expected after the symbol", i);
    i++;
    skip();
    const numAt = i;
    const num = readNumber(text, i, end);
    i = num.end;
    entries++;
    if (entries > MAX_ENTRIES) throw limit("entries", MAX_ENTRIES, entries, { offset: symAt });
    skip();

    if (section === "prefix") {
      if (num.value.n <= 0n) throw coerce("a prefix is positive", numAt);
      if (text[i] === "[") throw coerce("a prefix has no unit", i);
      if (text[i] === "{") throw coerce("a prefix has no attributes", i);
      rest();
      const e: PrefixEntry = { sym, value: num.value };
      const old = prefixes.get(sym);
      if (old !== undefined && (old.value.n !== e.value.n || old.value.d !== e.value.d)) {
        throw coerce(`'${sym}' is defined twice with different values`, symAt, {
          reason: "conflict",
          symbol: sym,
        });
      }
      prefixes.set(sym, e);
      return;
    }

    if (text[i] !== "[") throw coerce("[ and a unit expression are expected", i);
    const expr = readExpr(text, i + 1, end, true);
    i = expr.end;
    if (text[i] !== "]") throw coerce("a closing ] is expected", i);
    i++;
    skip();
    let offset: Rat | null = null;
    if (section === "unit" && (text[i] === "+" || text[i] === "-")) {
      const neg = text[i] === "-";
      i++;
      skip();
      const o = readNumber(text, i, end);
      i = o.end;
      offset = neg ? rat(-o.value.n, o.value.d) : o.value;
      skip();
    }
    let prefix = false;
    let year: number | null = null;
    let u: Rat | null = null;
    if (text[i] === "{") {
      const close = text.indexOf("}", i);
      if (close < 0 || close >= end) throw coerce("an attribute block ends with }", end);
      const seen = new Set<string>();
      let p = i + 1;
      for (;;) {
        while (p < close && (text[p] === " " || text[p] === "\t" || text[p] === ",")) p++;
        if (p >= close) break;
        const key = /[a-z]+/y;
        key.lastIndex = p;
        const k = key.exec(text);
        if (k === null || k.index + k[0].length > close)
          throw coerce("an attribute name is expected", p);
        const name = k[0];
        if (seen.has(name)) throw coerce(`the attribute '${name}' is given twice`, p);
        seen.add(name);
        const nameAt = p;
        p += name.length;
        if (name === "prefix" && section === "unit") {
          prefix = true;
        } else if ((name === "year" || name === "u") && section === "const") {
          while (p < close && text[p] === " ") p++;
          if (text[p] !== "=") throw coerce(`= and a value are expected after '${name}'`, p);
          p++;
          while (p < close && text[p] === " ") p++;
          const v = readNumber(text, p, close);
          p = v.end;
          if (name === "year") {
            if (v.value.d !== 1n || v.value.n < 1000n || v.value.n > 2999n) {
              throw coerce("a year is a whole number from 1000 to 2999", v.end - 1);
            }
            year = Number(v.value.n);
          } else {
            if (v.value.n < 0n) throw coerce("an uncertainty is not negative", p - 1);
            u = v.value;
          }
        } else {
          throw coerce(`'${name}' is not an attribute of a ${section} entry`, nameAt);
        }
      }
      i = close + 1;
    }
    rest();

    const def: Def = { value: num.value, terms: expr.terms, offset };
    if (section === "unit") {
      if (num.value.n <= 0n) throw coerce("a unit factor is positive", numAt);
      if (offset !== null && prefix) throw coerce("an offset unit takes no prefix", symAt);
      const e: UnitEntry = { sym, def, prefix };
      const old = units.get(sym);
      if (old !== undefined && defText(old.def) !== defText(def)) {
        throw coerce(`'${sym}' is defined twice with different definitions`, symAt, {
          reason: "conflict",
          symbol: sym,
        });
      }
      units.set(sym, e);
      offsets.set(`unit:${sym}`, symAt);
    } else {
      const e: ConstEntry = { sym, def, year, u };
      const old = consts.get(sym);
      if (old !== undefined && defText(old.def) !== defText(def)) {
        throw coerce(`'${sym}' is defined twice with different definitions`, symAt, {
          reason: "conflict",
          symbol: sym,
        });
      }
      consts.set(sym, e);
      offsets.set(`const:${sym}`, symAt);
    }
  }
}
