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
 * The linear algebra of the `matrix` kind (MATH.md sections 5.5 and 6.1): `det`, `inv`, `solve`, `transpose`, `trace`,
 * `dot`, `cross` and `vnorm`. Every cell operation goes through `ctx.generic`, so each cell kind (`int`, `num`, `rat`,
 * `cplx`, later `sym`) does its own arithmetic and the results are exact whenever the cells are.
 *
 * Elimination. `det`, `inv` and `solve` use fraction-free (Bareiss) elimination: each step replaces
 * `m[i][j]` by `(piv * m[i][j] - m[i][c] * m[r][j]) / prev`, where `prev` is the pivot of the step before. The division
 * is exact by construction (every entry is a minor of the input), so a matrix of `int` cells stays `int` through
 * `det`, and the entries of `inv` and `solve` are only divided once, at the end, by the determinant. `inv` and
 * `solve` run it as Gauss-Jordan (every row but the pivot row is reduced) on the augmented matrix `[a | b]`.
 *
 * Exact division. Core `/` on two `int`s is float division, so `exactQuotient` makes the one exact division the
 * algorithm needs: two `int`s give the reduced fraction (a `rat`, demoted to an `int` when the denominator is 1);
 * every other pair goes to `ctx.generic("/")`, where `rat` and `cplx` (and a later `sym`) divide exactly.
 *
 * Pivoting and singularity (documented, no tolerance is invented).
 *  - Exact cells (no `num` anywhere): the pivot of a column is the first row, from the current row down, whose entry is
 *    not exactly zero. A column with no such row makes the matrix singular.
 *  - Any `num` cell (or a `cplx` with `num` parts): every cell is first converted to the `num` family (an `int` or `rat`
 *    by correct rounding), so the result is `num` throughout (MATH.md section 5.5), and the pivot is the entry of
 *    largest magnitude (partial pivoting; the modulus for a `cplx`), the first of equal ones. The
 *    matrix is singular only when every candidate is exactly `0.0`; a pivot that is merely small is not singular.
 *  - `det` of a singular matrix is `0` (an `int` zero for exact cells, `0.0` for `num`); `inv` and `solve` raise
 *    `E_RANGE` with `detail.reason` of `"singular"` (or `"inconsistent"` for a `solve` with no solution at all).
 *
 * Charge. Each generic call charges itself. On top, the structural work (copying the cells, a row swap, the scan for a
 * pivot) is charged as it happens, and the elimination of an `n x n` matrix costs `n^3` order of generic calls, so
 * a large one reaches `maxSteps` deterministically: the charge depends only on the input and the algorithm.
 *
 * `dot` of two `cplx` vectors is the plain bilinear sum `sum a[i] * b[i]` (no conjugation); `conj` comes from the
 * verbs of M2.5, so a Hermitian product is `dot a (conj b)` once that exists.
 */
import { ForgeError, int, num } from "@forge/lang";
import type { PrimitiveContext, Value } from "@forge/lang";
import type { CplxPayload } from "../cplx/payload.js";
import { partToNumber, result } from "../cplx/value.js";
import { isqrt } from "../rat/methods.js";
import type { RatPayload } from "../rat/payload.js";
import { chargeOps, fractionBits, reducedValue } from "../rat/value.js";
import type { MatrixPayload } from "./payload.js";
import { build, cellOp, notDefined, refuseOver, shapeMismatch } from "./value.js";

// ---------------------------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------------------------

const cplxOf = (v: Value): CplxPayload | undefined =>
  v.tag === "ext" && v.kind === "cplx" ? (v.v as CplxPayload) : undefined;

/** Whether a cell is `num` or a `cplx` of `num` parts: the cells of the float family. */
const isNumCell = (v: Value): boolean => v.tag === "num" || cplxOf(v)?.re.tag === "num";

/** Whether a cell is zero: `0`, `0.0` (either sign), a fraction with numerator 0, or a `cplx` with both parts zero. */
function isZeroCell(v: Value): boolean {
  if (v.tag === "int") return BigInt(v.v) === 0n;
  if (v.tag === "num") return v.v === 0;
  if (v.tag === "ext" && v.kind === "rat") return (v.v as RatPayload).n === 0n;
  const z = cplxOf(v);
  return z !== undefined && isZeroCell(z.re) && isZeroCell(z.im);
}

/** A cell as a member of the `num` family: an `int` or `rat` is rounded correctly, a `cplx` gets two `num` parts. */
function toNumCell(v: Value, ctx: PrimitiveContext): Value {
  if (v.tag === "num") return v;
  if (v.tag === "int") return num(partToNumber(v, ctx));
  if (v.tag === "ext" && v.kind === "rat") return num(partToNumber(v, ctx));
  const z = cplxOf(v);
  if (z !== undefined) return result(num(partToNumber(z.re, ctx)), num(partToNumber(z.im, ctx)));
  return v;
}

