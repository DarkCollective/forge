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
 * What the `matrix` methods and words share: reading an operand, building a result under the run's caps, the errors
 * of a shape mismatch, and the cell arithmetic. Every operation on cells goes through `ctx.generic` (MATH.md
 * section 4.2), so a cell of `int`, `num`, `rat`, `cplx` (and later `qty` and `sym`) is added and multiplied by its own
 * kind's method. Each `ctx.generic` call charges one step, which is the charge of this kind (MATH.md section 4.3): a
 * product of an `r x n` and an `n x m` matrix is `r * m * (2n - 1)` calls, and nothing else is charged on top.
 *
 * M2.4 (`det`, `inv`, `solve`, `transpose`, `trace`, `dot`, `cross`, `vnorm`) imports from here: `matrixOf`, `build`,
 * `cellOp`, `mulCells`, `dimsOf` and the error constructors.
 */
import { ForgeError, ext } from "@forge/lang";
import type { GenericWord, PrimitiveContext, Value } from "@forge/lang";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { checkShape, isScalar, matrixPayload, maxCellsOf } from "./payload.js";
import type { MatrixPayload } from "./payload.js";

/** The payload of a `matrix` value, or `undefined` for any other value. */
export function matrixOf(v: Value): MatrixPayload | undefined {
  return v.tag === "ext" && v.kind === "matrix" ? (v.v as MatrixPayload) : undefined;
}

/**
 * Whether a method must decline: the decline rule of MATH.md section 5.3, or an operand that is neither a number, a
 * ranked kind below `matrix` nor a matrix (a `str`, a `list`, a `bool`, a `record`).
 */
export function mustDecline(args: readonly Value[]): boolean {
  if (declineAbove(RANK.matrix, args)) return true;
  return args.some((a) => matrixOf(a) === undefined && !isScalar(a));
}

/** A rectangle of cells, row-major: a matrix, or a vector read as a row or as a column. */
export interface Dims {
  readonly rows: number;
  readonly cols: number;
  readonly cells: readonly Value[];
}

/** The dimensions of a matrix as it is (a vector is `1 x n`). */
export const dimsOf = (p: MatrixPayload): Dims => p;

/** A vector read as a column, `n x 1`: the right operand of a matrix product. */
export const asColumn = (p: MatrixPayload): Dims => ({
  rows: p.cols,
  cols: 1,
  cells: p.cells,
});

/** The matrix value of a shape and fresh cells, held to the caps of the run (`E_LIMIT_VALUE`). The matrix is never demoted. */
export function build(
  rows: number,
  cols: number,
  vector: boolean,
  cells: Value[],
  ctx: PrimitiveContext,
): Value {
  return ext("matrix", matrixPayload(rows, cols, vector, cells, maxCellsOf(ctx.limits)));
}

/** Checks a result shape against the caps before any cell is computed, so a refused product does no work. */
export function checkResultShape(rows: number, cols: number, ctx: PrimitiveContext): void {
  checkShape(rows, cols, maxCellsOf(ctx.limits));
}

/**
 * Refuses an operand over the cap of the run (`E_LIMIT_VALUE`) before any work is done. A literal or a parameter is
 * parsed without the limits of the run, so a matrix over the untrusted cap can reach a method; every method calls this
 * first, which makes such a matrix fail at once instead of after the work on it.
 */
export function refuseOver(
  ctx: PrimitiveContext,
  ...ps: readonly { rows: number; cols: number }[]
): void {
  for (const p of ps) checkShape(p.rows, p.cols, maxCellsOf(ctx.limits));
}

const shapeOf = (p: { rows: number; cols: number; vector?: boolean }): string =>
  `${p.rows}x${p.cols}${p.vector === true ? " vector" : ""}`;

/** `E_RANGE`: two operands whose shapes do not fit the word. `detail.shape` is `{ left, right }` as `[rows, cols]`. */
export function shapeMismatch(
  word: string,
  a: { rows: number; cols: number; vector?: boolean },
  b: { rows: number; cols: number; vector?: boolean },
  why?: string,
): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message: `${word}: the shapes ${shapeOf(a)} and ${shapeOf(b)} do not fit${why === undefined ? "" : ` (${why})`}`,
    detail: {
      reason: "shape mismatch",
      word,
      shape: { left: [a.rows, a.cols], right: [b.rows, b.cols] },
    },
  });
}

/** `E_TYPE` with a hint, for an operation a matrix does not have. */
export function notDefined(word: string, why: string, hint: string): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message: `${word}: ${why}; ${hint}`,
    detail: { word, hint },
  });
}

/** One generic operation on cells; the result must again be a scalar (a method of a lower kind cannot return a matrix). */
export function cellOp(ctx: PrimitiveContext, word: GenericWord, args: readonly Value[]): Value {
  const r = ctx.generic(word, args);
  if (!isScalar(r)) {
    throw new ForgeError({
      code: "E_TYPE",
      message: `matrix: the cell operation ${word} gave ${r.tag === "ext" ? `ext{${r.kind}}` : r.tag}, not a scalar`,
      detail: { word },
    });
  }
  return r;
}

/**
 * The product of two rectangles, `a.rows x b.cols` cells, row-major. Each cell is `a[i,0] * b[0,j]` plus the further
 * products in order of `k`, so no neutral element is added and the kind of each cell is what the products give. The
 * caller has checked `a.cols = b.rows` and the result shape.
 */
export function mulCells(a: Dims, b: Dims, ctx: PrimitiveContext): Value[] {
  const out: Value[] = new Array<Value>(a.rows * b.cols);
  const n = a.cols;
  for (let i = 0; i < a.rows; i++) {
    for (let j = 0; j < b.cols; j++) {
      let acc = cellOp(ctx, "*", [a.cells[i * n] as Value, b.cells[j] as Value]);
      for (let k = 1; k < n; k++) {
        const t = cellOp(ctx, "*", [a.cells[i * n + k] as Value, b.cells[k * b.cols + j] as Value]);
        acc = cellOp(ctx, "+", [acc, t]);
      }
      out[i * b.cols + j] = acc;
    }
  }
  return out;
}
