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
 * The pack verbs of the `matrix` kind (MATH.md section 4.2). Each verb maps over the cells and keeps the shape and the
 * vector flag: a cell that is a plain `int` or `num` takes the rules of `scalarVerb` (`ctx.verb` is `E_TYPE` for it), any
 * other cell goes through `ctx.verb`, so a `rat` or `cplx` cell is answered by its own kind. `exact?` is a `bool`: true
 * only if every cell is exact (the first inexact cell ends the scan). There is no conjugate transpose here: `conj` is
 * cellwise, and `matrix:transpose` composes with it. `arg` maps cellwise, in the unit of `math.angle`, per the rules of `rat/verbs.ts`.
 * A verb on a matrix charges one step for each cell that is a plain number; `ctx.verb` charges its own.
 */
import { ForgeError, bool } from "@forge/lang";
import type { ExtVerbs, PrimitiveContext, Value } from "@forge/lang";
import { VERB_NAMES, isPlain, scalarVerb } from "../rat/verbs.js";
import type { VerbName } from "../rat/verbs.js";
import { isScalar } from "./payload.js";
import type { MatrixPayload } from "./payload.js";
import { build, refuseOver } from "./value.js";

/** One verb on one cell. */
function cellVerb(name: VerbName, cell: Value, ctx: PrimitiveContext): Value {
  if (isPlain(cell)) {
    ctx.charge(1);
    return scalarVerb(name, cell, ctx);
  }
  return ctx.verb(name, [cell]);
}

const matrixOperand = (args: readonly Value[]): MatrixPayload | undefined => {
  const a = args[0] as Value;
  return a.tag === "ext" && a.kind === "matrix" ? (a.v as MatrixPayload) : undefined;
};

function mapVerb(
  name: VerbName,
): (args: readonly Value[], ctx: PrimitiveContext) => Value | undefined {
  return (args, ctx) => {
    const p = matrixOperand(args);
    if (p === undefined) return undefined;
    refuseOver(ctx, p);
    const cells = p.cells.map((c) => {
      const r = cellVerb(name, c, ctx);
      if (!isScalar(r)) {
        throw new ForgeError({
          code: "E_TYPE",
          message: `matrix: the verb ${name} gave a cell that is not a scalar`,
          detail: { word: `math:${name}` },
        });
      }
      return r;
    });
    return build(p.rows, p.cols, p.vector, cells, ctx);
  };
}

function exactVerb(args: readonly Value[], ctx: PrimitiveContext): Value | undefined {
  const p = matrixOperand(args);
  if (p === undefined) return undefined;
  refuseOver(ctx, p);
  for (const c of p.cells) {
    const r = cellVerb("exact?", c, ctx);
    if (r.v !== true) return r;
  }
  return bool(true);
}

export const matrixVerbs: ExtVerbs = Object.fromEntries(
  VERB_NAMES.map((n) => [n, n === "exact?" ? exactVerb : mapVerb(n)]),
);
