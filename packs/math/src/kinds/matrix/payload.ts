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
 * The payload of the `matrix` kind (MATH.md sections 5.1 and 5.6) and its text form.
 *
 * Payload: `{ rows, cols, vector, cells, bytes }`, frozen. `cells` is row-major and holds `rows * cols` scalars: an
 * `int`, a `num`, or an `ext` of a kind that has a rank below `matrix` (MATH.md section 5.1, the containment rule: a
 * matrix never holds a matrix). `bytes` is computed once at construction, so `sizeOf` is O(1).
 *
 * Shape rules (decided here, MATH.md sections 5.6 and 14 MD7):
 *  - a matrix has at least one row and one column; there is no empty matrix and no zero-row slice;
 *  - at most 256 rows and 256 columns, at most 4096 cells (1024 when the run is untrusted, see `maxCellsOf`);
 *  - `vector = true` marks a flat sequence of `n >= 1` elements, stored as ONE ROW (`rows = 1`, `cols = n`). A column
 *    of numbers is a matrix with `cols = 1`, not a vector. Only this file and `value.ts` know the flag's meaning, so
 *    a change to MD7 (a separate kind, or one-column matrices) stays local to the `matrix` directory.
 *
 * Text form (also `fromText`, the literal `matrix"..."` and a pipeline parameter):
 *  - a matrix is `[[1, 2], [3, 4]]`: rows in brackets, separated by `,`, inside outer brackets; the cells of a row are
 *    separated by `,` and/or white space. The text written is `, ` between cells and between rows.
 *  - a vector is `[1 2 3]`: one level of brackets. The text written is single spaces. Commas are accepted on input.
 *  - a cell is written in the text form of its own kind and has no white space: `3`, `-2`, `1.5` (a `num` always has a
 *    `.` or an exponent), `1/3`, `2+3i`. A cell read from text is DEMOTED (a `4/2` cell is the `int` 2, a `3+0i` cell
 *    the `int` 3); the matrix itself is never demoted. Only the four kinds `int`, `num`, `rat` and `cplx` can be read
 *    from text in this work package; a cell of another kind (`qty`, `sym`, later) is written in its own text form but
 *    has no reader here.
 *  - `[]`, `[[]]`, a row with no cells, a ragged matrix (rows of different lengths) and a nested matrix cell are
 *    `E_COERCE` with `detail.offset` at the first offending character (the `[` of the ragged row); more than 256
 *    rows or columns, or more cells than the cap, is `E_LIMIT_VALUE`.
 */
import { DEFAULT_LIMITS, ForgeError, ext, getExtKind, int, num } from "@forge/lang";
import type { Limits, Value } from "@forge/lang";
import { bitLength } from "../../kernel/bigint.js";
import { RANK } from "@forge/packs/kernel";
import { isPlusZero, parseCplx } from "../cplx/payload.js";
import { parseRat } from "../rat/payload.js";

export interface MatrixPayload {
  readonly rows: number;
  readonly cols: number;
  readonly vector: boolean;
  readonly cells: readonly Value[];
  readonly bytes: number;
}

/** The most cells a matrix holds (MATH.md section 5.6). */
export const MAX_CELLS = 4096;
/** The most cells in an untrusted run. */
export const MAX_CELLS_UNTRUSTED = 1024;
/** The most code units in the text of a matrix (MATH.md section 10). */
export const MAX_TEXT = 65_536;
/** The most rows, and the most columns. */
export const MAX_SIDE = 256;

/**
 * The cell cap of a run. The language has no flag for an untrusted run: the baker gives such a run a tighter
 * `maxValueBytes` (`UNTRUSTED_LIMITS`), so a run whose value limit is below the default is held to 1024 cells. A run
 * with the default limits (a trusted one, Node, tests) gets 4096.
 */
export function maxCellsOf(limits: Pick<Limits, "maxValueBytes">): number {
  return limits.maxValueBytes < DEFAULT_LIMITS.maxValueBytes ? MAX_CELLS_UNTRUSTED : MAX_CELLS;
}

// ---------------------------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------------------------

/** The rank of an `ext` cell's kind, or `undefined` (unregistered or unranked). */
const rankOf = (v: Value): number | undefined =>
  v.tag === "ext" ? getExtKind(v.kind)?.rank : undefined;

/** Whether a value may be a cell, or the operand of a scalar broadcast: a plain number or a ranked kind below `matrix`. */
export function isScalar(v: Value): boolean {
  if (v.tag === "int" || v.tag === "num") return true;
  const r = rankOf(v);
  return r !== undefined && r < RANK.matrix;
}

/** The bytes a cell holds, conservatively (16 for the `Value` itself). */
function cellBytes(v: Value): number {
  if (v.tag === "num") return 16;
  if (v.tag === "int") return 16 + Math.ceil(bitLength(BigInt(v.v)) / 8);
  if (v.tag === "ext") return 16 + (getExtKind(v.kind)?.sizeOf(v.v) ?? 0);
  return 16;
}

