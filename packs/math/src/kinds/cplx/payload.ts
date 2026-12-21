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
 * The payload of the `cplx` kind (MATH.md section 5.1) and its text form.
 *
 * Invariants, kept by every constructor in this pack: each part is a plain `int`, a `num`, or a `rat` whose denominator
 * is above 1 (a part is always demoted), and the two parts are of one family: both exact (`int` or `rat`) or both `num`
 * (MATH.md section 5.5: a `num` part makes both parts `num`). The byte size is computed once so that `sizeOf` is O(1).
 *
 * Text form (also `fromText` and the literal `cplx"..."`): `re`, `re+imi`, `re-imi`, `imi` or `-imi`, where each part
 * is `digits`, `digits/digits` (exact) or a decimal with a point or an exponent, `1.5`, `2e-3` (a `num`); a coefficient
 * of exactly `1` may be left out (`i`, `-i`, `3+i`). The real part comes first (`4i+3` is not accepted), there is no
 * space, no `+` in front of the first part, and no `j`. A `num` part is always written with a `.` or an exponent so that
 * the text keeps the family (`2.0`, never `2`). The zero imaginary part and a zero real part beside an imaginary one are
 * left out (`3`, `2i`) only when they are exact zeros or a positive `num` zero; `-0.0` is written.
 */
import { DEFAULT_LIMITS, ForgeError, ext, int } from "@forge/lang";
import type { Value } from "@forge/lang";
import { bitLength, fractionToNumber } from "../../kernel/bigint.js";
import { parseRat } from "../rat/payload.js";
import type { RatPayload } from "../rat/payload.js";

export interface CplxPayload {
  readonly re: Value;
  readonly im: Value;
  readonly bytes: number;
}

/** The bytes a part holds, conservatively. */
function partBytes(v: Value): number {
  if (v.tag === "num") return 8;
  if (v.tag === "int") return 8 + Math.ceil(bitLength(BigInt(v.v)) / 8);
  return (v.v as RatPayload).bytes;
}

/** The payload of two parts that already satisfy the invariants (not checked). */
export function cplxPayload(re: Value, im: Value): CplxPayload {
  return Object.freeze({ re, im, bytes: 32 + partBytes(re) + partBytes(im) });
}

/** The exact zero of an `int` part. */
export const isExactZero = (v: Value): boolean => v.tag === "int" && BigInt(v.v) === 0n;
/** The positive zero of a `num` part. */
const isPlusZeroNum = (v: Value): boolean => v.tag === "num" && Object.is(v.v, 0);
/** Exact zero, or `+0` of a `num`: what a real number's imaginary part is, and what demotion drops (MATH.md section 5.4). */
export const isPlusZero = (v: Value): boolean => isExactZero(v) || isPlusZeroNum(v);

// ---------------------------------------------------------------------------------------------
// Text out
// ---------------------------------------------------------------------------------------------

function numText(x: number): string {
  const s = String(Math.abs(x));
  return /[.eE]/.test(s) ? s : `${s}.0`;
}

/** The sign and the digits of a part's magnitude. */
function signAndMagnitude(v: Value): { neg: boolean; mag: string; one: boolean } {
  if (v.tag === "num") {
    const neg = v.v < 0 || Object.is(v.v, -0);
    return { neg, mag: numText(v.v), one: false };
  }
  if (v.tag === "int") {
    const n = BigInt(v.v);
    return { neg: n < 0n, mag: (n < 0n ? -n : n).toString(), one: n === 1n || n === -1n };
  }
  const p = v.v as RatPayload;
  return { neg: p.n < 0n, mag: `${p.n < 0n ? -p.n : p.n}/${p.d}`, one: false };
}

/** The text of the payload, at most `max` code units, a cut text ending in `...`. */
export function cplxText(p: { readonly re: Value; readonly im: Value }, max: number): string {
  const imOmitted = isPlusZero(p.im);
  const reOmitted = isPlusZero(p.re) && !imOmitted;
  let t = "";
  if (!reOmitted) {
    const r = signAndMagnitude(p.re);
    t += (r.neg ? "-" : "") + r.mag;
  }
  if (!imOmitted) {
    const m = signAndMagnitude(p.im);
    t += m.neg ? "-" : reOmitted ? "" : "+";
    t += m.one ? "i" : `${m.mag}i`;
  }
  if (t.length <= max) return t;
  return max <= 3 ? t.slice(0, Math.max(0, max)) : `${t.slice(0, max - 3)}...`;
}

// ---------------------------------------------------------------------------------------------
// Text in
// ---------------------------------------------------------------------------------------------

