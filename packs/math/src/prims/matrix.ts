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
 * matrix primitives: the private words under `vocab/matrix.fth`. They are the points where FL meets the kind and
 * cannot express the work itself: building a payload (shape and limits are checked there), reading its shape and cells,
 * and indexing by two coordinates. Everything that is only list and loop work (`identity`, `to-list`) is FL. Loading
 * this module registers the kinds, so a matrix, and the `rat` and `cplx` its cells may be, exist wherever the
 * vocabulary is loaded.
 *
 *  - `_from-list ( rows:list -- any )`: a list of equal-length lists of scalars is a matrix; a flat list of scalars is
 *    a vector (the one place where the nested-or-flat decision is made). Empty lists, ragged rows, a mix of lists and
 *    scalars and a cell that is not a scalar are refused.
 *  - `_rows`, `_cols ( m:any -- int )`, `_vector? ( m:any -- bool )`: the shape; a vector is `1` row of `n` columns.
 *  - `_cells ( m:any -- list )`: the cells, row-major, as one flat list.
 *  - `_at ( m:any i:int j:int -- any )`: the cell at row `i`, column `j`, 0-based; a vector only has row 0.
 *
 * M2.4 appends its primitives (`det`, `inv`, `solve`, `transpose`, `trace`, `dot`, `cross`, `vnorm`) to the
 * `primitives` array below, after the marker comment at its end, and imports its helpers from
 * `../kinds/matrix/value.js`.
 */
import { ForgeError, definePrimitive, registerExtKind } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { cplxKind } from "../kinds/cplx/kind.js";
import { matrixKind } from "../kinds/matrix/kind.js";
import { checkShape, matrixPayload, maxCellsOf } from "../kinds/matrix/payload.js";
import type { MatrixPayload } from "../kinds/matrix/payload.js";
import { cross, det, dot, inv, solve, trace, transpose, vnorm } from "../kinds/matrix/linalg.js";
import { matrixOf } from "../kinds/matrix/value.js";
import { ratKind } from "../kinds/rat/kind.js";

registerExtKind(ratKind);
registerExtKind(cplxKind);
registerExtKind(matrixKind);

const describe = (v: Value): string => (v.tag === "ext" ? `ext{${v.kind}}` : v.tag);

/** The payload of a matrix operand, or `E_TYPE` naming the word. */
function need(word: string, v: Value): MatrixPayload {
  const p = matrixOf(v);
  if (p === undefined) {
    throw new ForgeError({
      code: "E_TYPE",
      message: `${word}: expected a matrix, got ${describe(v)}`,
      detail: { expected: "ext{matrix}", actual: describe(v), word },
    });
  }
  return p;
}

const empty = (what: string): ForgeError =>
  new ForgeError({
    code: "E_RANGE",
    message: `matrix:from-list: ${what}; a matrix has at least one row and one column`,
    detail: { reason: "empty matrix" },
  });

/** The matrix or vector a list names (see the file comment). */
function fromList(items: readonly Value[], ctx: PrimitiveContext): Value {
  const cap = maxCellsOf(ctx.limits);
  if (items.length === 0) throw empty("the list is empty");
  const nested = items.filter((x) => x.tag === "list").length;
  if (nested === 0) {
    checkShape(1, items.length, cap);
    ctx.charge(items.length);
    return ext1(matrixPayload(1, items.length, true, items.slice(), cap));
  }
  if (nested !== items.length) {
    throw new ForgeError({
      code: "E_TYPE",
      message:
        "matrix:from-list: the list holds both lists and plain values; give a list of rows or a flat list",
      detail: { expected: "a list of lists or a list of scalars" },
    });
  }
  const rows = items as readonly { tag: "list"; v: readonly Value[] }[];
  const cols = (rows[0] as { v: readonly Value[] }).v.length;
  if (cols === 0) throw empty("a row is empty");
  checkShape(rows.length, cols, cap);
  const cells: Value[] = [];
  for (const [i, r] of rows.entries()) {
    if (r.v.length !== cols) {
      throw new ForgeError({
        code: "E_RANGE",
        message: `matrix:from-list: row ${i} has ${r.v.length} cells, the first row has ${cols}`,
        detail: { reason: "ragged", row: i, expected: cols, actual: r.v.length },
      });
    }
    for (const c of r.v) cells.push(c);
  }
  ctx.charge(cells.length);
  return ext1(matrixPayload(rows.length, cols, false, cells, cap));
}