/** The size of a cell for choosing a pivot: an absolute value, or the modulus of a `cplx` of `num` parts. */
function magnitude(v: Value): number {
  if (v.tag === "num") return Math.abs(v.v);
  const z = cplxOf(v);
  if (z !== undefined) return Math.hypot((z.re as { v: number }).v, (z.im as { v: number }).v);
  return isZeroCell(v) ? 0 : 1;
}

/**
 * The exact quotient of two cells. Two `int`s give the reduced fraction (demoted); anything else is the generic `/`,
 * which is exact for `rat` and `cplx`. A zero divisor is `E_DIV_ZERO`.
 */
export function exactQuotient(a: Value, b: Value, ctx: PrimitiveContext): Value {
  if (a.tag === "int" && b.tag === "int") {
    const n = BigInt(a.v);
    const d = BigInt(b.v);
    chargeOps(ctx, 4, Math.max(fractionBits({ n, d: 1n }), fractionBits({ n: d, d: 1n })));
    return reducedValue(n, d, ctx);
  }
  return cellOp(ctx, "/", [a, b]);
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

const shapeText = (p: MatrixPayload): string =>
  p.vector ? `a vector of length ${p.cols}` : `a ${p.rows}x${p.cols} matrix`;

/** `E_RANGE`: a word that needs a square matrix was given something else (a vector is never square). */
function notSquare(word: string, p: MatrixPayload): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message: `${word}: ${shapeText(p)} is not a square matrix`,
    detail: { reason: "not square", word, shape: [p.rows, p.cols] },
  });
}

function singular(word: string, reason: "singular" | "inconsistent", p: MatrixPayload): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      reason === "singular"
        ? `${word}: the ${p.rows}x${p.cols} matrix is singular`
        : `${word}: the system has no solution (inconsistent)`,
    detail: { reason, word, shape: [p.rows, p.cols] },
  });
}

function requireSquare(word: string, p: MatrixPayload): void {
  if (p.vector || p.rows !== p.cols) throw notSquare(word, p);
}

// ---------------------------------------------------------------------------------------------
// Fraction-free elimination
// ---------------------------------------------------------------------------------------------

interface Eliminated {
  /** The working rows, `rows x width`, row-major. */
  readonly m: Value[];
  readonly width: number;
  /** How many columns of the left part found a pivot. */
  readonly rank: number;
  /** Whether the number of row swaps is odd. */
  readonly odd: boolean;
  /** The last pivot (the determinant of the leading block, up to sign, for a full-rank square matrix). */
  readonly last: Value;
}

/**
 * Fraction-free elimination of the first `lead` columns of the `rows x width` working matrix `m` (changed in place):
 * forward only (`jordan` false, for `det`) or Gauss-Jordan (every other row is reduced as well). A column with no pivot
 * is skipped, so `rank` can be less than `lead`.
 */
function eliminate(
  m: Value[],
  rows: number,
  width: number,
  lead: number,
  jordan: boolean,
  numeric: boolean,
  ctx: PrimitiveContext,
): Eliminated {
  let prev: Value = int(1);
  let r = 0;
  let odd = false;
  for (let c = 0; c < lead && r < rows; c++) {
    // The pivot: the first non-zero entry (exact), or the largest one (numeric), from row r down.
    ctx.charge(rows - r);
    let p = -1;
    if (numeric) {
      let best = 0;
      for (let i = r; i < rows; i++) {
        const g = magnitude(m[i * width + c] as Value);
        if (g > best) {
          best = g;
          p = i;
        }
      }
    } else {
      for (let i = r; i < rows; i++) {
        if (!isZeroCell(m[i * width + c] as Value)) {
          p = i;
          break;
        }
      }
    }
    if (p < 0) continue;
    if (p !== r) {
      ctx.charge(width);
      for (let j = 0; j < width; j++) {
        const t = m[r * width + j] as Value;
        m[r * width + j] = m[p * width + j] as Value;
        m[p * width + j] = t;
      }
      odd = !odd;
    }
    const piv = m[r * width + c] as Value;
    for (let i = jordan ? 0 : r + 1; i < rows; i++) {
      if (i === r) continue;
      const f = m[i * width + c] as Value;
      for (let j = jordan ? 0 : c + 1; j < width; j++) {
        if (j === c) continue;
        const a = cellOp(ctx, "*", [piv, m[i * width + j] as Value]);
        const b = cellOp(ctx, "*", [f, m[r * width + j] as Value]);
        m[i * width + j] = exactQuotient(cellOp(ctx, "-", [a, b]), prev, ctx);
      }
      m[i * width + c] = numeric ? num(0) : int(0);
    }
    prev = piv;
    r++;
  }
  return { m, width, rank: r, odd, last: prev };
}

