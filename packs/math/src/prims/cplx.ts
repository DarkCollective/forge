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
 * cplx primitives: the private words under `vocab/cplx.fth`. They are the points where FL meets the kind: building a
 * `cplx` payload, demoting one, and reading `math.angle`. Loading this module registers the kinds, so a `cplx` (and the
 * `rat` its parts may be) can exist wherever the vocabulary is loaded.
 *
 *  - `_make ( re:any im:any -- any )`: from two real parts (`int`, `num` or `rat`), demoted.
 *  - `_polar ( r:any theta:any -- any )`: from a modulus and an argument; `theta` is read in the unit of `math.angle`.
 *  - `_norm ( x:any -- any )`: a `cplx` whose imaginary part is an exact zero or a `num` `+0` as its real part.
 */
import { ForgeError, definePrimitive, registerExtKind } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { readMathOptions } from "../kernel/options.js";
import { cplxKind } from "../kinds/cplx/kind.js";
import type { CplxPayload } from "../kinds/cplx/kind.js";
import {
  fractionOf,
  fromDoubles,
  partToNumber,
  readOperands,
  result,
  sameFamily,
} from "../kinds/cplx/value.js";
import type { Operand } from "../kinds/cplx/value.js";
import { ratKind } from "../kinds/rat/kind.js";
import { chargeOps, fractionValue } from "../kinds/rat/value.js";

registerExtKind(ratKind);
registerExtKind(cplxKind);

const typeError = (word: string, param: number, actual: string): ForgeError =>
  new ForgeError({
    code: "E_TYPE",
    message: `${word}: expected a real number (int, num or rat), got ${actual}`,
    detail: { expected: "int, num or ext{rat}", actual, word, param },
  });

const describe = (v: Value): string => (v.tag === "ext" ? `ext{${v.kind}}` : v.tag);

/** The two real operands of a word, lifted, or `E_TYPE` naming the first that is not an `int`, `num` or `rat`. */
function realPair(word: string, x: Value, y: Value, ctx: PrimitiveContext): [Operand, Operand] {
  const ops = readOperands([x, y], ctx);
  const bad = ops?.findIndex((o) => o.isCplx) ?? -1;
  if (ops === undefined)
    throw typeError(
      word,
      [x, y].findIndex(
        (v) => v.tag !== "int" && v.tag !== "num" && !(v.tag === "ext" && v.kind === "rat"),
      ),
      "a non-number",
    );
  if (bad >= 0) throw typeError(word, bad, "ext{cplx}");
  return sameFamily(ops[0] as Operand, ops[1] as Operand, ctx);
}

function noExact(what: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      `cplx:polar of ${what} has no exact result: use a num operand, set the option math.mode to approx, ` +
      "or use the symbolic pack to keep it symbolic",
    detail: { reason: "no exact result", word: "cplx:polar", value: what },
  });
}

/** `theta` in radians from `theta` in the unit of `math.angle`, an angle in degrees reduced modulo 360 first. */
function radians(theta: number, angle: "rad" | "deg"): number {
  return angle === "deg" ? ((theta % 360) * Math.PI) / 180 : theta;
}

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "cplx",
    "_make",
    "( re:any im:any -- any )",
    (re: Value, im: Value, ctx: PrimitiveContext) => {
      const [a, b] = realPair("cplx:make", re, im, ctx);
      return result(a.re, b.re);
    },
    { doc: "Private. The complex number re + im i from two real parts, demoted." },
  ),
  definePrimitive(
    "cplx",
    "_polar",
    "( r:any theta:any -- any )",
    (r: Value, theta: Value, ctx: PrimitiveContext) => {
      const [a, t] = realPair("cplx:polar", r, theta, ctx);
      const angle = readMathOptions(ctx).angle;
      if (a.re.tag !== "num" && t.re.tag !== "num") {
        // Exact modulus and exact argument: the cases that are exact are the argument 0 and, in degrees, the right angles.
        const f = fractionOf(t.re);
        const quarter = angle === "deg" ? f.n % (90n * f.d) === 0n : f.n === 0n;
        if (quarter) {
          chargeOps(ctx, 4, 64);
          const k = angle === "deg" ? Number((((f.n / (90n * f.d)) % 4n) + 4n) % 4n) : 0;
          const zero = fractionValue({ n: 0n, d: 1n }, ctx);
          const minus = ctx.generic("neg", [a.re]);
          return k === 0
            ? a.re
            : k === 1
              ? result(zero, a.re)
              : k === 2
                ? minus
                : result(zero, minus);
        }
        if (readMathOptions(ctx).mode === "exact") {
          throw noExact(`${describe(r)} and ${describe(theta)}`);
        }
      }
      ctx.charge(32);
      const modulus = partToNumber(a.re, ctx);
      const x = radians(partToNumber(t.re, ctx), angle);
      // `+ 0` turns a `-0` into `+0`: the sign of a zero has no meaning for a number given by modulus and argument.
      return fromDoubles(modulus * Math.cos(x) + 0, modulus * Math.sin(x) + 0);
    },
    {
      doc: "Private. The complex number of modulus r and argument theta, theta read per math.angle.",
    },
  ),
  definePrimitive(
    "cplx",
    "_norm",
    "( x:any -- any )",
    (x: Value) =>
      x.tag === "ext" && x.kind === "cplx"
        ? result((x.v as CplxPayload).re, (x.v as CplxPayload).im)
        : x,
    {
      doc: "Private. A cplx whose imaginary part is zero as its real part; any other value unchanged.",
    },
  ),
];
