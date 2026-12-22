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
 * Exact rational arithmetic for the unit tables (MATH.md sections 6.2 and 7.3): a fraction in lowest terms with a
 * positive denominator, and the few operations resolving a unit needs (product, quotient, integer power). The qty pack
 * cannot import the bigint kernel of the math pack (a pack imports no other pack's source), so these few lines are its
 * own. The sizes are bounded by the caller (`MAX_FACTOR_BITS` in `kinds/unitlib/limits.ts`), never here.
 */

/** A fraction in lowest terms: `d >= 1`, `gcd(n, d) = 1`, `0` is `0/1`. */
export interface Rat {
  readonly n: bigint;
  readonly d: bigint;
}

export const ZERO: Rat = Object.freeze({ n: 0n, d: 1n });
export const ONE: Rat = Object.freeze({ n: 1n, d: 1n });

/** The greatest common divisor, never negative. */
export function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** The number of bits of `|x|`; 0 for 0. */
export function bitLength(x: bigint): number {
  const a = x < 0n ? -x : x;
  if (a === 0n) return 0;
  const hex = a.toString(16);
  return (hex.length - 1) * 4 + (32 - Math.clz32(Number.parseInt(hex[0] as string, 16)));
}

/** `n/d` in lowest terms; `d` must not be zero (the callers never pass one). */
export function rat(n: bigint, d: bigint = 1n): Rat {
  if (n === 0n) return ZERO;
  const g = gcd(n, d);
  const s = d < 0n ? -1n : 1n;
  return { n: (s * n) / g, d: (s * d) / g };
}

export const mul = (a: Rat, b: Rat): Rat => rat(a.n * b.n, a.d * b.d);

export const equal = (a: Rat, b: Rat): boolean => a.n === b.n && a.d === b.d;

/** The larger of the bit lengths of the two parts. */
export const bits = (a: Rat): number => Math.max(bitLength(a.n), bitLength(a.d));

/**
 * `a` to an integer power. `a` must not be zero when `e` is negative. The size of the result (`bits(a) * |e|` bits at
 * most) is the caller's to bound before calling.
 */
export function pow(a: Rat, e: number): Rat {
  if (e === 0) return ONE;
  const k = BigInt(Math.abs(e));
  const n = a.n ** k;
  const d = a.d ** k;
  return e > 0 ? { n, d } : rat(d, n);
}

/** `a / b`; `b` must not be zero. */
export const div = (a: Rat, b: Rat): Rat => rat(a.n * b.d, a.d * b.n);

/** `a - b`. */
export const sub = (a: Rat, b: Rat): Rat => rat(a.n * b.d - b.n * a.d, a.d * b.d);

/** Whether `a` is the integer 1. */
export const isOne = (a: Rat): boolean => a.n === 1n && a.d === 1n;
