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
 * The shared parser of the `demo-tally` kind (PACKS.md section 4.5, X0 R6). The worker's `fromText` and the page's
 * parameter helper both use this one module, so they cannot disagree about what a tally text is. It has no imports at
 * all: the generator refuses a parser that reaches outside its own directory (`parser-imports`).
 *
 * The text form is a list of `BB=N` entries separated by commas: `BB` is a byte value as two hex digits (either case is
 * read, lower case is written), `N` a count of at least 1 in decimal. The entries are written in ascending byte order,
 * each byte at most once, with no spaces. The empty text is the empty tally.
 */

/** One entry: a byte value (0 to 255) and how many times it was seen (1 or more). */
export type TallyEntry = readonly [byte: number, count: number];

/** The entries in ascending byte order, one per byte value. */
export type TallyCounts = readonly TallyEntry[];

export type TallyParse =
  | { readonly ok: true; readonly counts: TallyCounts }
  | {
      readonly ok: false;
      /** UTF-16 offset of the first character that is wrong, or the length of the text when it ends too early. */
      readonly offset: number;
      readonly message: string;
    };

/** The largest count of one byte: counts stay exact integers. */
export const MAX_COUNT = Number.MAX_SAFE_INTEGER;

const isHex = (c: number): boolean =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
const isDigit = (c: number): boolean => c >= 0x30 && c <= 0x39;
const describe = (text: string, at: number): string =>
  at >= text.length ? "the end of the text" : `'${text.charAt(at)}'`;

/** Reads the text form. Pure and linear; never throws. */
export function parseTally(text: string): TallyParse {
  const counts: [number, number][] = [];
  const bad = (offset: number, message: string): TallyParse => ({ ok: false, offset, message });
  if (text === "") return { ok: true, counts };
  let i = 0;
  let previous = -1;
  for (;;) {
    // the byte: two hex digits
    for (let k = 0; k < 2; k++) {
      if (i >= text.length || !isHex(text.charCodeAt(i))) {
        return bad(i, `expected a hex digit of the byte value, found ${describe(text, i)}`);
      }
      i++;
    }
    const digits = text.slice(i - 2, i);
    const byte = parseInt(digits, 16);
    if (byte <= previous) {
      return bad(
        i - 2,
        byte === previous
          ? `the byte ${digits} is listed twice`
          : `the bytes must be in ascending order, ${digits} is out of place`,
      );
    }
    previous = byte;
    // the equals sign
    if (text.charAt(i) !== "=") return bad(i, `expected '=', found ${describe(text, i)}`);
    i++;
    // the count: decimal digits, at least one
    const start = i;
    while (i < text.length && isDigit(text.charCodeAt(i))) i++;
    if (i === start) return bad(i, `expected a count, found ${describe(text, i)}`);
    const count = Number(text.slice(start, i));
    if (count < 1) return bad(start, "a count is at least 1");
    if (count > MAX_COUNT) return bad(start, "the count is too large");
    counts.push([byte, count]);
    if (i >= text.length) return { ok: true, counts };
    if (text.charAt(i) !== ",") {
      return bad(i, `expected ',' or the end of the text, found ${describe(text, i)}`);
    }
    i++;
  }
}

const HEX = "0123456789abcdef";

/** The canonical text of some counts, in the order given. */
export function formatTally(counts: TallyCounts): string {
  let out = "";
  for (const [byte, count] of counts) {
    out += `${out === "" ? "" : ","}${HEX.charAt(byte >> 4)}${HEX.charAt(byte & 15)}=${count}`;
  }
  return out;
}

/** The counts of the byte values in `data`. */
export function countBytes(data: Uint8Array): TallyCounts {
  const seen = new Array<number>(256).fill(0);
  for (const b of data) seen[b] = (seen[b] as number) + 1;
  const out: TallyEntry[] = [];
  seen.forEach((n, byte) => {
    if (n > 0) out.push([byte, n]);
  });
  return out;
}

/** The sum of two tallies. Throws a `RangeError` when a count would pass `MAX_COUNT`. */
export function addCounts(a: TallyCounts, b: TallyCounts): TallyCounts {
  const out: TallyEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const x = a[i];
    const y = b[j];
    if (x !== undefined && (y === undefined || x[0] < y[0])) {
      out.push(x);
      i++;
    } else if (y !== undefined && (x === undefined || y[0] < x[0])) {
      out.push(y);
      j++;
    } else if (x !== undefined && y !== undefined) {
      const sum = x[1] + y[1];
      if (sum > MAX_COUNT) throw new RangeError("a tally count is too large");
      out.push([x[0], sum]);
      i++;
      j++;
    }
  }
  return out;
}

/** Equality of two tallies. */
export function sameCounts(a: TallyCounts, b: TallyCounts): boolean {
  return (
    a.length === b.length &&
    a.every((e, i) => e[0] === (b[i] as TallyEntry)[0] && e[1] === (b[i] as TallyEntry)[1])
  );
}