/** The working copy of `cells`, in the `num` family when any cell is. */
function working(
  cells: readonly Value[],
  ctx: PrimitiveContext,
): { cells: Value[]; numeric: boolean } {
  ctx.charge(cells.length);
  const numeric = cells.some(isNumCell);
  return { cells: cells.map((c) => (numeric ? toNumCell(c, ctx) : c)), numeric };
}

/** The determinant of a square matrix. */
export function det(a: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a);
  requireSquare("det", a);
  const { cells, numeric } = working(a.cells, ctx);
  if (a.rows === 1) return cells[0] as Value;
  const e = eliminate(cells, a.rows, a.cols, a.cols, false, numeric, ctx);
  if (e.rank < a.rows) return numeric ? num(0) : int(0);
  return e.odd ? cellOp(ctx, "neg", [e.last]) : e.last;
}

/** The augmented working matrix `[a | b]` as `rows x (a.cols + b.cols)` cells. */
function augment(a: MatrixPayload, bCells: readonly Value[], bCols: number, ctx: PrimitiveContext) {
  const both = working([...a.cells, ...bCells], ctx);
  const width = a.cols + bCols;
  const m: Value[] = new Array<Value>(a.rows * width);
  for (let i = 0; i < a.rows; i++) {
    for (let j = 0; j < a.cols; j++) m[i * width + j] = both.cells[i * a.cols + j] as Value;
    for (let j = 0; j < bCols; j++) {
      m[i * width + a.cols + j] = both.cells[a.rows * a.cols + i * bCols + j] as Value;
    }
  }
  return { m, width, numeric: both.numeric };
}

/** The identity cells as `n x n`. */
function identity(n: number): Value[] {
  const out: Value[] = new Array<Value>(n * n);
  for (let i = 0; i < out.length; i++) out[i] = int(i % n === Math.floor(i / n) ? 1 : 0);
  return out;
}

/** The unknowns of a reduced system: row `i` of the right part over the common pivot, `n x bCols`. */
function readSolution(e: Eliminated, n: number, bCols: number, ctx: PrimitiveContext): Value[] {
  const out: Value[] = new Array<Value>(n * bCols);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < bCols; j++) {
      out[i * bCols + j] = exactQuotient(e.m[i * e.width + n + j] as Value, e.last, ctx);
    }
  }
  return out;
}

/** The cells of the inverse of a square matrix (`n x n`, row-major). */
export function inverseCells(a: MatrixPayload, ctx: PrimitiveContext): Value[] {
  refuseOver(ctx, a);
  requireSquare("inv", a);
  const n = a.rows;
  const { m, width, numeric } = augment(a, identity(n), n, ctx);
  const e = eliminate(m, n, width, n, true, numeric, ctx);
  if (e.rank < n) throw singular("inv", "singular", a);
  return readSolution(e, n, n, ctx);
}

/** The inverse of a square matrix, as a matrix value. */
export function inv(a: MatrixPayload, ctx: PrimitiveContext): Value {
  return build(a.rows, a.cols, false, inverseCells(a, ctx), ctx);
}

/**
 * Solves `a x = b`. `a` is `m x n` with `m >= n`; `b` a vector of length `m` (the result is a vector of length `n`) or an
 * `m x p` matrix (the result is `n x p`). A rank below `n` is singular (no or many solutions; reported as inconsistent
 * when a row of zeros in `a` meets a non-zero in `b`), and `m > n` is allowed when the extra rows agree.
 */
export function solve(a: MatrixPayload, b: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a, b);
  if (a.vector) throw notSquare("solve", a);
  const bRows = b.vector ? b.cols : b.rows;
  const bCols = b.vector ? 1 : b.cols;
  if (bRows !== a.rows) {
    throw shapeMismatch("solve", a, b, "b must have as many rows as a (a vector is a column)");
  }
  if (a.rows < a.cols) {
    throw new ForgeError({
      code: "E_RANGE",
      message: `solve: ${shapeText(a)} has fewer equations than unknowns`,
      detail: { reason: "singular", word: "solve", shape: [a.rows, a.cols] },
    });
  }
  const n = a.cols;
  const { m, width, numeric } = augment(a, b.cells, bCols, ctx);
  const e = eliminate(m, a.rows, width, n, true, numeric, ctx);
  // Rows below the rank have only zeros in the left part: a non-zero on the right has no solution.
  let bad = false;
  for (let i = e.rank; i < a.rows && !bad; i++) {
    for (let j = n; j < width; j++) {
      if (!isZeroCell(e.m[i * width + j] as Value)) {
        bad = true;
        break;
      }
    }
  }
  if (bad) throw singular("solve", "inconsistent", a);
  if (e.rank < n) throw singular("solve", "singular", a);
  const x = readSolution(e, n, bCols, ctx);
  return b.vector ? build(1, n, true, x, ctx) : build(n, bCols, false, x, ctx);
}

