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
 * Shared bigint helpers of the math kernel (MATH.md sections 5.1 and 5.5): gcd, fractions in lowest terms, and the
 * correctly rounded conversion of a fraction to a `num`. No dependency on the language except `ForgeError`.
 */
import { ForgeError } from "@forge/lang";

/** The greatest common divisor, always non-negative; `gcd(0, 0)` is 0. */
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
  // Hex digits give four bits each and avoid a loop of shifts over a long number.
  const hex = a.toString(16);
  return (hex.length - 1) * 4 + (32 - Math.clz32(Number.parseInt(hex[0] as string, 16)));
}

/** A fraction in lowest terms: `d >= 1` and `gcd(n, d) = 1` (`0/1` for zero). */
export interface Fraction {
  readonly n: bigint;
  readonly d: bigint;
}

/** `n/d` in lowest terms with a positive denominator. A zero `d` is `E_DIV_ZERO`. */
export function normalise(n: bigint, d: bigint): Fraction {
  if (d === 0n) {
    throw new ForgeError({
      code: "E_DIV_ZERO",
      message: "the denominator of a fraction is zero",
      detail: { reason: "zero denominator" },
    });
  }
  if (n === 0n) return { n: 0n, d: 1n };
  const g = gcd(n, d);
  let nn = n / g;
  let dd = d / g;
  if (dd < 0n) {
    nn = -nn;
    dd = -dd;
  }
  return { n: nn, d: dd };
}

const MANTISSA_BITS = 53; // significand bits of a double, hidden bit included
const MIN_QUANTUM = -1074; // the exponent of the smallest subnormal double (2^-1074)

const overflow = (): ForgeError =>
  new ForgeError({
    code: "E_RANGE",
    message: "the fraction is too large for a number",
    detail: { reason: "overflow" },
  });

/**
 * The double nearest to `n/d`, ties to even, computed with bigint arithmetic and never through `Number(n) / Number(d)`
 * (which rounds twice, and overflows to `Infinity` for a numerator or denominator beyond 2^1024 even when the quotient
 * is small). Subnormals are rounded at their own, coarser, quantum. A quotient that rounds to beyond the largest finite
 * double is `E_RANGE` (`detail.reason = "overflow"`). A quotient below half the smallest subnormal is zero; the sign
 * is kept (`-1/10^400` is `-0`, as IEEE division gives). `d` need not be in lowest terms; a zero `d` is `E_DIV_ZERO`.
 */
export function fractionToNumber(n: bigint, d: bigint): number {
  if (d === 0n) {
    throw new ForgeError({
      code: "E_DIV_ZERO",
      message: "the denominator of a fraction is zero",
      detail: { reason: "zero denominator" },
    });
  }
  const negative = n < 0n !== d < 0n;
  const a = n < 0n ? -n : n;
  const b = d < 0n ? -d : d;
  if (a === 0n) return 0;

  // k scales the quotient into [2^54, 2^56): at least 54 bits, so at least one bit and a sticky bit remain below the
  // 53 that are kept, however many are dropped.
  const k = 55 - (bitLength(a) - bitLength(b));
  const top = k >= 0 ? a << BigInt(k) : a;
  const bottom = k >= 0 ? b : b << BigInt(-k);
  const q = top / bottom;
  const inexact = top % bottom !== 0n;

  // value = (q + fraction) * 2^-k, and 2^e <= value < 2^(e+1) for e below.
  const e = bitLength(q) - 1 - k;
  if (e > 1023) throw overflow();
  if (e < MIN_QUANTUM - 2) return negative ? -0 : 0; // below a quarter of the smallest subnormal

  const quantum = Math.max(e - (MANTISSA_BITS - 1), MIN_QUANTUM); // the weight of the last kept bit, 2^quantum
  const drop = BigInt(k + quantum); // bits of q below the quantum; at least 2
  let m = q >> drop;
  const rest = q & ((1n << drop) - 1n);
  const half = 1n << (drop - 1n);
  if (rest > half || (rest === half && (inexact || (m & 1n) === 1n))) m += 1n;

  // m is at most 2^53, so Number(m) is exact, and scaling by a power of two is exact unless it overflows.
  const value = Number(m) * 2 ** quantum;
  if (!Number.isFinite(value)) throw overflow();
  return negative ? -value : value;
}
