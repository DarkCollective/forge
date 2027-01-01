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
 * The pack verbs of the `qty` kind (MATH.md section 4.2): `>num`, `exact?`, `re`, `im`, `conj` and `arg`. They act on
 * the value of the quantity, with the rules of the math kinds (an `int` and a `num` value take the rules of a plain
 * number, a `rat` or `cplx` value its kind's own verb):
 *
 *  - `>num`, `re`, `im`, `conj` keep the unit: the real part of `(3+4i)[ohm]` is `3[ohm]`, the imaginary part `4[ohm]`,
 *    the conjugate `(3-4i)[ohm]`, and `>num` makes the value a `num`.
 *  - `exact?` is whether the value is exact.
 *  - `arg` is the argument of the value, a real angle with no unit: a plain number in the unit of `math.angle`, as
 *    `math:arg` of a complex number is (MD19). An offset unit is `E_TYPE`.
 */
import { ForgeError, bool, int, num } from "@forge/lang";
import type { ExtVerbs, PrimitiveContext, Value } from "@forge/lang";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { affineError, isAffine, makeResult, toNumValue } from "./value.js";
import type { QtyPayload } from "./payload.js";
import { withValue } from "./payload.js";
import { ext } from "@forge/lang";

type VerbName = ">num" | "exact?" | "re" | "im" | "conj" | "arg";

/** Half a turn in the unit of `math.angle`, 180 degrees or 200 gradians; undefined in radians. */
export const halfTurn = (ctx: PrimitiveContext): number | undefined => {
  const angle = ctx.option("math.angle");
  return angle === "deg" ? 180 : angle === "grad" ? 200 : undefined;
};

/** The verb on the value: the rules of a plain number for an `int` and a `num`, the kind's own verb otherwise. */
function onValue(name: VerbName, v: Value, ctx: PrimitiveContext): Value {
  if (v.tag === "ext") return ctx.verb(name, [v]);
  const isInt = v.tag === "int";
  switch (name) {
    case ">num":
      return toNumValue(v, ctx);
    case "exact?":
      return bool(isInt);
    case "re":
    case "conj":
      return v;
    case "im":
      return isInt ? int(0) : num(0);
    case "arg": {
      const half = halfTurn(ctx);
      if (isInt) {
        const n = BigInt(v.v);
        if (n >= 0n) return int(0);
        if (half !== undefined) return int(half);
        if (ctx.option("math.mode") === "approx") return num(Math.PI);
        throw noExactArg(String(v.v));
      }
      const x = v.v as number;
      return x > 0 || Object.is(x, 0) ? num(0) : num(half ?? Math.PI);
    }
  }
}

function noExactArg(what: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      `math:arg of ${what} has no exact result: use math:>num to approximate it, set the ` +
      'option "Exact or approximate" (math.mode) to approx, or use the symbolic pack to keep it symbolic',
    detail: { reason: "no exact result", word: "math:arg", value: what },
  });
}

function verb(name: VerbName): ExtVerbs[string] {
  return (args, ctx) => {
    if (declineAbove(RANK.qty, args)) return undefined;
    const a = args[0] as Value;
    if (a.tag !== "ext" || a.kind !== "qty") return undefined;
    const p = a.v as QtyPayload;
    if (isAffine(p) && name !== "exact?") throw affineError(`math:${name}`, p.unitText);
    const r = onValue(name, p.value, ctx);
    if (name === "exact?" || name === "arg") return r;
    return name === ">num" ? ext("qty", withValue(p, r)) : makeResult(r, p.terms, ctx);
  };
}

export const qtyVerbs: ExtVerbs = Object.freeze({
  ">num": verb(">num"),
  "exact?": verb("exact?"),
  re: verb("re"),
  im: verb("im"),
  conj: verb("conj"),
  arg: verb("arg"),
});
