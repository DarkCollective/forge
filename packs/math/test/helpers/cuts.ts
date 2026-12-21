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
 * The branch-cut vectors of `README.md`, shared by the tests of the functions on doubles (`src/kinds/cplx/funcs.test.ts`)
 * and of the kind through a runtime (`test/cplx.test.ts`). Every `plus` and `minus` value is a closed form derived from the
 * convention (C99 Annex G, Kahan): `+0` is the side above a horizontal cut and to the right of a vertical one, `-0` the
 * other side; nothing is copied from another library. The tests check each vector against the limit from its side and
 * against the inverse function.
 */
import * as f from "../../src/kinds/cplx/funcs.js";
import type { C } from "../../src/kinds/cplx/funcs.js";

const c = (re: number, im: number): C => ({ re, im });

const L2 = Math.acosh(2); // ln(2 + sqrt 3): asinh(sqrt 3), the imaginary part of asin 2
const HALF_LN3 = 0.5 * Math.log(3); // atan(2i) has imaginary part atanh(1/2) = (1/2) ln 3

export interface Cut {
  readonly name: string;
  /** The function under test, from `(re, im)`; `powW` binds the exponent. */
  readonly fn: (z: C) => C;
  /** The inverse test: gives back `z` from the result `r` (so `back(fn(z)) = z`). */
  readonly back: (r: C) => C;
  /** `horizontal`: z = x +- 0i, the sign of the zero is the imaginary part. `vertical`: z = +-0 + iy. */
  readonly axis: "horizontal" | "vertical";
  /** x (horizontal) or y (vertical). */
  readonly at: number;
  /** The value on the side of `+0` (above, or to the right), and on the side of `-0` (below, or to the left). */
  readonly plus: C;
  readonly minus: C;
}

const cube = (r: C): C => f.mul(r, f.mul(r, r));
const square = (r: C): C => f.mul(r, r);
const powTo =
  (w: number) =>
  (z: C): C =>
    f.pow(z, c(w, 0));
const logBack =
  (base: number) =>
  (r: C): C =>
    f.exp(c(r.re * Math.log(base), r.im * Math.log(base)));

export const CUTS: readonly Cut[] = [
  // sqrt: the cut is the negative real axis; above gives +i sqrt|x|, below -i sqrt|x| (the real part is +0 on both).
  {
    name: "sqrt",
    fn: f.sqrt,
    back: square,
    axis: "horizontal",
    at: -4,
    plus: c(0, 2),
    minus: c(0, -2),
  },
  {
    name: "sqrt",
    fn: f.sqrt,
    back: square,
    axis: "horizontal",
    at: -0.25,
    plus: c(0, 0.5),
    minus: c(0, -0.5),
  },
  // ln: the cut is the negative real axis; the argument is +pi above and -pi below.
  {
    name: "ln",
    fn: f.ln,
    back: f.exp,
    axis: "horizontal",
    at: -1,
    plus: c(0, Math.PI),
    minus: c(0, -Math.PI),
  },
  {
    name: "ln",
    fn: f.ln,
    back: f.exp,
    axis: "horizontal",
    at: -Math.E,
    plus: c(1, Math.PI),
    minus: c(1, -Math.PI),
  },
  {
    name: "ln",
    fn: f.ln,
    back: f.exp,
    axis: "horizontal",
    at: -0.5,
    plus: c(Math.log(0.5), Math.PI),
    minus: c(Math.log(0.5), -Math.PI),
  },
  // log2 and log10 divide ln by ln 2 and ln 10, so they share the cut.
  {
    name: "log2",
    fn: (z) => {
      const r = f.ln(z);
      return c(r.re / Math.LN2, r.im / Math.LN2);
    },
    back: logBack(2),
    axis: "horizontal",
    at: -8,
    plus: c(3, Math.PI / Math.LN2),
    minus: c(3, -Math.PI / Math.LN2),
  },
  {
    name: "log10",
    fn: (z) => {
      const r = f.ln(z);
      return c(r.re / Math.LN10, r.im / Math.LN10);
    },
    back: logBack(10),
    axis: "horizontal",
    at: -1000,
    plus: c(3, Math.PI / Math.LN10),
    minus: c(3, -Math.PI / Math.LN10),
  },
  // pow (exp(w ln z)): the cut of the base is the negative real axis. (-8)^(1/3) = 2 exp(+-i pi/3) = 1 +- i sqrt 3.
  {
    name: "pow w=1/3",
    fn: powTo(1 / 3),
    back: cube,
    axis: "horizontal",
    at: -8,
    plus: c(1, Math.sqrt(3)),
    minus: c(1, -Math.sqrt(3)),
  },
  {
    name: "pow w=1/2",
    fn: powTo(0.5),
    back: square,
    axis: "horizontal",
    at: -4,
    plus: c(0, 2),
    minus: c(0, -2),
  },
  // asin: the cuts are x < -1 and x > 1. asin(x +- 0i) = sign(x) pi/2 +- i acosh|x|.
  {
    name: "asin",
    fn: f.asin,
    back: f.sin,
    axis: "horizontal",
    at: 2,
    plus: c(Math.PI / 2, L2),
    minus: c(Math.PI / 2, -L2),
  },
  {
    name: "asin",
    fn: f.asin,
    back: f.sin,
    axis: "horizontal",
    at: -2,
    plus: c(-Math.PI / 2, L2),
    minus: c(-Math.PI / 2, -L2),
  },
  {
    name: "asin",
    fn: f.asin,
    back: f.sin,
    axis: "horizontal",
    at: 3,
    plus: c(Math.PI / 2, Math.acosh(3)),
    minus: c(Math.PI / 2, -Math.acosh(3)),
  },
  // acos = pi/2 - asin: acos(x +- 0i) = (0 for x > 1, pi for x < -1) -+ i acosh|x|.
  {
    name: "acos",
    fn: f.acos,
    back: f.cos,
    axis: "horizontal",
    at: 2,
    plus: c(0, -L2),
    minus: c(0, L2),
  },
  {
    name: "acos",
    fn: f.acos,
    back: f.cos,
    axis: "horizontal",
    at: -2,
    plus: c(Math.PI, -L2),
    minus: c(Math.PI, L2),
  },
  // atan: the cuts are the imaginary axis beyond +-i. atan(+-0 + iy) = +-pi/2 + i (1/2) ln((y+1)/(y-1)) for y > 1, and the
  // imaginary part is odd in y.
  {
    name: "atan",
    fn: f.atan,
    back: f.tan,
    axis: "vertical",
    at: 2,
    plus: c(Math.PI / 2, HALF_LN3),
    minus: c(-Math.PI / 2, HALF_LN3),
  },
  {
    name: "atan",
    fn: f.atan,
    back: f.tan,
    axis: "vertical",
    at: -2,
    plus: c(Math.PI / 2, -HALF_LN3),
    minus: c(-Math.PI / 2, -HALF_LN3),
  },
  {
    name: "atan",
    fn: f.atan,
    back: f.tan,
    axis: "vertical",
    at: 3,
    plus: c(Math.PI / 2, 0.5 * Math.log(2)),
    minus: c(-Math.PI / 2, 0.5 * Math.log(2)),
  },
];
