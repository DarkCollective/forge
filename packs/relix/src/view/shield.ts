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
 * The engine's `print` (the normal form View as Relix shows) writes two things back as text that it cannot read again:
 *
 *  - a name that holds a dot between backticks (a tab `people-100.csv`, a column `a.b`) is written as `` `people-100`.csv ``,
 *    which is a qualified name: relation `people-100`, then `.csv`;
 *  - the names of a rename clause lose their backticks, so `(\`User Id\` -> user)` is written `(User Id -> user)`, and
 *    the engine's own message is "Expected a new relation name or a rename list after 'ρ'".
 *
 * `run`, `decompose` and `schema` read the original text correctly, so only the text the pack asks `print` to normalise
 * is affected. This module hides those names from `print` and puts them back afterwards: each one is replaced by a plain
 * word that the printer writes as it is, and the word is replaced by the name, quoted as `ident` quotes it, in what the
 * engine printed. Every other backticked name is left alone, so the golden texts of the other recipes do not change.
 * Strings and `--` comments are skipped, so a backtick inside them is text.
 */
import { ident } from "../kinds/relation/print.js";

export interface Shield {
  /** The text with the names that the printer would damage replaced by plain words. */
  apply(text: string): string;
  /** The printed text with those words replaced by the names. */
  restore(printed: string): string;
}

const WORD = /[A-Za-z0-9_]/;

/** The index just after the string or quoted name that starts at `i` (a doubled quote is one quote of the text). */
function skipQuoted(text: string, i: number): number {
  const q = text[i] as string;
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === q) {
      if (text[j + 1] === q) j += 2;
      else return j + 1;
    } else j++;
  }
  return text.length;
}

/** The index of the `)` that closes the `(` at `open`, or -1. */
function closing(text: string, open: number): number {
  let depth = 0;
  let i = open;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === "'" || c === '"' || c === "`") {
      i = skipQuoted(text, i);
      continue;
    }
    if (c === "-" && text[i + 1] === "-") {
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
    i++;
  }
  return -1;
}

/** The end of the spec of the rename clause whose keyword ends at `from`: `(...)` or `E(...)`; -1 when it has none. */
function renameSpecEnd(text: string, from: number): number {
  let i = from;
  const blanks = (): void => {
    while (i < text.length && /\s/.test(text[i] as string)) i++;
  };
  blanks();
  if (text[i] === "E" && !WORD.test(text[i + 1] ?? " ")) {
    i++;
    blanks();
  }
  return text[i] === "(" ? closing(text, i) : -1;
}

export function createShield(whole: string): Shield {
  let prefix = "__fq";
  while (whole.includes(prefix)) prefix += "q";
  const names: string[] = [];
  const mint = (name: string): string => {
    names.push(name);
    return `${prefix}${names.length - 1}__`;
  };
  const pattern = new RegExp(`${prefix}(\\d+)__`, "g");
  return {
    apply(text) {
      let out = "";
      let specEnd = -1;
      let i = 0;
      while (i < text.length) {
        const c = text[i] as string;
        if (c === "-" && text[i + 1] === "-") {
          const nl = text.indexOf("\n", i);
          const end = nl < 0 ? text.length : nl;
          out += text.slice(i, end);
          i = end;
        } else if (c === "'" || c === '"') {
          const end = skipQuoted(text, i);
          out += text.slice(i, end);
          i = end;
        } else if (c === "`") {
          const end = skipQuoted(text, i);
          const raw = text.slice(i, end);
          const name = raw
            .slice(1, raw.endsWith("`") && raw.length > 1 ? -1 : undefined)
            .replace(/``/g, "`");
          out += name.includes(".") || i < specEnd ? mint(name) : raw;
          i = end;
        } else if (WORD.test(c)) {
          let end = i;
          while (end < text.length && WORD.test(text[end] as string)) end++;
          const word = text.slice(i, end);
          if (word.toUpperCase() === "RENAME")
            specEnd = Math.max(specEnd, renameSpecEnd(text, end));
          out += word;
          i = end;
        } else {
          if (c === "ρ") specEnd = Math.max(specEnd, renameSpecEnd(text, i + 1));
          out += c;
          i++;
        }
      }
      return out;
    },
    restore(printed) {
      return printed.replace(pattern, (m, n: string) => {
        const name = names[Number(n)];
        return name === undefined ? m : ident(name);
      });
    },
  };
}
