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
 * The bigint helpers of the math kernel: gcd, fractions in lowest terms and the correctly rounded fraction to `num`
 * (MATH.md section 5.5). The rounding is checked against an independent oracle: the exact value of the result and of
 * its two neighbouring doubles are compared as fractions, so no floating-point division is trusted except for operands
 * below 2^53, where IEEE division is itself correctly rounded.
 */
import { ForgeError } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { createRng, forAll } from "../../test/helpers/rng.js";
import { bitLength, fractionToNumber, gcd, normalise } from "./bigint.js";

/** The exact value of a finite double as `[numerator, power-of-two denominator]`, from its bits. */
function exact(x: number): { n: bigint; d: bigint } {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  const neg = bits >> 63n === 1n;
  const e = Number((bits >> 52n) & 0x7ffn);
  const f = bits & ((1n << 52n) - 1n);
  const m = e === 0 ? f : f | (1n << 52n);
  const exp = (e === 0 ? 1 : e) - 1075; // value = m * 2^exp
  const n = neg ? -m : m;
  return exp >= 0 ? { n: n << BigInt(exp), d: 1n } : { n, d: 1n << BigInt(-exp) };
}

const nextUp = (x: number): number => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) + 1n); // x is non-negative here
  return view.getFloat64(0);
};

/** |n/d - x| compared with |n/d - y| as exact fractions: negative if x is nearer. */
function nearer(n: bigint, d: bigint, x: number, y: number): number {
  const dist = (z: number): { n: bigint; d: bigint } => {
    const e = exact(z);
    const num = n * e.d - e.n * d;
    return { n: num < 0n ? -num : num, d: d * e.d };
  };
  const a = dist(x);
  const b = dist(y);
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Asserts that `fractionToNumber(n, d)` is the nearest double to n/d, ties to an even significand (n, d > 0). */
function expectNearest(n: bigint, d: bigint): void {
  const r = fractionToNumber(n, d);
  const up = nextUp(r);
  const cmpUp = nearer(n, d, r, up);
  expect(cmpUp, `${n}/${d} -> ${r} versus the next double up`).toBeLessThanOrEqual(0);
  if (cmpUp === 0) {
    expect(exact(r).n % 2n === 0n, `${n}/${d} tie goes to the even significand`).toBe(true);
  }
  if (r > 0) {
    const down = nextDown(r);
    const cmpDown = nearer(n, d, r, down);
    expect(cmpDown, `${n}/${d} -> ${r} versus the next double down`).toBeLessThanOrEqual(0);
    if (cmpDown === 0) {
      expect(exact(r).n % 2n === 0n, `${n}/${d} tie goes to the even significand`).toBe(true);
    }
  }
}

function nextDown(x: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) - 1n); // x is positive here
  return view.getFloat64(0);
}

const code = (f: () => unknown): string | undefined => {
  try {
    f();
  } catch (e) {
    return e instanceof ForgeError ? e.code : `not a ForgeError: ${String(e)}`;
  }
  return undefined;
};

describe("gcd, bitLength and normalise", () => {
  test("gcd is non-negative, symmetric, and 0 for two zeros", () => {
    expect(gcd(12n, 18n)).toBe(6n);
    expect(gcd(-12n, 18n)).toBe(6n);
    expect(gcd(12n, -18n)).toBe(6n);
    expect(gcd(0n, 7n)).toBe(7n);
    expect(gcd(7n, 0n)).toBe(7n);
    expect(gcd(0n, 0n)).toBe(0n);
    expect(gcd(2n ** 200n * 3n, 2n ** 100n * 9n)).toBe(2n ** 100n * 3n);
  });

  test("gcd divides both and is the greatest (random, seeded)", () => {
    forAll(
      101,
      300,
      (r) => [r.bigInt(300), r.bigInt(300), r.bigUint(100)] as const,
      ([a, b, k]) => {
        const g = gcd(a * (k + 1n), b * (k + 1n));
        if (g === 0n) return a === 0n && b === 0n;
        return (
          (a * (k + 1n)) % g === 0n &&
          (b * (k + 1n)) % g === 0n &&
          gcd((a * (k + 1n)) / g, (b * (k + 1n)) / g) === 1n
        );
      },
    );
  });

  test("bitLength", () => {
    expect(bitLength(0n)).toBe(0);
    expect(bitLength(1n)).toBe(1);
    expect(bitLength(2n)).toBe(2);
    expect(bitLength(255n)).toBe(8);
    expect(bitLength(256n)).toBe(9);
    expect(bitLength(-256n)).toBe(9);
    for (const k of [1, 31, 32, 33, 63, 64, 65, 1000, 4096]) {
      expect(bitLength(1n << BigInt(k))).toBe(k + 1);
      expect(bitLength((1n << BigInt(k)) - 1n)).toBe(k);
    }
  });

  test("normalise gives lowest terms with a positive denominator", () => {
    expect(normalise(2n, 4n)).toEqual({ n: 1n, d: 2n });
    expect(normalise(-2n, 4n)).toEqual({ n: -1n, d: 2n });
    expect(normalise(2n, -4n)).toEqual({ n: -1n, d: 2n });
    expect(normalise(-2n, -4n)).toEqual({ n: 1n, d: 2n });
    expect(normalise(0n, -5n)).toEqual({ n: 0n, d: 1n });
    expect(normalise(7n, 1n)).toEqual({ n: 7n, d: 1n });
    expect(normalise(10n ** 60n, 10n ** 61n)).toEqual({ n: 1n, d: 10n });
  });

  test("a zero denominator is E_DIV_ZERO", () => {
    expect(code(() => normalise(1n, 0n))).toBe("E_DIV_ZERO");
    expect(code(() => normalise(0n, 0n))).toBe("E_DIV_ZERO");
    expect(code(() => fractionToNumber(1n, 0n))).toBe("E_DIV_ZERO");
  });
});

