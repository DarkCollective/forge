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
 * sym primitives: the private words under `vocab/sym.fth`, the points where FL meets the kind: reading a text into an
 * expression, writing one, naming a variable, lifting a number or a quantity, and building and taking apart an equation.
 * The public words are FL over them. Loading this module registers the kind, so a `sym` can exist wherever the vocabulary
 * is loaded.
 *
 *  - `_parse ( s:str -- any )`: the expression the text names, always an `ext{sym}` (a text that is a number gives a `sym`
 *    holding it: no demotion). `E_COERCE` with `detail.offset` for a bad text; the limits of the run apply.
 *  - `_str ( x:any -- str )`: the text of an expression (or of a number or quantity, which is lifted first).
 *  - `_var ( s:str -- any )`: the unknown named `s`; `pi`, `e` and `i` are reserved and a `?` name is refused.
 *  - `_lift ( x:any -- any )`: a number, a quantity or a complex number as an expression; an expression as it is.
 *  - `_eq ( l:any r:any -- any )`, `_lhs ( e:any -- any )`, `_rhs ( e:any -- any )`: the equation of two expressions and
 *    its two sides.
 */
import { ForgeError, definePrimitive, registerExtKind } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { makeEnv, mkEq, mkVar } from "../kernel/canon.js";
import { printNode } from "../kernel/print.js";
import { MAX_NODES, nodeCap } from "../kernel/types.js";
import type { EqNode, SymPayload } from "../kernel/types.js";
import { algPrimitives } from "../kinds/sym/algprims.js";
import { evalPrimitives } from "../kinds/sym/evalprims.js";
import { symKind } from "../kinds/sym/kind.js";
import { polyPrimitives } from "../kinds/sym/polyprims.js";
import { makeOps } from "../kinds/sym/leaf.js";
import {
  checkIntBits,
  envFor,
  liftValue,
  parsePayload,
  payloadOf,
  symPayload,
  symValue,
} from "../kinds/sym/payload.js";

registerExtKind(symKind);

/** The payload of an expression operand; a lower kind is lifted, anything else is `E_TYPE`. */
function operand(x: Value, ctx: PrimitiveContext): SymPayload {
  const p = symPayload(x);
  if (p !== undefined) {
    if (p.nodes > nodeCap(ctx.limits)) {
      throw new ForgeError({
        code: "E_LIMIT_VALUE",
        message: `an expression with ${p.nodes} nodes is over the limit of ${nodeCap(ctx.limits)} of this run`,
        detail: { limit: nodeCap(ctx.limits), value: p.nodes, what: "nodes" },
      });
    }
    checkIntBits(p.root, ctx.limits);
    return p;
  }
  return payloadOf(liftValue(envFor(ctx), x));
}

function equation(x: Value, word: string, ctx: PrimitiveContext): EqNode {
  const p = operand(x, ctx);
  const root = p.root;
  if (root.t !== "eq") {
    throw new ForgeError({
      code: "E_TYPE",
      message: `${word}: expected an equation, got an expression that is not one`,
      detail: { expected: "equation", actual: root.t, word },
    });
  }
  return root;
}

export const primitives: readonly PrimitiveDef[] = [
  ...evalPrimitives,
  ...polyPrimitives,
  definePrimitive(
    "sym",
    "_parse",
    "( s:str -- any )",
    (s: string, ctx: PrimitiveContext) => symValue(parsePayload(s, ctx)),
    { doc: "Private. The expression a text names." },
  ),
  definePrimitive(
    "sym",
    "_str",
    "( x:any -- str )",
    (x: Value, ctx: PrimitiveContext) => {
      const p = operand(x, ctx);
      ctx.charge(p.nodes);
      return printNode(makeOps(ctx), p.root);
    },
    { doc: "Private. The text of an expression." },
  ),
  definePrimitive(
    "sym",
    "_var",
    "( s:str -- any )",
    (s: string, ctx: PrimitiveContext) => {
      const env = makeEnv(makeOps(ctx), { nodeCap: MAX_NODES });
      return symValue(payloadOf(mkVar(env, s)));
    },
    { doc: "Private. The unknown with a name." },
  ),
  definePrimitive(
    "sym",
    "_lift",
    "( x:any -- any )",
    (x: Value, ctx: PrimitiveContext) => {
      const p = operand(x, ctx); // the cap of the run applies to an expression returned as it is, too
      return symPayload(x) !== undefined ? x : symValue(p);
    },
    { doc: "Private. A number, a quantity or a complex number as an expression." },
  ),
  definePrimitive(
    "sym",
    "_eq",
    "( l:any r:any -- any )",
    (l: Value, r: Value, ctx: PrimitiveContext) => {
      const a = operand(l, ctx);
      const b = operand(r, ctx);
      ctx.charge(a.nodes + b.nodes);
      return symValue(payloadOf(mkEq(envFor(ctx), a.root, b.root)));
    },
    { doc: "Private. The equation of two expressions." },
  ),
  definePrimitive(
    "sym",
    "_lhs",
    "( e:any -- any )",
    (e: Value, ctx: PrimitiveContext) => symValue(payloadOf(equation(e, "sym:both", ctx).args[0])),
    { doc: "Private. The left side of an equation." },
  ),
  definePrimitive(
    "sym",
    "_rhs",
    "( e:any -- any )",
    (e: Value, ctx: PrimitiveContext) => symValue(payloadOf(equation(e, "sym:both", ctx).args[1])),
    { doc: "Private. The right side of an equation." },
  ),

  // ---- M4.4: collect, expand, simplify, simplify-with, zero? (kinds/sym/algprims.ts) ----
  ...algPrimitives,
];