/** Two cells are equal: the same tag and value, or the same kind and the kind's own `equals`. */
export function cellEquals(a: Value, b: Value): boolean {
  if (a.tag !== b.tag) return false;
  if (a.tag === "int") return BigInt(a.v) === BigInt((b as typeof a).v);
  if (a.tag === "num") return a.v === (b as typeof a).v;
  if (a.tag === "ext") {
    const k = (b as typeof a).kind;
    return a.kind === k && (getExtKind(k)?.equals(a.v, (b as typeof a).v) ?? false);
  }
  return false;
}

const describe = (v: Value): string => (v.tag === "ext" ? `ext{${v.kind}}` : v.tag);

// ---------------------------------------------------------------------------------------------
// Construction
// ---------------------------------------------------------------------------------------------

function limit(what: "rows" | "columns" | "cells", max: number, value: number): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `a matrix of ${value} ${what} exceeds the limit of ${max}`,
    detail: { limit: max, value, what },
  });
}

/** Checks a shape against the caps before any cell is built (`E_LIMIT_VALUE`); a side or cell count below 1 is `E_RANGE`. */
export function checkShape(rows: number, cols: number, maxCells: number = MAX_CELLS): void {
  if (rows < 1 || cols < 1) {
    throw new ForgeError({
      code: "E_RANGE",
      message: "a matrix has at least one row and one column",
      detail: { reason: "empty matrix", shape: [rows, cols] },
    });
  }
  if (rows > MAX_SIDE) throw limit("rows", MAX_SIDE, rows);
  if (cols > MAX_SIDE) throw limit("columns", MAX_SIDE, cols);
  if (rows * cols > maxCells) throw limit("cells", maxCells, rows * cols);
}

/**
 * The payload of a shape and its cells; the array is taken over and frozen (pass a fresh one). The shape is checked
 * against the caps, the count of cells against the shape, a vector against `rows = 1`, and every cell against the
 * containment rule (`E_TYPE` naming the first bad cell).
 */
export function matrixPayload(
  rows: number,
  cols: number,
  vector: boolean,
  cells: Value[],
  maxCells: number = MAX_CELLS,
): MatrixPayload {
  checkShape(rows, cols, maxCells);
  if (cells.length !== rows * cols) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: `a ${rows}x${cols} matrix needs ${rows * cols} cells, got ${cells.length}`,
    });
  }
  if (vector && rows !== 1) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: "a vector is one row",
      detail: { shape: [rows, cols] },
    });
  }
  let bytes = 64 + 8 * cells.length;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i] as Value;
    if (!isScalar(c)) {
      throw new ForgeError({
        code: "E_TYPE",
        message:
          `a matrix cell is an int, a num or a number of a kind below matrix, got ${describe(c)}` +
          " (a matrix never holds a matrix)",
        detail: { expected: "a scalar", actual: describe(c), index: i },
      });
    }
    bytes += cellBytes(c);
  }
  return Object.freeze({ rows, cols, vector, cells: Object.freeze(cells), bytes });
}

// ---------------------------------------------------------------------------------------------
// Text out
// ---------------------------------------------------------------------------------------------

function numText(x: number): string {
  const s = String(Math.abs(x));
  const body = /[.eE]/.test(s) ? s : `${s}.0`;
  return x < 0 || Object.is(x, -0) ? `-${body}` : body;
}

/** The text of one cell, in the text form of its kind, at most about `max` code units. */
export function cellText(v: Value, max: number): string {
  if (v.tag === "int") return String(v.v);
  if (v.tag === "num") return numText(v.v);
  if (v.tag === "ext") return getExtKind(v.kind)?.toText(v.v, max) ?? `<ext ${v.kind}>`;
  return "?";
}

/** The text of the payload, at most `max` code units, a cut text ending in `...`. Stops building once it is past `max`. */
export function matrixText(p: MatrixPayload, max: number): string {
  const parts: string[] = [p.vector ? "[" : "[["];
  let len = parts[0]?.length ?? 0;
  const push = (s: string): boolean => {
    parts.push(s);
    len += s.length;
    return len > max;
  };
  let cut = false;
  outer: for (let i = 0; i < p.rows; i++) {
    for (let j = 0; j < p.cols; j++) {
      const sep = j > 0 ? (p.vector ? " " : ", ") : i > 0 ? "], [" : "";
      if (sep !== "" && push(sep)) {
        cut = true;
        break outer;
      }
      if (push(cellText(p.cells[i * p.cols + j] as Value, Math.max(max - len, 0) + 4))) {
        cut = true;
        break outer;
      }
    }
  }
  if (!cut) parts.push(p.vector ? "]" : "]]");
  const t = parts.join("");
  if (t.length <= max) return t;
  return max <= 3 ? t.slice(0, Math.max(0, max)) : `${t.slice(0, max - 3)}...`;
}

// ---------------------------------------------------------------------------------------------
// Text in
// ---------------------------------------------------------------------------------------------

const coerce = (message: string, offset: number, extra?: Record<string, unknown>): ForgeError =>
  new ForgeError({
    code: "E_COERCE",
    message,
    detail: { offset, kind: "matrix", ...extra },
  });