// ---------------------------------------------------------------------------------------------
// Structure and vector words
// ---------------------------------------------------------------------------------------------

/**
 * The transpose. A vector is always one row (M2.3), so its transpose is the `n x 1` matrix (not a vector); a matrix
 * of `r x c` gives `c x r`, never a vector (an `n x 1` matrix transposes to a `1 x n` matrix). `transpose` twice on
 * a vector therefore gives a `1 x n` matrix, not the vector.
 */
export function transpose(a: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a);
  ctx.charge(a.cells.length);
  const out: Value[] = new Array<Value>(a.cells.length);
  for (let i = 0; i < a.rows; i++) {
    for (let j = 0; j < a.cols; j++) out[j * a.rows + i] = a.cells[i * a.cols + j] as Value;
  }
  return build(a.cols, a.rows, false, out, ctx);
}

/** The sum of cells in order, without a neutral element: the first cell, then `+` each following one. */
function sum(cells: readonly Value[], ctx: PrimitiveContext): Value {
  let acc = cells[0] as Value;
  for (let i = 1; i < cells.length; i++) acc = cellOp(ctx, "+", [acc, cells[i] as Value]);
  return acc;
}

/** The trace of a square matrix: the sum of its diagonal. */
export function trace(a: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a);
  requireSquare("trace", a);
  const d: Value[] = [];
  for (let i = 0; i < a.rows; i++) d.push(a.cells[i * a.cols + i] as Value);
  return sum(d, ctx);
}

function needVectors(word: string, a: MatrixPayload, b: MatrixPayload): void {
  if (!a.vector || !b.vector) {
    throw notDefined(
      word,
      "both operands must be vectors",
      "build one with [1 2 3] or matrix:from-list",
    );
  }
}

/** The dot product of two vectors of one length: the plain sum of products (no conjugation, see the file comment). */
export function dot(a: MatrixPayload, b: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a, b);
  needVectors("dot", a, b);
  if (a.cols !== b.cols) throw shapeMismatch("dot", a, b, "the vectors must have equal length");
  const prods: Value[] = [];
  for (let i = 0; i < a.cols; i++) {
    prods.push(cellOp(ctx, "*", [a.cells[i] as Value, b.cells[i] as Value]));
  }
  return sum(prods, ctx);
}

/** The cross product of two vectors of length 3. */
export function cross(a: MatrixPayload, b: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a, b);
  needVectors("cross", a, b);
  if (a.cols !== 3 || b.cols !== 3)
    throw shapeMismatch("cross", a, b, "both vectors must have length 3");
  const [a0, a1, a2] = a.cells as [Value, Value, Value];
  const [b0, b1, b2] = b.cells as [Value, Value, Value];
  const part = (p: Value, q: Value, r: Value, s: Value): Value =>
    cellOp(ctx, "-", [cellOp(ctx, "*", [p, q]), cellOp(ctx, "*", [r, s])]);
  return build(1, 3, true, [part(a1, b2, a2, b1), part(a2, b0, a0, b2), part(a0, b1, a1, b0)], ctx);
}

/** `|x|^2` of one cell: the square of a real cell, `re^2 + im^2` of a `cplx`. */
function squareModulus(v: Value, ctx: PrimitiveContext): Value {
  const z = cplxOf(v);
  if (z === undefined) return cellOp(ctx, "*", [v, v]);
  return cellOp(ctx, "+", [cellOp(ctx, "*", [z.re, z.re]), cellOp(ctx, "*", [z.im, z.im])]);
}

/**
 * The Euclidean norm, `sqrt(sum |x|^2)`, of a vector (any matrix gives the Frobenius norm). An `int` sum that is a
 * perfect square gives an exact `int`; any other `int` sum is core's `sqrt` (a `num`); a `rat` sum goes to the `rat`
 * kind's `sqrt` (exact for a perfect square, else `E_RANGE` or `num` by `math.mode`); a `num` sum is a `num`.
 */
export function vnorm(a: MatrixPayload, ctx: PrimitiveContext): Value {
  refuseOver(ctx, a);
  const total = sum(
    a.cells.map((c) => squareModulus(c, ctx)),
    ctx,
  );
  if (total.tag === "int") {
    const n = BigInt(total.v);
    chargeOps(ctx, 2, fractionBits({ n, d: 1n }));
    const r = isqrt(n);
    if (r * r === n) return reducedValue(r, 1n, ctx);
  }
  return cellOp(ctx, "sqrt", [total]);
}
