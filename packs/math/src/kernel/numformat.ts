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
// Numbers in a text written with fixed, scientific, engineering or a given count of significant digits. Pure.
// apps/web/src/console/number-format.ts is a copy, because core cannot import a pack; its test holds the two together.

export const NUMBER_STYLES = [
  "standard",
  "significant",
  "fixed",
  "scientific",
  "engineering",
] as const;
export type NumberStyle = (typeof NUMBER_STYLES)[number];

export interface NumberFormat {
  readonly style: NumberStyle;
  /** Significant digits for `significant`, else digits after the point; for `engineering`, after the first digit. */
  readonly digits: number;
}

export const MAX_NUMBER_DIGITS = 20;

export interface FormatOptions {
  /** Also whole numbers that stand alone, not only decimals and whole numbers with a unit. */
  readonly every?: boolean;
  /** The text shows values: what stands in quotes is data and stays, and a decimal stays recognisable as one. */
  readonly values?: boolean;
}

/** A positive number d.ddd * 10^exp as its digits; "" is zero. */
interface Digits {
  readonly digits: string;
  readonly exp: number;
}

const NUMBER = /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const PARTS = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

function read(token: string): Digits | undefined {
  const m = PARTS.exec(token);
  if (m === null) return undefined;
  const whole = m[1] ?? "";
  const all = whole + (m[2] ?? "");
  const digits = all.replace(/^0+/, "");
  const exp = Number(m[3] ?? 0) + whole.length - 1 - (all.length - digits.length);
  return Number.isSafeInteger(exp) ? { digits, exp } : undefined;
}

/** Rounded to `count` digits, a half away from zero, by the decimal as it is written. */
function round({ digits, exp }: Digits, count: number): Digits {
  if (count < 0 || digits === "") return { digits: "", exp: 0 };
  if (digits.length <= count) return { digits: digits.padEnd(count, "0"), exp };
  const kept = digits.slice(0, count);
  if (digits.charCodeAt(count) < 0x35) return { digits: kept, exp };
  const up = String(BigInt(kept === "" ? "0" : kept) + 1n).padStart(count, "0");
  // 9.99 rounds to 10.0, and 0.6 to no digits at all rounds to 1
  return up.length > count
    ? { digits: count === 0 ? up : up.slice(0, count), exp: exp + 1 }
    : { digits: up, exp };
}

/** The digits with the point after the first `whole` of them, which may be none or more than there are. */
function place(digits: string, whole: number): string {
  if (whole <= 0) return `0.${"0".repeat(-whole)}${digits}`;
  if (digits.length <= whole) return digits.padEnd(whole, "0");
  return `${digits.slice(0, whole)}.${digits.slice(whole)}`;
}

const trimZeros = (text: string): string =>
  text.includes(".") ? text.replace(/\.?0+$/, "") : text;

function scientific(x: Digits, digits: number): string {
  if (x.digits === "") return `${place("0".repeat(digits + 1), 1)}e0`;
  const r = round(x, digits + 1);
  return `${place(r.digits, 1)}e${r.exp}`;
}

function engineering(x: Digits, digits: number): string {
  if (x.digits === "") return `${place("0".repeat(digits + 1), 1)}e0`;
  const r = round(x, digits + 1);
  const shift = ((r.exp % 3) + 3) % 3;
  return `${place(r.digits, shift + 1)}e${r.exp - shift}`;
}

function fixed(x: Digits, digits: number): string {
  if (x.digits === "") return place("0".repeat(digits + 1), 1);
  // as many digits as end at the last place; a number too small to show there, or very large, is written with a power
  const r = round(x, x.exp + 1 + digits);
  if (r.digits === "" || r.exp > MAX_NUMBER_DIGITS) return scientific(x, digits);
  // a carry, as of 9.999, makes the number one digit longer
  return place(r.digits.padEnd(r.exp + 1 + digits, "0"), r.exp + 1);
}

function significant(x: Digits, digits: number): string {
  if (x.digits === "") return "0";
  const r = round(x, Math.max(1, digits));
  return r.exp < -7 || r.exp > MAX_NUMBER_DIGITS
    ? `${trimZeros(place(r.digits, 1))}e${r.exp}`
    : trimZeros(place(r.digits, r.exp + 1));
}

const WRITERS: Readonly<Record<NumberStyle, (x: Digits, digits: number) => string>> = {
  standard: () => "",
  significant,
  fixed,
  scientific,
  engineering,
};

/** The spans of the text in quotes, as `FL` writes a string; the quotes of an unfinished one run to the end. */
function quoted(text: string): (at: number) => boolean {
  const spans: [number, number][] = [];
  for (const m of text.matchAll(/"(?:[^"\\]|\\[\s\S])*(?:"|$)/g))
    spans.push([m.index, m.index + m[0].length]);
  let next = 0;
  return (at) => {
    while (next < spans.length && (spans[next]?.[1] ?? 0) <= at) next++;
    return (spans[next]?.[0] ?? Infinity) <= at;
  };
}

/**
 * The numbers of a text in another style. A number is a decimal, or a whole number with a unit, such as 1500[N*m];
 * `every` adds whole numbers that stand alone. Left as they are: a number that is part of a name, a version, a date, a
 * fraction or a power, and every line that starts with `#`.
 */
export function formatNumbers(
  text: string,
  format: NumberFormat,
  options: FormatOptions = {},
): string {
  if (format.style === "standard") return text;
  const write = WRITERS[format.style];
  const isQuoted = options.values === true ? quoted(text) : () => false;
  let lineEnd = -1;
  let remark = false;
  return text.replace(NUMBER, (token: string, at: number) => {
    if (at > lineEnd) {
      const start = text.lastIndexOf("\n", at) + 1;
      const end = text.indexOf("\n", at);
      lineEnd = end < 0 ? text.length : end;
      remark = /^[ \t]*#/.test(text.slice(start, at));
    }
    if (remark || isQuoted(at)) return token;
    const before = text[at - 1] ?? "";
    const after = text.slice(at + token.length, at + token.length + 2);
    if (/[\w.^]/.test(before) || (before === "-" && text[at - 2] === "^")) return token;
    // the i of a complex number may follow
    if (/^(?:\.\d|(?!i(?:\W|$))\w)/.test(after)) return token;
    const decimal = /[.eE]/.test(token);
    const unit = /^\[[^\W\d]/.test(after);
    if (!decimal) {
      if (!unit && options.every !== true) return token;
      if (/[/:]/.test(before) || /^[/:-]\d/.test(after)) return token;
      if (before === "-" && /\w/.test(text[at - 2] ?? "")) return token;
    }
    const x = read(token);
    if (x === undefined) return token;
    const out = write(x, format.digits);
    return options.values === true && decimal && !unit && !/[.e]/.test(out) ? `${out}.0` : out;
  });
}
