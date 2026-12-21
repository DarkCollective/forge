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

/*
 * The payload of the `rat` kind (MATH.md section 5.1) and its text form: a fraction in lowest terms, `d >= 1`,
 * `gcd(n, d) = 1`, with its byte size computed once at construction so that `sizeOf` is O(1) (LANGUAGE-0.3.md section
 * 4.2). Nothing here demotes: `ratPayload` always makes a `rat`, whatever the denominator; the demoting constructors
 * that methods use are in `value.ts`.
 */
import { DEFAULT_LIMITS, ForgeError } from "@forge/lang";
import { bitLength, normalise } from "../../kernel/bigint.js";

/** `n/d` in lowest terms with `d >= 1`; `bytes` is the conservative size `sizeOf` reports. */
export interface RatPayload {
  readonly n: bigint;
  readonly d: bigint;
  readonly bytes: number;
}

/** An `E_LIMIT_VALUE` for a part of more than `max` bits, in the shape of core's integer limit. */
export function partLimit(bits: number, max: number): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `fraction part of ${bits} bits exceeds maxIntBits ${max}`,
    detail: { limit: max, value: bits },
  });
}

/** Rejects a part of more than `max` bits (`E_LIMIT_VALUE`); the part itself is returned. */
export function checkPart(x: bigint, max: number): bigint {
  const bits = bitLength(x);
  if (bits > max) throw partLimit(bits, max);
  return x;
}

const byteLength = (x: bigint): number => Math.ceil(bitLength(x) / 8);

/** The payload of `n/d`, which must already be in lowest terms with `d >= 1` (not checked). Never demotes. */
export function ratPayload(n: bigint, d: bigint): RatPayload {
  // 32 bytes for the object and its two bigint headers, then the digits of each part.
  return Object.freeze({ n, d, bytes: 32 + byteLength(n) + byteLength(d) });
}

/**
 * The payload of `n/d` reduced to lowest terms, each part limited to `maxIntBits` bits after reduction. A zero `d`
 * is `E_DIV_ZERO`. Never demotes.
 */
export function ratPayloadOf(n: bigint, d: bigint, maxIntBits: number): RatPayload {
  const f = normalise(n, d);
  return ratPayload(checkPart(f.n, maxIntBits), checkPart(f.d, maxIntBits));
}

/** `toText` and the cut of a text that is too long (it ends in `...`). */
export function ratText(p: { readonly n: bigint; readonly d: bigint }, max: number): string {
  const t = p.d === 1n ? p.n.toString() : `${p.n}/${p.d}`;
  if (t.length <= max) return t;
  return max <= 3 ? t.slice(0, Math.max(0, max)) : `${t.slice(0, max - 3)}...`;
}

const coerce = (message: string, offset: number): ForgeError =>
  new ForgeError({ code: "E_COERCE", message, detail: { offset, kind: "rat" } });

/**
 * The payload a text names. The grammar is `-? digits ( "/" digits )?`: no sign but `-`, no sign on the denominator, no
 * space, no underscore, no decimal point. A non-reduced text is reduced (`4/2` is `2/1`) and a text with a
 * denominator of 1 stays a `rat` (the tag names the kind, MATH.md section 5.4: `rat"4/2"` is a `rat` with `d = 1`).
 * A zero denominator is `E_COERCE` at the offset of the denominator; a part of more than `maxIntBits` bits is
 * `E_LIMIT_VALUE`. Linear in the text apart from the bigint parse and the reduction.
 */
export function parseRat(text: string, maxIntBits: number = DEFAULT_LIMITS.maxIntBits): RatPayload {
  const m = /^(-?)([0-9]+)(?:\/([0-9]+))?$/.exec(text);
  if (m === null) {
    // The offset of the first character that no form allows.
    let i = 0;
    if (text[0] === "-") i = 1;
    const digitsStart = i;
    while (i < text.length && text.charCodeAt(i) >= 48 && text.charCodeAt(i) <= 57) i++;
    if (i === digitsStart) throw coerce("a fraction is digits, then optionally / and digits", i);
    if (i < text.length && text[i] === "/") {
      const denStart = i + 1;
      let j = denStart;
      while (j < text.length && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++;
      if (j === denStart) throw coerce("the denominator of a fraction needs digits", j);
      throw coerce("unexpected character in a fraction", j);
    }
    throw coerce("unexpected character in a fraction", i);
  }
  const sign = m[1] as string;
  const num = m[2] as string;
  const den = m[3];
  // 19729 digits are 65536 bits; refuse a longer digit run before the bigint parse, whatever the limit is.
  const cap = Math.ceil(maxIntBits * 0.30103) + 2;
  if (num.replace(/^0+/, "").length > cap) throw partLimit(maxIntBits + 1, maxIntBits);
  if (den !== undefined && den.replace(/^0+/, "").length > cap) {
    throw partLimit(maxIntBits + 1, maxIntBits);
  }
  const n = BigInt(num);
  const d = den === undefined ? 1n : BigInt(den);
  if (d === 0n) throw coerce("the denominator of a fraction is zero", text.indexOf("/") + 1);
  return ratPayloadOf(sign === "-" ? -n : n, d, maxIntBits);
}
