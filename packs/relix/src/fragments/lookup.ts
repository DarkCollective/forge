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
 * The fragment shape of a parameter (RELIX.md sections 2.3 and 4.2): the helper looks it up by `(op, param)` in the operator
 * table, which `npm run gen:relix` writes to `operators.generated.ts`. An op is named as the recipe names it
 * (`relix:select`) or by its bare word (`select`).
 */
import { OPERATORS } from "../operators.generated.js";
import { isFragmentShape } from "./templates.js";
import type { FragmentShape } from "./templates.js";

const SHAPES: ReadonlyMap<string, FragmentShape> = new Map(
  OPERATORS.flatMap((o) =>
    o.params.flatMap((p) =>
      p.type === "expr" && isFragmentShape(p.shape)
        ? [[`${o.word}\u0000${p.name}`, p.shape] as const]
        : [],
    ),
  ),
);

/** The shape of an `expr` parameter of an operator, or `undefined` when the op or parameter is not one the table has. */
export function fragmentShapeOf(op: string, param: string): FragmentShape | undefined {
  const word = op.startsWith("relix:") ? op.slice("relix:".length) : op;
  return SHAPES.get(`${word}\u0000${param}`);
}
