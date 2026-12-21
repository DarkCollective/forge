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
 * The methods of the `matrix` kind (MATH.md sections 5.3, 5.4 and 6.1). Each starts with the decline rule (a higher
 * or unranked kind, or an operand that is not a number or a matrix, declines) and does every cell operation through
 * `ctx.generic`, so the cells' own kinds decide. A matrix result is never demoted.
 *
 * | word                  | operands                       | result |
 * |-----------------------|--------------------------------|--------|
 * | `+` `-`               | matrix, matrix, equal shape    | elementwise; a scalar operand declines (MATH.md 5.4) |
 * | `neg`                 | matrix                         | elementwise |
 * | `*`                   | matrix, matrix                 | the matrix product (inner dimensions equal) |
 * | `*`                   | scalar and matrix, either side | each cell times the scalar, the scalar on the side it was given |
 * | `*`                   | vector, matrix                 | the vector read as a ROW: `1 x n` times `n x m`, a vector of length `m` |
 * | `*`                   | matrix, vector                 | the vector read as a COLUMN: `r x n` times `n x 1`, a vector of length `r` |
 * | `*`                   | vector, vector                 | `E_TYPE`: use `matrix:dot` (so `*` stays associative) |
 * | `/`                   | matrix, scalar                 | each cell divided by the scalar (core `/` on two ints is float division, D29) |
 * | `/`                   | anything by a matrix           | `E_TYPE` with a hint to `matrix:solve` and `matrix:inv` |
 * | `pow`                 | square matrix, int >= 0        | repeated squaring; exponent 0 is the identity of `int` cells |
 * | `pow`                 | square matrix, int < 0         | the inverse to the power `-k`; a singular matrix is `E_RANGE` "singular" |
 * | `len`                 | matrix / vector                | the number of rows / of elements |
 * | `nth`                 | matrix, i / vector, i          | row `i` as a vector / element `i` (0-based, `E_RANGE` out of range) |
 * | `cat`                 | matrix, matrix                 | rows of the first, then rows of the second; equal column counts |
 * | `cat`                 | vector, vector                 | one longer vector; a vector joined to a matrix counts as a one-row matrix |
 * | `slice`               | matrix, from, to               | rows `[from, to)`; vector: elements; an empty slice is `E_RANGE` (no empty matrix) |
 * | `rev`                 | matrix / vector                | rows / elements in reverse order |
 *
 * Every other word (`abs`, `sqrt`, `min`, `compare`, `fpow`, ...) has no method here: the dispatcher raises `E_TYPE`.
 */
import { ForgeError, int } from "@forge/lang";
import type { ExtMethods, PrimitiveContext, Value } from "@forge/lang";
import { inverseCells } from "./linalg.js";
import type { MatrixPayload } from "./payload.js";
import {
  asColumn,
  build,
  cellOp,
  checkResultShape,
  dimsOf,
  matrixOf,
  mulCells,
  mustDecline,
  notDefined,
  refuseOver,
  shapeMismatch,
} from "./value.js";

type Method = (args: readonly Value[], ctx: PrimitiveContext) => Value | undefined;

const hintDivide = "use matrix:solve to solve a x = b or matrix:inv for the inverse (M2.4)";

/** A new matrix of the shape and the flag of `p` with `cells`. */
const sameShape = (p: MatrixPayload, cells: Value[], ctx: PrimitiveContext): Value =>
  build(p.rows, p.cols, p.vector, cells, ctx);

// ---------------------------------------------------------------------------------------------
// Arithmetic
// ---------------------------------------------------------------------------------------------

/** `+` and `-`: two matrices of one shape; anything else declines. */
function elementwise(word: "+" | "-"): Method {
  return (args, ctx) => {
    if (mustDecline(args)) return undefined;
    const a = matrixOf(args[0] as Value);
    const b = matrixOf(args[1] as Value);
    if (a === undefined || b === undefined) return undefined;
    refuseOver(ctx, a, b);
    if (a.rows !== b.rows || a.cols !== b.cols || a.vector !== b.vector) {
      throw shapeMismatch(word, a, b, a.vector !== b.vector ? "a vector and a matrix" : undefined);
    }
    const out: Value[] = new Array<Value>(a.cells.length);
    for (let i = 0; i < out.length; i++) {
      out[i] = cellOp(ctx, word, [a.cells[i] as Value, b.cells[i] as Value]);
    }
    return sameShape(a, out, ctx);
  };
}