describe("fractionToNumber: correctly rounded, nearest, ties to even", () => {
  test("exact values and signs", () => {
    expect(fractionToNumber(0n, 5n)).toBe(0);
    expect(Object.is(fractionToNumber(0n, -5n), 0)).toBe(true);
    expect(fractionToNumber(1n, 2n)).toBe(0.5);
    expect(fractionToNumber(-3n, 4n)).toBe(-0.75);
    expect(fractionToNumber(3n, -4n)).toBe(-0.75);
    expect(fractionToNumber(-3n, -4n)).toBe(0.75);
    expect(fractionToNumber(7n, 1n)).toBe(7);
    expect(fractionToNumber(1n, 3n)).toBe(1 / 3);
    expect(fractionToNumber(2n, 3n)).toBe(2 / 3);
    expect(fractionToNumber(1n, 10n)).toBe(0.1);
    expect(fractionToNumber(2n ** 53n + 1n, 1n)).toBe(2 ** 53); // a tie: 2^53+1 goes to the even neighbour 2^53
    expect(fractionToNumber(2n ** 53n + 3n, 1n)).toBe(2 ** 53 + 4);
    expect(fractionToNumber(2n ** 53n + 2n, 1n)).toBe(2 ** 53 + 2);
  });

  test("agrees with IEEE division when both parts are below 2^53 (seeded, 5000 cases)", () => {
    forAll(
      202,
      5000,
      (r) => [r.bigInt(53), r.bigUint(53) + 1n] as const,
      ([n, d]) => {
        if (n === 0n) return true;
        return fractionToNumber(n, d) === Number(n) / Number(d);
      },
    );
  });

  test("agrees with the exact oracle for random fractions of every size (seeded, 3000 cases)", () => {
    forAll(
      303,
      3000,
      (r) => [r.bigUint(400) + 1n, r.bigUint(400) + 1n] as const,
      ([n, d]) => {
        try {
          expectNearest(n, d);
        } catch (e) {
          if (e instanceof ForgeError) return true; // an overflow: tested separately
          throw e;
        }
      },
    );
  });

  test("huge numerators and denominators whose quotient is ordinary", () => {
    expect(fractionToNumber(3n * 10n ** 400n, 10n ** 400n)).toBe(3);
    expect(fractionToNumber(10n ** 1000n, 10n ** 1000n + 1n)).toBe(1);
    expect(fractionToNumber(2n ** 2000n + 1n, 2n ** 2000n)).toBe(1);
    expect(fractionToNumber(10n ** 400n, 3n * 10n ** 400n)).toBe(1 / 3);
    expect(fractionToNumber(-(10n ** 5000n), 4n * 10n ** 5000n)).toBe(-0.25);
    expect(fractionToNumber(10n ** 308n, 1n)).toBe(1e308);
    expect(fractionToNumber(10n ** 309n, 100n)).toBe(1e307);
    expect(fractionToNumber(7n * 10n ** 600n + 1n, 10n ** 599n)).toBe(70);
  });

  test("a numerator and denominator that are not Numbers still round correctly", () => {
    // Number(10^500) is Infinity, so Number(n) / Number(d) would be NaN here.
    const n = 123456789n * 10n ** 500n;
    const d = 987654321n * 10n ** 500n;
    expect(fractionToNumber(n, d)).toBe(123456789 / 987654321);
    expectNearest(n + 1n, d);
  });

  test("overflow is E_RANGE, the largest finite double is not", () => {
    const max = exact(Number.MAX_VALUE).n; // (2^53 - 1) * 2^971
    expect(fractionToNumber(max, 1n)).toBe(Number.MAX_VALUE);
    expect(fractionToNumber(-max, 1n)).toBe(-Number.MAX_VALUE);
    // The halfway point between MAX_VALUE and 2^1024 is a tie that goes to the even neighbour, 2^1024: overflow.
    const half = max * 2n + 2n ** 971n; // (max + 2^970) over 2^-1 scaled
    expect(code(() => fractionToNumber(half, 2n))).toBe("E_RANGE");
    expect(fractionToNumber(half - 1n, 2n)).toBe(Number.MAX_VALUE);
    expect(code(() => fractionToNumber(2n ** 1024n, 1n))).toBe("E_RANGE");
    expect(code(() => fractionToNumber(-(2n ** 1024n), 1n))).toBe("E_RANGE");
    expect(code(() => fractionToNumber(10n ** 309n, 1n))).toBe("E_RANGE");
    expect(code(() => fractionToNumber(10n ** 5000n, 3n))).toBe("E_RANGE");
    expect(fractionToNumber(2n ** 1023n, 1n)).toBe(2 ** 1023);
    try {
      fractionToNumber(2n ** 1024n, 1n);
    } catch (e) {
      expect((e as ForgeError).detail).toMatchObject({ reason: "overflow" });
    }
  });

  test("subnormals: the smallest ones, ties to even, and the underflow boundary", () => {
    const q = 2n ** 1074n; // one quantum is 1/q = 5e-324
    expect(fractionToNumber(1n, q)).toBe(5e-324);
    expect(fractionToNumber(1n, 2n * q)).toBe(0); // half a quantum: a tie, to the even zero
    expect(fractionToNumber(1n, 2n * q - 1n)).toBe(5e-324); // just above half
    expect(fractionToNumber(1n, 2n * q + 1n)).toBe(0); // just below half
    expect(fractionToNumber(3n, 2n * q)).toBe(1e-323); // 1.5 quanta: a tie, to the even 2
    expect(fractionToNumber(5n, 2n * q)).toBe(1e-323); // 2.5 quanta: a tie, to the even 2
    expect(fractionToNumber(7n, 2n * q)).toBe(2e-323); // 3.5 quanta: a tie, to the even 4
    // The largest subnormal and the smallest normal.
    expect(fractionToNumber(2n ** 52n - 1n, q)).toBe(2.225073858507201e-308);
    expect(fractionToNumber(1n, 2n ** 1022n)).toBe(2.2250738585072014e-308);
    // Between the two: the last subnormal and the first normal are one quantum apart.
    expect(fractionToNumber(2n ** 52n, q)).toBe(2.2250738585072014e-308);
    expect(Object.is(fractionToNumber(-1n, 10n ** 400n), -0)).toBe(true);
    expect(Object.is(fractionToNumber(1n, 10n ** 400n), 0)).toBe(true);
    expect(Object.is(fractionToNumber(1n, 10n ** 100000n), 0)).toBe(true);
  });

  test("every subnormal significand and its tie, against the oracle (exhaustive for the first 600)", () => {
    const q = 2n ** 1074n;
    for (let m = 1n; m <= 600n; m++) {
      expect(fractionToNumber(m, q)).toBe(Number(m) * 5e-324);
      expectNearest(2n * m + 1n, 2n * q); // the tie after m
      expectNearest(4n * m + 1n, 4n * q); // just above a quarter
      expectNearest(4n * m + 3n, 4n * q); // just below three quarters
    }
  });

  test("around the subnormal/normal seam and the binade edges (oracle)", () => {
    const rng = createRng(404);
    for (const e of [
      -1080, -1076, -1075, -1074, -1073, -1023, -1022, -1021, -1, 0, 1, 52, 53, 54, 970, 1023,
    ]) {
      for (let i = 0; i < 40; i++) {
        const frac = rng.bigUint(60) + 1n;
        const a = e >= 0 ? 2n ** BigInt(e) * 2n ** 60n + frac : 2n ** 60n + frac;
        const b = e >= 0 ? 2n ** 60n : 2n ** (60n + BigInt(-e));
        expectNearest(a, b);
      }
    }
  });

  test("a power of two minus or plus one part in 2^60 rounds to the power of two", () => {
    for (const e of [0, 1, 100, 1000, -1, -100, -1000]) {
      const [n, d] = e >= 0 ? [2n ** BigInt(e), 1n] : [1n, 2n ** BigInt(-e)];
      const f = 1n << 60n;
      expect(fractionToNumber(n * f + 1n, d * f)).toBe(2 ** e);
      expect(fractionToNumber(n * f - 1n, d * f)).toBe(2 ** e);
    }
  });
});
