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
