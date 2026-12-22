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
 * Numbers in a unit library: exact rationals, read and written without any floating point.
 *
 *   number = [ "+" | "-" ] ( digits [ "." digits ] [ ("e" | "E") [ "+" | "-" ] digits ]  |  digits "/" digits )
 *
 * `201.168`, `0.3048`, `1e30`, `1.5e-27`, `1852/3600`, `5`. A decimal is read exactly (`201.168` is 25146/125, not a
 * double). The mantissa has at most `MAX_DIGITS` digits, the exponent at most `MAX_EXP10` in magnitude, each part of a
 * fraction at most `MAX_DIGITS` digits, and a denominator is not zero.
 *
 * The canonical text of a number is its shortest exact form: an integer or a decimal when the value has a finite
 * decimal expansion (`0.3048`, `1000`), the form `d.ddde<exp>` when that is longer than `MAX_PLAIN` characters
 * (`1e30` is `1e30`, `10^-27` is `1e-27`), and `n/d` in lowest terms when the value has no finite expansion
 * (`463/900`). Reading the canonical text gives the same value back.
 */
import { rat } from "../../kernel/rational.js";
import type { Rat } from "../../kernel/rational.js";
import { MAX_DIGITS, MAX_EXP10 } from "./limits.js";
import { coerce, limit } from "./types.js";

/** The longest plain (non-exponent) canonical text of a number. */
const MAX_PLAIN = 24;

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";

function digitsFrom(text: string, i: number, end: number): number {
  let j = i;
  while (j < end && isDigit(text[j])) j++;
  return j;
}

/**
 * Reads a number from `text[i..end)`; returns the value and the index after it. `E_COERCE` at the first wrong
 * character, `E_LIMIT_VALUE` for a number that is well formed but too long.
 */
export function readNumber(
  text: string,
  i: number,
  end: number,
): { readonly value: Rat; readonly end: number } {
  let p = i;
  let neg = false;
  if (text[p] === "+" || text[p] === "-") {
    neg = text[p] === "-";
    p++;
  }
  const intEnd = digitsFrom(text, p, end);
  if (intEnd === p) throw coerce("a number is expected", p);
  const intDigits = text.slice(p, intEnd);
  p = intEnd;
  if (text[p] === "/") {
    const dStart = p + 1;
    const dEnd = digitsFrom(text, dStart, end);
    if (dEnd === dStart) throw coerce("the denominator of a fraction is expected", dStart);
    if (intDigits.length > MAX_DIGITS)
      throw limit("numerator digits", MAX_DIGITS, intDigits.length);
    if (dEnd - dStart > MAX_DIGITS) throw limit("denominator digits", MAX_DIGITS, dEnd - dStart);
    const d = BigInt(text.slice(dStart, dEnd));
    if (d === 0n) throw coerce("the denominator of a fraction is not zero", dStart);
    const n = BigInt(intDigits);
    return { value: rat(neg ? -n : n, d), end: dEnd };
  }
  let fracDigits = "";
  if (text[p] === "." && isDigit(text[p + 1])) {
    const fEnd = digitsFrom(text, p + 1, end);
    fracDigits = text.slice(p + 1, fEnd);
    p = fEnd;
  } else if (text[p] === ".") {
    throw coerce("digits are expected after the decimal point", p + 1);
  }
  if (intDigits.length + fracDigits.length > MAX_DIGITS) {
    throw limit("digits", MAX_DIGITS, intDigits.length + fracDigits.length);
  }
  let exp = 0;
  if (text[p] === "e" || text[p] === "E") {
    let q = p + 1;
    let eneg = false;
    if (text[q] === "+" || text[q] === "-") {
      eneg = text[q] === "-";
      q++;
    }
    const eEnd = digitsFrom(text, q, end);
    if (eEnd === q) throw coerce("an exponent is expected after e", q);
    if (eEnd - q > 4) throw limit("exponent digits", 4, eEnd - q);
    exp = Number(text.slice(q, eEnd));
    if (exp > MAX_EXP10) throw limit("a decimal exponent", MAX_EXP10, exp);
    if (eneg) exp = -exp;
    p = eEnd;
  }
  const mant = BigInt(intDigits + fracDigits);
  const scale = exp - fracDigits.length;
  const n = neg ? -mant : mant;
  const value = scale >= 0 ? rat(n * 10n ** BigInt(scale)) : rat(n, 10n ** BigInt(-scale));
  return { value, end: p };
}

/** The canonical text of a number (see the file comment). */
export function numberText(r: Rat): string {
  if (r.n === 0n) return "0";
  const neg = r.n < 0n;
  const a = neg ? -r.n : r.n;
  const sign = neg ? "-" : "";
  let d = r.d;
  let k2 = 0;
  let k5 = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    k2++;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    k5++;
  }
  if (d !== 1n) return `${sign}${a}/${r.d}`;
  const k = Math.max(k2, k5);
  const digits = ((a * 10n ** BigInt(k)) / r.d).toString();
  let plain: string;
  if (k === 0) plain = digits;
  else {
    const padded = digits.padStart(k + 1, "0");
    plain = `${padded.slice(0, padded.length - k)}.${padded.slice(padded.length - k)}`;
  }
  if (plain.length <= MAX_PLAIN) return sign + plain;
  const trimmed = digits.replace(/0+$/, "");
  const e = digits.length - trimmed.length - k + trimmed.length - 1;
  const mant = trimmed.length > 1 ? `${trimmed[0]}.${trimmed.slice(1)}` : trimmed;
  return `${sign}${mant}e${e}`;
}
