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
 * The pack verbs of the `cplx` kind (MATH.md section 4.2; the rules of `rat/verbs.ts` apply). The parts of a `cplx` are
 * demoted and of one family, so `re` and `im` return a part as it is (an `int`, a `rat` or a `num`, `-0.0` included) and
 * `exact?` is whether the family is exact.
 *
 *  - `>num`: both parts become `num` (exact zero is `+0`); a result whose imaginary part is then `+0` is demoted to its
 *    real part, as every result is. Correctly rounded per part; a part beyond the largest double is `E_RANGE`.
 *  - `conj`: the imaginary part is negated by the generic `neg`, so an exact part stays exact and a `num` part flips its
 *    zero (`x - 0i` conjugates to `x + 0i`, which demotes to `x`: the lower side of a cut becomes the upper side).
 *  - `arg`: the principal argument in (-pi, pi] in radians (in degrees in `deg` mode, exact on the axes and diagonals of an
 *    exact operand, see `rat/angle.ts`), `atan2(im, re)` on the parts as doubles, the very formula of
 *    the imaginary part of `ln` (so it agrees with `ln` on both sides of the cut, and an exact part reads as `+0`). An exact
 *    operand whose imaginary part is exact zero and whose real part is not negative gives the `int` 0 (a literal such as
 *    `cplx"3+0i"` keeps its kind); every other exact operand has no exact argument and follows `math.mode` (exact:
 *    `E_RANGE`; approx: the `num`).
 */
import { bool, int, num } from "@forge/lang";
import type { ExtVerbs, PrimitiveContext, Value } from "@forge/lang";
import { readMathOptions } from "../../kernel/options.js";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { fromDegrees, pointDegrees, toUnit } from "../rat/angle.js";
import { noExactArg } from "../rat/verbs.js";
import { cplxText } from "./payload.js";
import type { CplxPayload } from "./payload.js";
import { fractionOf, partToNumber, result, toNumFamily } from "./value.js";

const parts = (args: readonly Value[]): CplxPayload => (args[0] as Value).v as CplxPayload;

/** The sign of an exact part: -1, 0 or 1. */
const signOf = (v: Value): number => {
  const n = fractionOf(v).n;
  return n < 0n ? -1 : n > 0n ? 1 : 0;
};

export const cplxVerbs: ExtVerbs = {
  ">num": (args, ctx) => {
    if (declineAbove(RANK.cplx, args)) return undefined;
    const z = toNumFamily(parts(args), ctx);
    return result(z.re, z.im);
  },
  "exact?": (args) =>
    declineAbove(RANK.cplx, args) ? undefined : bool(parts(args).re.tag !== "num"),
  re: (args) => (declineAbove(RANK.cplx, args) ? undefined : parts(args).re),
  im: (args) => (declineAbove(RANK.cplx, args) ? undefined : parts(args).im),
  conj: (args, ctx) => {
    if (declineAbove(RANK.cplx, args)) return undefined;
    const p = parts(args);
    return result(p.re, ctx.generic("neg", [p.im]));
  },
  arg: (args, ctx: PrimitiveContext) => {
    if (declineAbove(RANK.cplx, args)) return undefined;
    const p = parts(args);
    if (p.re.tag !== "num") {
      if (signOf(p.im) === 0 && signOf(p.re) >= 0) return int(0);
      const opts = readMathOptions(ctx);
      const k = opts.angle !== "rad" ? pointDegrees(fractionOf(p.im), fractionOf(p.re)) : undefined;
      if (k !== undefined) return fromDegrees(k, opts.angle === "grad" ? "grad" : "deg", ctx);
      if (opts.mode === "exact") throw noExactArg(cplxText(p, 64));
    }
    ctx.charge(8);
    const r = Math.atan2(partToNumber(p.im, ctx), partToNumber(p.re, ctx));
    return num(toUnit(r, readMathOptions(ctx).angle));
  },
};