const isSpace = (c: string | undefined): boolean =>
  c === " " || c === "\t" || c === "\n" || c === "\r";

const INTEGER_OR_FRACTION = /^-?[0-9]+(?:\/[0-9]+)?$/;
const DECIMAL = /^-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/** The cell a token names (demoted), or `E_COERCE` at `offset` plus the offset inside the token. */
function parseCell(token: string, offset: number, maxIntBits: number): Value {
  try {
    if (INTEGER_OR_FRACTION.test(token)) {
      const p = parseRat(token, maxIntBits);
      return p.d === 1n ? int(p.n, maxIntBits) : ext("rat", p);
    }
    if (DECIMAL.test(token)) {
      const x = Number(token);
      if (!Number.isFinite(x)) throw coerce("a number is too large", 0);
      return num(x);
    }
    if (token.includes("i")) {
      const p = parseCplx(token, maxIntBits);
      return isPlusZero(p.im) ? p.re : ext("cplx", p);
    }
  } catch (e) {
    if (e instanceof ForgeError && e.code === "E_COERCE") {
      const o = (e.detail as { offset?: number } | undefined)?.offset ?? 0;
      throw coerce(e.message, offset + o);
    }
    throw e;
  }
  throw coerce("a cell is an integer, a fraction, a decimal or a complex number", offset);
}

export interface ParseOptions {
  readonly maxIntBits?: number;
  readonly maxCells?: number;
}

/**
 * The payload a text names (grammar in the file comment). Linear in the text: the caps are checked as the cells are
 * read, so a hostile text builds at most `maxCells` cells before it is refused.
 */
export function parseMatrix(text: string, o: ParseOptions = {}): MatrixPayload {
  if (text.length > MAX_TEXT) {
    throw new ForgeError({
      code: "E_LIMIT_VALUE",
      message: `matrix text of ${text.length} code units exceeds the limit of ${MAX_TEXT}`,
      detail: { limit: MAX_TEXT, value: text.length, what: "text" },
    });
  }
  const maxIntBits = o.maxIntBits ?? DEFAULT_LIMITS.maxIntBits;
  const maxCells = o.maxCells ?? MAX_CELLS;
  const n = text.length;
  let i = 0;
  const skip = (): void => {
    while (i < n && isSpace(text[i])) i++;
  };

  /** Reads cells up to and including the `]` that closes the bracket opened just before `i`. */
  const readCells = (into: Value[], limitHere: number): number => {
    let count = 0;
    let sawComma = false;
    for (;;) {
      skip();
      if (i >= n) throw coerce("the text of a matrix ends too early", i);
      if (text[i] === "]") {
        if (sawComma) throw coerce("a cell is expected after a comma", i);
        i++;
        return count;
      }
      const start = i;
      while (i < n && !isSpace(text[i]) && text[i] !== "," && text[i] !== "[" && text[i] !== "]") {
        i++;
      }
      if (i === start) {
        throw coerce(
          text[i] === "["
            ? "a matrix cannot hold a matrix as a cell"
            : "a cell is expected, not a comma",
          i,
        );
      }
      if (count + 1 > MAX_SIDE) throw limit("columns", MAX_SIDE, count + 1);
      if (into.length + 1 > limitHere) throw limit("cells", maxCells, into.length + 1);
      into.push(parseCell(text.slice(start, i), start, maxIntBits));
      count++;
      sawComma = false;
      skip();
      if (text[i] === ",") {
        sawComma = true;
        i++;
      }
    }
  };

  skip();
  if (text[i] !== "[") throw coerce("a matrix starts with [", i);
  i++;
  skip();
  const cells: Value[] = [];
  if (text[i] !== "[") {
    const count = readCells(cells, maxCells);
    if (count === 0) throw coerce("a vector has at least one element", i - 1);
    skip();
    if (i < n) throw coerce("unexpected character after the matrix", i);
    return matrixPayload(1, count, true, cells, maxCells);
  }
  let rows = 0;
  let cols = 0;
  for (;;) {
    skip();
    if (text[i] !== "[") throw coerce("a row of a matrix starts with [", i);
    const rowStart = i;
    i++;
    const count = readCells(cells, maxCells);
    if (count === 0) throw coerce("a row has at least one cell", rowStart);
    if (rows === 0) cols = count;
    else if (count !== cols) {
      throw coerce(
        `a row has ${count} cells, the first row has ${cols} (a matrix is not ragged)`,
        rowStart,
        { row: rows, expected: cols, actual: count },
      );
    }
    rows++;
    if (rows > MAX_SIDE) throw limit("rows", MAX_SIDE, rows);
    skip();
    if (text[i] === ",") {
      i++;
      continue;
    }
    if (text[i] === "]") {
      i++;
      break;
    }
    throw coerce(i >= n ? "the text of a matrix ends too early" : "a comma or ] is expected", i);
  }
  skip();
  if (i < n) throw coerce("unexpected character after the matrix", i);
  return matrixPayload(rows, cols, false, cells, maxCells);
}