const neg: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const a = matrixOf(args[0] as Value);
  if (a === undefined) return undefined;
  refuseOver(ctx, a);
  return sameShape(
    a,
    a.cells.map((c) => cellOp(ctx, "neg", [c])),
    ctx,
  );
};

/** The matrix `a` times or over the scalar `s`; `scalarFirst` keeps the scalar on the side it was written. */
function broadcast(
  word: "*" | "/",
  a: MatrixPayload,
  s: Value,
  scalarFirst: boolean,
  ctx: PrimitiveContext,
): Value {
  refuseOver(ctx, a);
  return sameShape(
    a,
    a.cells.map((c) => cellOp(ctx, word, scalarFirst ? [s, c] : [c, s])),
    ctx,
  );
}

/** The product of two matrices or of a vector and a matrix (a vector is a row on the left, a column on the right). */
function product(a: MatrixPayload, b: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a, b);
  if (a.vector && b.vector) {
    throw notDefined(
      "*",
      "two vectors have no product",
      "use matrix:dot for the inner product (matrix:cross for the cross product, M2.4), so that * stays associative",
    );
  }
  const left = dimsOf(a);
  const right = b.vector ? asColumn(b) : dimsOf(b);
  if (left.cols !== right.rows) {
    throw shapeMismatch(
      "*",
      a,
      b,
      "the columns of the left operand must equal the rows of the right",
    );
  }
  checkResultShape(left.rows, right.cols, ctx);
  const cells = mulCells(left, right, ctx);
  // A vector on either side gives a vector: a row times a matrix is a row, a matrix times a column is a column.
  return a.vector
    ? build(1, right.cols, true, cells, ctx)
    : b.vector
      ? build(1, left.rows, true, cells, ctx)
      : build(left.rows, right.cols, false, cells, ctx);
}

const times: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const [x, y] = args as [Value, Value];
  const a = matrixOf(x);
  const b = matrixOf(y);
  if (a !== undefined && b !== undefined) return product(a, b, ctx);
  if (a !== undefined) return broadcast("*", a, y, false, ctx);
  if (b !== undefined) return broadcast("*", b, x, true, ctx);
  return undefined;
};

const divide: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const [x, y] = args as [Value, Value];
  const a = matrixOf(x);
  if (matrixOf(y) !== undefined) {
    throw notDefined("/", "a matrix is not a divisor", hintDivide);
  }
  if (a === undefined) return undefined;
  return broadcast("/", a, y, false, ctx);
};

/** The identity of `n` rows: `int` 1 on the diagonal and `int` 0 elsewhere. */
function identityCells(n: number): Value[] {
  const cells: Value[] = new Array<Value>(n * n);
  for (let i = 0; i < cells.length; i++) cells[i] = int(i % n === Math.floor(i / n) ? 1 : 0);
  return cells;
}

const pow: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const [x, e] = args as [Value, Value];
  const a = matrixOf(x);
  if (a === undefined) {
    throw notDefined(
      "pow",
      "a matrix is not an exponent",
      "use exp of a matrix in a later release",
    );
  }
  if (matrixOf(e) !== undefined || e.tag !== "int") {
    throw notDefined(
      "pow",
      "the exponent of a matrix is an int",
      "write the exponent as an integer",
    );
  }
  if (a.vector || a.rows !== a.cols) {
    throw new ForgeError({
      code: "E_RANGE",
      message: `pow: a ${a.vector ? "vector" : `${a.rows}x${a.cols} matrix`} is not a square matrix`,
      detail: { reason: "not square", word: "pow", shape: [a.rows, a.cols] },
    });
  }
  refuseOver(ctx, a);
  let k = BigInt(e.v);
  let base = dimsOf(a);
  if (k < 0n) {
    // A negative exponent is `(inverse)^(-k)`: the inverse (E_RANGE "singular" when there is none), then the loop below.
    base = { rows: a.rows, cols: a.cols, cells: inverseCells(a, ctx) };
    k = -k;
  }
  if (k === 0n) return build(a.rows, a.cols, false, identityCells(a.rows), ctx);
  let acc: readonly Value[] | undefined;
  while (k > 0n) {
    if ((k & 1n) === 1n) {
      acc = acc === undefined ? base.cells : mulCells({ ...base, cells: acc }, base, ctx);
    }
    k >>= 1n;
    if (k > 0n) base = { rows: a.rows, cols: a.cols, cells: mulCells(base, base, ctx) };
  }
  return build(a.rows, a.cols, false, (acc as readonly Value[]).slice(), ctx);
};

