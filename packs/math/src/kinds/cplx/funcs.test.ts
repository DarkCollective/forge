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
 * The principal-branch functions on doubles (`funcs.ts`) against the conventions of ISO C99 Annex G and Kahan, which
 * `README.md` tabulates. Nothing here is a remembered value. Each vector is derived from the convention, and each is
 * checked three independent ways:
 *
 *  1. the closed form on the cut, written below from the definition of the principal branch (`pi/2`, `acosh`, `ln`: JS
 *     `Math` functions, not the code under test);
 *  2. the limit from the side the sign of the zero names, evaluated off the cut with an imaginary (or real, for `atan`)
 *     part of 1e-9, where the formulas are smooth and carry no signed zero at all;
 *  3. the defining identity of the inverse (`sin(asin z) = z`, `exp(ln z) = z`, `r^2 = z` for the root), computed with the
 *     direct functions `sin`, `exp`, `mul` of the same module.
 *
 * On the real axis every function is compared with JavaScript's `Math`; on seeded points the identities hold.
 */
import { describe, expect, test } from "vitest";
import { createRng, forAll } from "../../../test/helpers/rng.js";
import type { Rng } from "../../../test/helpers/rng.js";
import * as f from "./funcs.js";
import type { C } from "./funcs.js";
import { CUTS } from "../../../test/helpers/cuts.js";
import type { Cut } from "../../../test/helpers/cuts.js";

const c = (re: number, im: number): C => ({ re, im });
const near = (a: C, b: C, tol: number, what: string): void => {
  const scale = Math.max(1, Math.hypot(b.re, b.im));
  expect(Math.abs(a.re - b.re), `${what}: re ${a.re} vs ${b.re}`).toBeLessThanOrEqual(tol * scale);
  expect(Math.abs(a.im - b.im), `${what}: im ${a.im} vs ${b.im}`).toBeLessThanOrEqual(tol * scale);
};

/** A zero with its sign checked: `Object.is` tells `+0` from `-0`. */
const sameZero = (got: number, want: number, what: string): void => {
  if (want === 0)
    expect(
      Object.is(got, want),
      `${what}: ${got} is not ${Object.is(want, -0) ? "-0" : "+0"}`,
    ).toBe(true);
};

/** The point on the cut with the zero part `zero` (`+0` or `-0`), or off it by `eps` (no zero is added: `-0 + 0` is `+0`). */
const point = (cut: Cut, zero: number, eps = 0): C => {
  const part = eps === 0 ? zero : eps;
  return cut.axis === "horizontal" ? c(cut.at, part) : c(part, cut.at);
};

describe("branch cuts: a vector on each side, from the closed form, the limit and the inverse", () => {
  for (const cut of CUTS) {
    const label = `${cut.name} at ${cut.axis === "horizontal" ? `${cut.at} +- 0i` : `+-0 + ${cut.at}i`}`;
    test(`${label}: the value on the +0 side and on the -0 side, with the sign of a zero part`, () => {
      const up = cut.fn(point(cut, +0));
      const down = cut.fn(point(cut, -0));
      near(up, cut.plus, 1e-14, `${label} (+0)`);
      near(down, cut.minus, 1e-14, `${label} (-0)`);
      // A power is exp(w ln z), whose real part is a rounding of 2 cos(pi/2): not a zero to check.
      if (!cut.name.startsWith("pow")) {
        sameZero(up.re, cut.plus.re, `${label} (+0) re`);
        sameZero(down.re, cut.minus.re, `${label} (-0) re`);
      }
    });

    test(`${label}: each side is the limit from that side, and the two sides differ`, () => {
      const eps = 1e-9;
      near(cut.fn(point(cut, 0, +eps)), cut.plus, 1e-7, `${label} limit from +`);
      near(cut.fn(point(cut, 0, -eps)), cut.minus, 1e-7, `${label} limit from -`);
      const jump = Math.hypot(cut.plus.re - cut.minus.re, cut.plus.im - cut.minus.im);
      expect(jump).toBeGreaterThan(0.5);
    });

    test(`${label}: the inverse gives the point back from both sides`, () => {
      for (const zero of [+0, -0]) {
        const z = point(cut, zero);
        near(
          cut.back(cut.fn(z)),
          z,
          1e-13,
          `${label} inverse of ${zero === 0 && Object.is(zero, -0) ? "-0" : "+0"} side`,
        );
      }
    });
  }
});

