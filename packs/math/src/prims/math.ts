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
 * math primitives: the private words under `vocab/math.fth`, the points where FL meets `ctx.verb` and `ctx.option`.
 *
 *  - `_verb ( x:any name:str -- any )`: one of the pack verbs `>num`, `exact?`, `re`, `im`, `conj`, `arg`
 *    (MATH.md section 4.2). A plain `int` or `num` takes the rules of `scalarVerb` first (`ctx.verb` is `E_TYPE` for it,
 *    so it is never reached with a plain number); an `ext` operand goes through `ctx.verb`, which offers it to its kind's
 *    verbs. Anything else (a `str`, a `list`, a `bool`) is `E_TYPE` naming the word. One primitive for the six words,
 *    because the work is the same dispatch and the public words stay one line of FL each.
 *  - `_mode ( -- str )`, `_angle ( -- str )`, `_complex ( -- bool )`: the options `math.mode`, `math.angle` and
 *    `math.complex` with the manifest defaults (`readMathOptions`). FL cannot read an option, so these are the minimum.
 */
import { ForgeError, definePrimitive, registerExtKind } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { readMathOptions } from "../kernel/options.js";
import { cplxKind } from "../kinds/cplx/kind.js";
import { matrixKind } from "../kinds/matrix/kind.js";
import { ratKind } from "../kinds/rat/kind.js";
import { VERB_NAMES, isPlain, scalarVerb } from "../kinds/rat/verbs.js";
import type { VerbName } from "../kinds/rat/verbs.js";

registerExtKind(ratKind);
registerExtKind(cplxKind);
registerExtKind(matrixKind);

const describe = (v: Value): string => (v.tag === "ext" ? `ext{${v.kind}}` : v.tag);

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "math",
    "_verb",
    "( x:any name:str -- any )",
    (x: Value, name: string, ctx: PrimitiveContext) => {
      if (!(VERB_NAMES as readonly string[]).includes(name)) {
        throw new ForgeError({
          code: "E_RANGE",
          message: `math:_verb: '${name}' is not a pack verb`,
          detail: { word: "math:_verb", name },
        });
      }
      if (isPlain(x)) {
        ctx.charge(1);
        return scalarVerb(name as VerbName, x, ctx);
      }
      if (x.tag !== "ext") {
        throw new ForgeError({
          code: "E_TYPE",
          message: `math:${name}: expected a number, got ${describe(x)}`,
          detail: { expected: "int, num or ext", actual: describe(x), word: `math:${name}` },
        });
      }
      return ctx.verb(name, [x]);
    },
    {
      doc: "Private. A pack verb of the math kinds on one operand; plain numbers have their own rules.",
    },
  ),
  definePrimitive(
    "math",
    "_mode",
    "( -- str )",
    (ctx: PrimitiveContext) => readMathOptions(ctx).mode,
    { doc: "Private. The option math.mode: exact or approx." },
  ),
  definePrimitive(
    "math",
    "_angle",
    "( -- str )",
    (ctx: PrimitiveContext) => readMathOptions(ctx).angle,
    { doc: "Private. The option math.angle: rad, deg or grad." },
  ),
  definePrimitive(
    "math",
    "_complex",
    "( -- bool )",
    (ctx: PrimitiveContext) => readMathOptions(ctx).complex,
    { doc: "Private. The option math.complex." },
  ),
];