// ---------------------------------------------------------------------------------------------
// Structure words, on rows (a vector: on its elements)
// ---------------------------------------------------------------------------------------------

/** The number of items a structure word counts: rows, or the elements of a vector. */
const itemsOf = (p: MatrixPayload): number => (p.vector ? p.cols : p.rows);

function indexArg(v: Value, word: string): number {
  if (v.tag !== "int") {
    throw notDefined(
      word,
      `an index is an int, got ${v.tag === "ext" ? `ext{${v.kind}}` : v.tag}`,
      "use an integer",
    );
  }
  return typeof v.v === "bigint" ? Number.MAX_SAFE_INTEGER : v.v;
}

/** The rows `[from, to)` of `p` as a matrix, or the elements `[from, to)` of a vector as a vector. */
function sliceItems(p: MatrixPayload, from: number, to: number, ctx: PrimitiveContext): Value {
  if (to === from) {
    throw new ForgeError({
      code: "E_RANGE",
      message: "a matrix has at least one row: an empty slice is not a matrix",
      detail: { reason: "empty matrix", from, to, length: itemsOf(p) },
    });
  }
  ctx.charge((to - from) * (p.vector ? 1 : p.cols));
  return p.vector
    ? build(1, to - from, true, p.cells.slice(from, to), ctx)
    : build(to - from, p.cols, false, p.cells.slice(from * p.cols, to * p.cols), ctx);
}

const outOfRange = (word: string, index: number, length: number): ForgeError =>
  new ForgeError({
    code: "E_RANGE",
    message: `${word}: index ${index} is out of range for ${length} ${length === 1 ? "item" : "items"}`,
    detail: { index, length },
  });

const len: Method = (args) => {
  if (mustDecline(args)) return undefined;
  const a = matrixOf(args[0] as Value);
  return a === undefined ? undefined : int(itemsOf(a));
};

const nth: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const a = matrixOf(args[0] as Value);
  if (a === undefined) return undefined;
  refuseOver(ctx, a);
  const i = indexArg(args[1] as Value, "nth");
  if (i < 0 || i >= itemsOf(a)) throw outOfRange("nth", i, itemsOf(a));
  if (a.vector) return a.cells[i] as Value;
  ctx.charge(a.cols);
  return build(1, a.cols, true, a.cells.slice(i * a.cols, (i + 1) * a.cols), ctx);
};

const slice: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const a = matrixOf(args[0] as Value);
  if (a === undefined) return undefined;
  refuseOver(ctx, a);
  const from = indexArg(args[1] as Value, "slice");
  const to = indexArg(args[2] as Value, "slice");
  if (from < 0 || from > to || to > itemsOf(a)) {
    throw new ForgeError({
      code: "E_RANGE",
      message: "slice bounds out of range",
      detail: { from, to, length: itemsOf(a) },
    });
  }
  return sliceItems(a, from, to, ctx);
};

const rev: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const a = matrixOf(args[0] as Value);
  if (a === undefined) return undefined;
  refuseOver(ctx, a);
  ctx.charge(a.cells.length);
  if (a.vector) return build(1, a.cols, true, a.cells.slice().reverse(), ctx);
  const out: Value[] = [];
  for (let i = a.rows - 1; i >= 0; i--) out.push(...a.cells.slice(i * a.cols, (i + 1) * a.cols));
  return build(a.rows, a.cols, false, out, ctx);
};

const cat: Method = (args, ctx) => {
  if (mustDecline(args)) return undefined;
  const a = matrixOf(args[0] as Value);
  if (a === undefined) return undefined;
  const b = matrixOf(args[1] as Value);
  if (b === undefined) {
    throw notDefined(
      "cat",
      "a matrix is joined to a matrix or a vector",
      "wrap the scalar in a vector first",
    );
  }
  refuseOver(ctx, a, b);
  ctx.charge(a.cells.length + b.cells.length);
  if (a.vector && b.vector) {
    return build(1, a.cols + b.cols, true, [...a.cells, ...b.cells], ctx);
  }
  if (a.cols !== b.cols) throw shapeMismatch("cat", a, b, "the column counts must be equal");
  return build(a.rows + b.rows, a.cols, false, [...a.cells, ...b.cells], ctx);
};

export const matrixMethods: ExtMethods<MatrixPayload> = {
  "+": elementwise("+"),
  "-": elementwise("-"),
  neg,
  "*": times,
  "/": divide,
  pow,
  len,
  nth,
  cat,
  slice,
  rev,
};