describe("branch points and the exact boundary of each cut", () => {
  test("sqrt of a zero keeps the sign of the zero imaginary part", () => {
    for (const [im, want] of [
      [0, +0],
      [-0, -0],
    ] as const) {
      const r = f.sqrt(c(0, im));
      expect(r.re).toBe(0);
      sameZero(r.im, want, "sqrt(0 +- 0i) im");
    }
    // x = -0 with y = +-0 is also a zero.
    expect(Object.is(f.sqrt(c(-0, -0)).im, -0)).toBe(true);
  });

  test("ln and atan have poles, reported by isPole (0 and +-i); nothing else does", () => {
    expect(f.isPole("ln", c(0, 0))).toBe(true);
    expect(f.isPole("ln", c(-0, -0))).toBe(true);
    expect(f.isPole("ln", c(0, 1e-300))).toBe(false);
    expect(f.isPole("atan", c(0, 1))).toBe(true);
    expect(f.isPole("atan", c(-0, -1))).toBe(true);
    expect(f.isPole("atan", c(1e-300, 1))).toBe(false);
  });

  test("asin and acos at +-1: the real value, with a zero imaginary part of the side's sign", () => {
    const cases: Array<[string, (z: C) => C, number, number, number]> = [
      ["asin", f.asin, 1, Math.PI / 2, 0],
      ["asin", f.asin, -1, -Math.PI / 2, 0],
      ["acos", f.acos, 1, 0, 0],
      ["acos", f.acos, -1, Math.PI, 0],
    ];
    for (const [name, fn, x, re, _] of cases) {
      void _;
      const up = fn(c(x, +0));
      const down = fn(c(x, -0));
      expect(up.re).toBeCloseTo(re, 15);
      expect(down.re).toBeCloseTo(re, 15);
      // asin(x +- 0i) has the imaginary part of the side; acos has the opposite (acos = pi/2 - asin).
      const sign = name === "asin" ? 1 : -1;
      expect(Object.is(up.im, sign * 0)).toBe(true);
      expect(Object.is(down.im, sign * -0)).toBe(true);
    }
  });

  test("the cut is not entered from the real side: asin and acos of a real in [-1, 1] have a zero imaginary part", () => {
    for (const x of [-1, -0.75, -0.2, 0, 0.3, 0.9, 1]) {
      expect(f.asin(c(x, +0)).im).toBe(0);
      expect(f.acos(c(x, +0)).im === 0 || Object.is(f.acos(c(x, +0)).im, -0)).toBe(true);
    }
  });
});

describe("the real axis agrees with JavaScript's Math", () => {
  const fns: Array<[string, (z: C) => C, (x: number) => number, number[]]> = [
    ["sqrt", f.sqrt, Math.sqrt, [0, 0.25, 1, 2, 9, 1e10, 1e-10]],
    ["exp", f.exp, Math.exp, [-5, -1, 0, 0.5, 1, 7]],
    ["ln", f.ln, Math.log, [1e-8, 0.3, 0.9, 1, 1.1, 2, 100, 1e12]],
    ["sin", f.sin, Math.sin, [-3, -0.5, 0, 1, 2, 10]],
    ["cos", f.cos, Math.cos, [-3, -0.5, 0, 1, 2, 10]],
    ["tan", f.tan, Math.tan, [-1, -0.5, 0, 0.5, 1, 1.4]],
    ["asin", f.asin, Math.asin, [-1, -0.9, -0.3, 0, 0.3, 0.7, 1]],
    ["acos", f.acos, Math.acos, [-1, -0.9, -0.3, 0, 0.3, 0.7, 1]],
    ["atan", f.atan, Math.atan, [-50, -2, -0.5, 0, 0.5, 2, 50]],
    ["sinh", f.sinh, Math.sinh, [-3, -0.5, 0, 0.5, 3]],
    ["cosh", f.cosh, Math.cosh, [-3, -0.5, 0, 0.5, 3]],
    ["tanh", f.tanh, Math.tanh, [-3, -0.5, 0, 0.5, 3, 20]],
  ];
  for (const [name, fn, host, xs] of fns) {
    test(`${name}`, () => {
      for (const x of xs) {
        const r = fn(c(x, +0));
        const want = host(x);
        expect(
          Math.abs(r.re - want),
          `${name}(${x}) = ${r.re}, Math gives ${want}`,
        ).toBeLessThanOrEqual(4e-16 * Math.max(1, Math.abs(want)) * 4);
        expect(Math.abs(r.im)).toBeLessThanOrEqual(1e-300);
      }
    });
  }

  test("pow of a positive real, and an integer power, against Math.pow and repeated multiplication", () => {
    for (const [x, w] of [
      [2, 10],
      [2, 0.5],
      [9, -1.5],
      [0.3, 7],
      [10, 3.25],
    ] as const) {
      expect(f.pow(c(x, 0), c(w, 0)).re).toBe(Math.pow(x, w));
    }
    near(f.pow(c(1, 1), c(2, 0)), c(0, 2), 1e-15, "(1+i)^2");
    near(f.pow(c(0, 1), c(4, 0)), c(1, 0), 1e-15, "i^4");
    near(f.pow(c(1, 1), c(-2, 0)), c(0, -0.5), 1e-15, "(1+i)^-2");
  });
});