const ext1 = (p: MatrixPayload): Value => ({ tag: "ext", kind: "matrix", v: p });

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "matrix",
    "_from-list",
    "( rows:list -- any )",
    (rows: readonly Value[], ctx: PrimitiveContext) => fromList(rows, ctx),
    {
      doc: "Private. A matrix from a list of equal-length lists of scalars, or a vector from a flat list of scalars.",
    },
  ),
  definePrimitive(
    "matrix",
    "_rows",
    "( m:any -- int )",
    (m: Value) => need("matrix:rows", m).rows,
    { doc: "Private. The number of rows (1 for a vector)." },
  ),
  definePrimitive(
    "matrix",
    "_cols",
    "( m:any -- int )",
    (m: Value) => need("matrix:cols", m).cols,
    { doc: "Private. The number of columns (the length of a vector)." },
  ),
  definePrimitive(
    "matrix",
    "_vector?",
    "( m:any -- bool )",
    (m: Value) => need("matrix:vector?", m).vector,
    { doc: "Private. Whether a matrix value is a vector." },
  ),
  definePrimitive(
    "matrix",
    "_cells",
    "( m:any -- list )",
    (m: Value, ctx: PrimitiveContext) => {
      const p = need("matrix:to-list", m);
      ctx.charge(p.cells.length);
      return p.cells.slice();
    },
    { doc: "Private. The cells, row-major, as one flat list." },
  ),
  definePrimitive(
    "matrix",
    "_at",
    "( m:any i:int j:int -- any )",
    (m: Value, i: number | bigint, j: number | bigint) => {
      const p = need("matrix:at", m);
      if (
        typeof i === "bigint" ||
        typeof j === "bigint" ||
        i < 0 ||
        j < 0 ||
        i >= p.rows ||
        j >= p.cols
      ) {
        throw new ForgeError({
          code: "E_RANGE",
          message: `matrix:at: (${String(i)}, ${String(j)}) is outside a ${p.rows}x${p.cols} ${p.vector ? "vector" : "matrix"}`,
          detail: { reason: "index", index: [String(i), String(j)], shape: [p.rows, p.cols] },
        });
      }
      return p.cells[i * p.cols + j] as Value;
    },
    { doc: "Private. The cell at row i, column j, both 0-based." },
  ),
  definePrimitive(
    "matrix",
    "_det",
    "( m:any -- any )",
    (m: Value, ctx: PrimitiveContext) => det(need("matrix:det", m), ctx),
    {
      doc: "Private. The determinant of a square matrix, by fraction-free elimination.",
    },
  ),
  definePrimitive(
    "matrix",
    "_inv",
    "( m:any -- any )",
    (m: Value, ctx: PrimitiveContext) => inv(need("matrix:inv", m), ctx),
    {
      doc: "Private. The inverse of a square matrix; a singular one is E_RANGE.",
    },
  ),
  definePrimitive(
    "matrix",
    "_solve",
    "( a:any b:any -- any )",
    (a: Value, b: Value, ctx: PrimitiveContext) =>
      solve(need("matrix:solve", a), need("matrix:solve", b), ctx),
    {
      doc: "Private. The solution x of a x = b.",
    },
  ),
  definePrimitive(
    "matrix",
    "_transpose",
    "( m:any -- any )",
    (m: Value, ctx: PrimitiveContext) => transpose(need("matrix:transpose", m), ctx),
    {
      doc: "Private. The transpose; a vector gives an n by 1 matrix.",
    },
  ),
  definePrimitive(
    "matrix",
    "_trace",
    "( m:any -- any )",
    (m: Value, ctx: PrimitiveContext) => trace(need("matrix:trace", m), ctx),
    {
      doc: "Private. The sum of the diagonal of a square matrix.",
    },
  ),
  definePrimitive(
    "matrix",
    "_dot",
    "( a:any b:any -- any )",
    (a: Value, b: Value, ctx: PrimitiveContext) =>
      dot(need("matrix:dot", a), need("matrix:dot", b), ctx),
    {
      doc: "Private. The dot product of two vectors of one length.",
    },
  ),
  definePrimitive(
    "matrix",
    "_cross",
    "( a:any b:any -- any )",
    (a: Value, b: Value, ctx: PrimitiveContext) =>
      cross(need("matrix:cross", a), need("matrix:cross", b), ctx),
    {
      doc: "Private. The cross product of two vectors of length 3.",
    },
  ),
  definePrimitive(
    "matrix",
    "_vnorm",
    "( m:any -- any )",
    (m: Value, ctx: PrimitiveContext) => vnorm(need("matrix:vnorm", m), ctx),
    {
      doc: "Private. The Euclidean norm of a vector.",
    },
  ),
  // M2.4 appended its primitives above this line.
];
