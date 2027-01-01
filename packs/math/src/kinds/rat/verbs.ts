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
 * The pack verbs of the `rat` kind (MATH.md section 4.2): `>num`, `exact?`, `re`, `im`, `conj` and `arg`. A verb has no
 * plain-number behaviour of its own (`ctx.verb` with no `ext` operand is `E_TYPE`), so the rules for an `int` and a
 * `num` are here, in `scalarVerb`, for the three kinds' verbs and for the public words of `vocab/math.fth` to share.
 *
 * `arg` decision (MD8, MD19): the argument is in the unit of `math.angle` (`angle.ts`). In radians `arg` is exact only
 * where it is 0: an exact operand that is zero or positive gives the `int` 0. The argument of a negative exact operand is
 * pi, which has no exact form, so it follows the transcendental functions: in exact mode `E_RANGE` ("no exact result",
 * naming `math:>num`), in approx mode the `num` pi. A plain `num` operand is already approximate and always gives a
 * `num`; a plain `int` gives the `num` pi, whatever the mode. In degrees a negative exact number (and a negative `int`)
 * is the `int` 180 in both modes, and a negative `num` is the `num` 180. The argument of a
 * `num` is that of its lift `x + 0i`, as `ln` reads it: `-0.0` is on the negative real axis, so it gives pi; `+0.0` gives 0.
 */
import { ForgeError, bool, int, num } from "@forge/lang";
import type { ExtVerbs, PrimitiveContext, Value } from "@forge/lang";
import { MATH_OPTION_KEYS, readMathOptions } from "../../kernel/options.js";
import { RANK, declineAbove } from "@forge/packs/kernel";
import type { RatPayload } from "./payload.js";
import { HALF_TURN } from "./angle.js";
import { toNum } from "./value.js";

/** The verb set of the platform (MATH.md sections 4.2 and 6.1); `norm` is the per-kind words `rat:norm` and `cplx:norm`. */
export const VERB_NAMES = [">num", "exact?", "re", "im", "conj", "arg"] as const;
export type VerbName = (typeof VERB_NAMES)[number];

/** `E_RANGE`: the argument of an exact negative number is pi, which has no exact form. */
export function noExactArg(what: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      `math:arg of ${what} has no exact result: use math:>num to approximate it, set the ` +
      `option ${MATH_OPTION_KEYS.mode} to approx, or use the symbolic pack to keep it symbolic`,
    detail: { reason: "no exact result", word: "math:arg", value: what },
  });
}

/**
 * The argument of an exact operand that is not positive: `E_RANGE` in exact mode, the `num` pi in approx mode. The one
 * place where the argument of a negative exact number is decided.
 */
export function negativeExactArg(what: string, ctx: PrimitiveContext): Value {
  const opts = readMathOptions(ctx);
  if (opts.angle !== "rad") return int(HALF_TURN[opts.angle]);
  if (opts.mode === "exact") throw noExactArg(what);
  return num(Math.PI);
}

/** Whether a value is an `int` or a `num`: what `ctx.verb` cannot take. */
export const isPlain = (v: Value): boolean => v.tag === "int" || v.tag === "num";

/** The verb on a plain `int` or `num` (the rules the public words give): see the file comment. */
export function scalarVerb(name: VerbName, x: Value, ctx: PrimitiveContext): Value {
  const isInt = x.tag === "int";
  const n = isInt ? BigInt(x.v as number | bigint) : 0n;
  switch (name) {
    case ">num":
      return isInt ? num(toNum({ n, d: 1n }, ctx)) : x;
    case "exact?":
      return bool(isInt);
    case "re":
    case "conj":
      return x;
    case "im":
      return isInt ? int(0) : num(0);
    case "arg": {
      const { angle } = readMathOptions(ctx);
      const half = angle === "rad" ? undefined : HALF_TURN[angle];
      if (isInt) return n >= 0n ? int(0) : half === undefined ? num(Math.PI) : int(half);
      const v = x.v as number;
      return v > 0 || Object.is(v, 0) ? num(0) : num(half ?? Math.PI);
    }
  }
}

/** The text of a `rat`, short enough for a message. */
const show = (p: RatPayload): string => `${p.n}/${p.d}`;

export const ratVerbs: ExtVerbs = {
  ">num": (args, ctx) => {
    if (declineAbove(RANK.rat, args)) return undefined;
    const p = (args[0] as Value).v as RatPayload;
    return num(toNum({ n: p.n, d: p.d }, ctx));
  },
  "exact?": (args) => (declineAbove(RANK.rat, args) ? undefined : bool(true)),
  re: (args) => (declineAbove(RANK.rat, args) ? undefined : (args[0] as Value)),
  im: (args) => (declineAbove(RANK.rat, args) ? undefined : int(0)),
  conj: (args) => (declineAbove(RANK.rat, args) ? undefined : (args[0] as Value)),
  arg: (args, ctx) => {
    if (declineAbove(RANK.rat, args)) return undefined;
    const p = (args[0] as Value).v as RatPayload;
    // A rat that is a fraction of a negative has n < 0 (the sign is on the numerator); n = 0 cannot occur (demoted).
    return p.n < 0n ? negativeExactArg(show(p), ctx) : int(0);
  },
};