describe("identities on seeded points", () => {
  const gen = (rng: ReturnType<typeof createRng>): C => c(rng.float() * 8 - 4, rng.float() * 8 - 4);

  test("exp(ln z) = z, sqrt(z)^2 = z, and the principal ranges", () => {
    forAll(11, 400, gen, (z) => {
      near(f.exp(f.ln(z)), z, 1e-12, "exp(ln z)");
      const r = f.sqrt(z);
      near(f.mul(r, r), z, 1e-13, "sqrt(z)^2");
      expect(r.re).toBeGreaterThanOrEqual(0);
      const l = f.ln(z);
      expect(l.im).toBeGreaterThan(-Math.PI - 1e-15);
      expect(l.im).toBeLessThanOrEqual(Math.PI);
    });
  });

  test("sin^2 + cos^2 = 1 and cosh^2 - sinh^2 = 1", () => {
    forAll(12, 400, gen, (z) => {
      const s = f.sin(z);
      const k = f.cos(z);
      near(f.add(f.mul(s, s), f.mul(k, k)), c(1, 0), 1e-9, "sin^2+cos^2");
      const sh = f.sinh(z);
      const ch = f.cosh(z);
      near(f.add(f.mul(ch, ch), f.mul(c(-1, 0), f.mul(sh, sh))), c(1, 0), 1e-9, "cosh^2-sinh^2");
    });
  });

  test("tan = sin/cos and tanh = sinh/cosh", () => {
    forAll(13, 400, gen, (z) => {
      near(f.tan(z), f.div(f.sin(z), f.cos(z)), 1e-9, "tan");
      near(f.tanh(z), f.div(f.sinh(z), f.cosh(z)), 1e-9, "tanh");
    });
  });

  test("sin(asin z) = z, cos(acos z) = z, tan(atan z) = z, and asin z + acos z = pi/2", () => {
    forAll(14, 400, gen, (z) => {
      near(f.sin(f.asin(z)), z, 1e-12, "sin(asin z)");
      near(f.cos(f.acos(z)), z, 1e-12, "cos(acos z)");
      near(f.add(f.asin(z), f.acos(z)), c(Math.PI / 2, 0), 1e-13, "asin + acos");
      if (Math.hypot(z.re, z.im - 1) > 0.3 && Math.hypot(z.re, z.im + 1) > 0.3) {
        near(f.tan(f.atan(z)), z, 1e-10, "tan(atan z)");
      }
    });
  });

  test("the product law of pow: z^a z^b = z^(a+b) off the cut", () => {
    forAll(15, 200, gen, (z) => {
      const a = c(0.5, 0.25);
      const b = c(1.5, -0.5);
      near(f.mul(f.pow(z, a), f.pow(z, b)), f.pow(z, f.add(a, b)), 1e-10, "z^a z^b");
    });
  });

  test("division (Smith) is the inverse of multiplication, even with a very large operand", () => {
    forAll(
      16,
      300,
      (rng) => [gen(rng), gen(rng)] as const,
      ([a, b]) => {
        near(f.mul(f.div(a, b), b), a, 1e-12, "(a/b) b");
      },
    );
    const big = f.div(c(1e300, 1e300), c(1e300, -1e300));
    near(big, c(0, 1), 1e-15, "1e300 operands do not overflow");
  });
});