const coerce = (message: string, offset: number): ForgeError =>
  new ForgeError({ code: "E_COERCE", message, detail: { offset, kind: "cplx" } });

/** One part as read: exact (a fraction payload) or a double. */
type Raw = { readonly exact: RatPayload } | { readonly x: number };

const MAGNITUDE = /[0-9]+(?:\/[0-9]+|(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;

/** The end offset of the magnitude that starts at `at`, or -1 when none does. */
function scanMagnitude(text: string, at: number): number {
  MAGNITUDE.lastIndex = at;
  const m = MAGNITUDE.exec(text);
  return m === null ? -1 : at + m[0].length;
}

function rawPart(text: string, start: number, end: number, neg: boolean, maxBits: number): Raw {
  const body = text.slice(start, end);
  if (/[.eE]/.test(body)) {
    const x = Number(body);
    if (!Number.isFinite(x)) throw coerce("a number part is too large", start);
    return { x: neg ? -x : x };
  }
  try {
    return { exact: parseRat(neg ? `-${body}` : body, maxBits) };
  } catch (e) {
    if (e instanceof ForgeError && e.code === "E_COERCE") {
      const o = (e.detail as { offset?: number } | undefined)?.offset ?? 0;
      throw coerce(e.message, start - (neg ? 1 : 0) + o);
    }
    throw e;
  }
}

const ONE: Raw = { exact: { n: 1n, d: 1n, bytes: 0 } };

/**
 * The payload a text names (grammar in the file comment). The result is not demoted: `cplx"3+0i"` is a `cplx`. A part
 * of more than `maxIntBits` bits is `E_LIMIT_VALUE`, a malformed text `E_COERCE` at the offset of the first character no
 * form allows. Linear in the text.
 */
export function parseCplx(
  text: string,
  maxIntBits: number = DEFAULT_LIMITS.maxIntBits,
): CplxPayload {
  if (text.length === 0)
    throw coerce("a complex number is a real part, an imaginary part, or both", 0);
  let i = 0;
  let neg = false;
  if (text[0] === "-") {
    neg = true;
    i = 1;
  }
  const bad = (at: number): ForgeError =>
    coerce(
      at >= text.length
        ? "the text of a complex number ends too early"
        : "unexpected character in a complex number",
      at,
    );
  const first = scanMagnitude(text, i);
  let re: Raw | undefined;
  let im: Raw | undefined;
  if (first < 0) {
    // `i` or `-i`: the imaginary unit alone.
    if (text[i] !== "i") throw bad(i);
    im = neg ? negate(ONE) : ONE;
    if (i + 1 !== text.length) throw bad(i + 1);
  } else if (text[first] === "i") {
    im = rawPart(text, i, first, neg, maxIntBits);
    if (first + 1 !== text.length) throw bad(first + 1);
  } else {
    re = rawPart(text, i, first, neg, maxIntBits);
    if (first < text.length) {
      const sign = text[first];
      if (sign !== "+" && sign !== "-") throw bad(first);
      const start = first + 1;
      const end = scanMagnitude(text, start);
      if (end < 0) {
        if (text[start] !== "i") throw bad(start);
        im = sign === "-" ? negate(ONE) : ONE;
        if (start + 1 !== text.length) throw bad(start + 1);
      } else {
        if (text[end] !== "i") throw bad(end);
        im = rawPart(text, start, end, sign === "-", maxIntBits);
        if (end + 1 !== text.length) throw bad(end + 1);
      }
    }
  }
  return fromRaw(
    re ?? { exact: { n: 0n, d: 1n, bytes: 0 } },
    im ?? { exact: { n: 0n, d: 1n, bytes: 0 } },
    maxIntBits,
  );
}

const negate = (r: Raw): Raw =>
  "exact" in r ? { exact: { n: -r.exact.n, d: r.exact.d, bytes: 0 } } : { x: -r.x };

/** A double for a part; a fraction beyond the largest double is `E_COERCE`. */
function rawToNumber(r: Raw): number {
  if ("x" in r) return r.x;
  try {
    return fractionToNumber(r.exact.n, r.exact.d);
  } catch {
    throw coerce("a part is too large to mix with a decimal part", 0);
  }
}

function fromRaw(re: Raw, im: Raw, maxIntBits: number): CplxPayload {
  if ("x" in re || "x" in im) {
    return cplxPayload({ tag: "num", v: rawToNumber(re) }, { tag: "num", v: rawToNumber(im) });
  }
  const part = (r: { exact: RatPayload }): Value => {
    const p = r.exact;
    return p.d === 1n ? int(p.n, maxIntBits) : ext("rat", p);
  };
  return cplxPayload(part(re as { exact: RatPayload }), part(im as { exact: RatPayload }));
}
