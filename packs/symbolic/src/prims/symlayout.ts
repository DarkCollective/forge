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
 * symlayout primitives: the private word under `vocab/symlayout.fth`.
 *
 *  - `_layout ( e:any width:int -- list )`: the lines of the 2-D layout of an expression (a number or a quantity is lifted
 *    first), a list of `str`, none longer than `width`. `E_RANGE` for a width outside 8 to 512, `E_LIMIT_VALUE` for an
 *    operand over the node cap of the run or a picture over the cell limit, `E_TYPE` for a value that is no expression.
 */
import { ForgeError, definePrimitive, str } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { checkWidth, layoutLines } from "../kernel/layout.js";
import { nodeCap } from "../kernel/types.js";
import { makeOps } from "../kinds/sym/leaf.js";
import { checkIntBits, envFor, liftValue, payloadOf, symPayload } from "../kinds/sym/payload.js";

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "symlayout",
    "_layout",
    "( e:any width:int -- list )",
    (e: Value, width: number | bigint, ctx: PrimitiveContext) => {
      const w = checkWidth(width);
      const found = symPayload(e);
      const p = found ?? payloadOf(liftValue(envFor(ctx), e));
      if (p.nodes > nodeCap(ctx.limits)) {
        throw new ForgeError({
          code: "E_LIMIT_VALUE",
          message: `an expression with ${p.nodes} nodes is over the limit of ${nodeCap(ctx.limits)} of this run`,
          detail: { limit: nodeCap(ctx.limits), value: p.nodes, what: "nodes" },
        });
      }
      checkIntBits(p.root, ctx.limits);
      const lines = layoutLines(makeOps(ctx), p.root, w, (n) => ctx.charge(n));
      return lines.map((l) => str(l));
    },
    { doc: "Private. The lines of the 2-D layout of an expression." },
  ),
];