/** `[re, im, atan re, atan im]`: the values at 50 or more digits, computed outside Forge. */
const ATAN_VECTORS: readonly (readonly [number, number, number, number])[] = [
  [0, -1.0000001, 1.5707963267948966, -8.405621440467199],
  [0, 1.0000001, 1.5707963267948966, 8.405621440467199],
  [0, -1.0000000000000002, 1.5707963267948966, -18.36840028483855],
  [1e-300, 1, 0.7853981633974483, 345.73433753938684],
  [-1e-300, -1, -0.7853981633974483, -345.73433753938684],
  [1e-18, -1, 0.7853981633974483, -21.069839427226384],
  [5e-324, 1, 0.7853981633974483, 372.5666095509706],
  [1e-160, -1, 0.7853981633974483, -184.55338102980363],
  [-1e-8, 0.99999999, -0.39269908294253436, 9.383627163359979],
  [3e-9, -1.000000003, 1.1780972480275482, -9.98561356784776],
  [1e200, 1e200, 1.5707963267948966, 5e-201],
  [-1e308, 1e308, -1.5707963267948966, 5e-309],
  [1.7976931348623157e308, -3, 1.5707963267948966, -0],
  [1, -1, 1.0172219678978514, -0.40235947810852507],
  [1e-5, -1, 0.7854006633974483, -6.103036322771337],
];

/** Within `tol` of each part of `want` separately, so a small part is checked as closely as a large one. */
const nearParts = (a: C, b: C, tol: number, what: string): void => {
  expect(Math.abs(a.re - b.re), `${what}: re ${a.re} vs ${b.re}`).toBeLessThanOrEqual(
    tol * Math.abs(b.re),
  );
  expect(Math.abs(a.im - b.im), `${what}: im ${a.im} vs ${b.im}`).toBeLessThanOrEqual(
    tol * Math.abs(b.im),
  );
};

// A reference for `atan` in exact integer arithmetic: a double is an integer number of 2^-1074.
const UNIT = 1n << 1074n;
const scaled = (x: number): bigint => {
  let e = 0;
  let m = Math.abs(x);
  while (!Number.isInteger(m)) {
    m *= 2;
    e++;
  }
  return (x < 0 ? -1n : 1n) * BigInt(m) * (UNIT >> BigInt(e));
};
const bits = (n: bigint): number => (n < 0n ? -n : n).toString(2).length;
/** `n / d` for positive `n` and `d`, as a mantissa and a binary exponent. */
const quotient = (n: bigint, d: bigint): [number, number] => {
  const e = bits(n) - bits(d) - 60;
  const q = e < 0 ? (n << BigInt(-e)) / d : n / (d << BigInt(e));
  return [Number(q), e];
};
const times2 = (x: number, e: number): number =>
  e < -1000 ? x * 2 ** -1000 * 2 ** Math.max(e + 1000, -1074) : x * 2 ** e;

function atanReference(x: number, y: number): C {
  const X = scaled(x);
  const Y = scaled(Math.abs(y));
  const den = X * X + (Y - UNIT) * (Y - UNIT);
  let im = 0;
  if (Y !== 0n) {
    const [m, e] = quotient(4n * Y * UNIT, den);
    im = 0.25 * (e > 500 ? Math.log(m) + e * Math.LN2 : Math.log1p(times2(m, e)));
  }
  const a = 2n * X * UNIT;
  const b = UNIT * UNIT - X * X - Y * Y;
  let re: number;
  if (a === 0n || b === 0n) re = Math.atan2(x, b === 0n ? 0 : b > 0n ? 1 : -1);
  else {
    const [m, e] = quotient(a < 0n ? -a : a, b < 0n ? -b : b);
    const t = Math.atan(times2(m, e)); // Infinity gives pi/2
    re = Math.sign(x) * (b > 0n ? t : Math.PI - t);
  }
  return c(0.5 * re, f.copysign(im, y));
}

describe("atan near its poles and cuts", () => {
  test("the vectors: close to the poles, on both cuts and at huge arguments", () => {
    for (const [x, y, re, im] of ATAN_VECTORS) {
      nearParts(f.atan(c(x, y)), c(re, im), 1e-15, `atan(${x}, ${y})`);
    }
  });

  test("the sign of a zero part names the side of a cut, and is kept", () => {
    for (const y of [2, 1.0000001, 1.0000000000000002, 1e200]) {
      for (const [x, sign] of [
        [0, 1],
        [-0, -1],
      ] as const) {
        const up = f.atan(c(x, y));
        const down = f.atan(c(x, -y));
        expect(up.re).toBe((sign * Math.PI) / 2);
        expect(down.re).toBe((sign * Math.PI) / 2);
        expect(down.im).toBe(-up.im);
      }
    }
    expect(Object.is(f.atan(c(0.5, -0)).im, -0)).toBe(true);
    expect(Object.is(f.atan(c(-0, 0.5)).re, -0)).toBe(true);
  });

  test("seeded points on and beside each cut agree with exact integer arithmetic", () => {
    const points = (rng: Rng): [number, number] => {
      // |y| = 1 + 2^-k times a random factor, from next to the pole to far out, on both cuts
      const t = 1 + rng.float() * 2 ** rng.int(-52, 8);
      const x = rng.pick([0, rng.float() * 2 ** rng.int(-1070, 2), rng.float() * (t - 1)]);
      return [x, t];
    };
    forAll(0xa7a2, 1500, points, ([x, t]) => {
      if (x === 0 && t === 1) return; // the pole
      for (const re of [x, -x]) {
        for (const im of [t, -t]) {
          const got = f.atan(c(re, im));
          const want = atanReference(re, im);
          nearParts(got, want, 1e-14, `atan(${re}, ${im})`);
        }
      }
    });
  });
});

describe("integer powers whose products leave the doubles", () => {
  test("a negative power that underflows is a signed zero or a subnormal, not NaN", () => {
    for (const im of [0, -0]) {
      const r = f.pow(c(-1e300, im), c(-3, 0));
      // -1e-900: the zeros are those of the same power of a base that does not overflow
      const small = f.pow(c(-10, im), c(-3, 0));
      expect(Object.is(r.re, -0), `re of (-1e300 ${im})^-3`).toBe(true);
      expect(Object.is(r.im, small.im), `im of (-1e300 ${im})^-3`).toBe(true);
    }
    expect(f.pow(c(-1e103, 0), c(-3, 0)).re).toBe(-1e-309);
    for (const z of [c(1e300, 1e300), c(0, 1e300), c(-1e300, -1e299), c(1e200, -3)]) {
      for (const k of [-2, -3, -101, -(1 << 30)]) {
        const r = f.pow(z, c(k, 0));
        expect([r.re, r.im].map(Math.abs), `(${z.re}, ${z.im})^${k}`).toEqual([0, 0]);
      }
    }
  });

  test("a positive power that overflows stays not finite", () => {
    const r = f.pow(c(-1e300, -0), c(3, 0));
    expect(Number.isFinite(r.re)).toBe(false);
  });

  test("seeded: z^-k is the k-th power of 1/z when the products of z^k overflow", () => {
    const points = (rng: Rng): [number, number, number] => {
      const k = rng.int(2, 9);
      const size = 10 ** (308 / k + rng.float() * 3); // z^k is past the largest double
      const t = rng.float() * 2 * Math.PI;
      return [size * Math.cos(t), size * Math.sin(t), k];
    };
    forAll(0xf90, 500, points, ([x, y, k]) => {
      const got = f.pow(c(x, y), c(-k, 0));
      let want = c(1, 0);
      for (let i = 0; i < k; i++) want = f.mul(want, f.div(c(1, 0), c(x, y)));
      // both underflow gradually, so the tolerance has an absolute floor of a few subnormals
      const tol = 1e-12 * Math.hypot(want.re, want.im) + 1e-321;
      expect(Math.abs(got.re - want.re)).toBeLessThanOrEqual(tol);
      expect(Math.abs(got.im - want.im)).toBeLessThanOrEqual(tol);
    });
  });
});
