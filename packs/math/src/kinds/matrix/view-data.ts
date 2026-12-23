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
 * The `view` of the `matrix` kind (UI-TOOLKIT.md section 1.2: structured-clone-safe, run in the Worker): the shape,
 * whether every cell is exact, and the texts of the cells of the first `maxRows` rows, each at most `CELL_CHARS` code
 * units. The host asks with `maxRows` 0 for a cheap answer: no cell text is made then. The work is bounded: at most 4096
 * cells, and a number of thousands of digits is not written out to show its first ones.
 */
import { getExtKind } from "@forge/lang";
import type { Value } from "@forge/lang";
import { bitLength } from "../../kernel/bigint.js";
import type { MatrixView } from "../../page/matrix-view.js";
import { isPlusZero } from "../cplx/payload.js";
import type { CplxPayload } from "../cplx/payload.js";
import type { RatPayload } from "../rat/payload.js";
import { cellText } from "./payload.js";
import type { MatrixPayload } from "./payload.js";

/** The most code units of the text of a cell; a longer text is cut and ends in "…". */
export const CELL_CHARS = 48;

/** The decimal text of `n`, or (for a very long one) its leading digits, more than `CELL_CHARS` of them. */
function intHead(n: bigint): string {
  const abs = n < 0n ? -n : n;
  // log10(2) rounded down, so that the estimate never exceeds the number of digits
  const digits = Math.floor((bitLength(abs) - 1) * 0.30102);
  const drop = digits - CELL_CHARS - 1;
  if (drop <= 0) return String(n);
  return `${n < 0n ? "-" : ""}${abs / 10n ** BigInt(drop)}`;
}

/** Whether a part of a complex number is too long to be worth writing out. */
function isLong(v: Value): boolean {
  const long = (n: bigint): boolean => bitLength(n < 0n ? -n : n) > 4 * CELL_CHARS;
  if (v.tag === "int") return long(BigInt(v.v));
  if (v.tag !== "ext") return false;
  const r = v.v as RatPayload;
  return long(r.n) || long(r.d);
}

/** The text of a cell, or enough of it to be cut: longer than `CELL_CHARS` when and only when the whole text is. */
function cellHead(v: Value): string {
  if (v.tag === "int") return intHead(BigInt(v.v));
  if (v.tag === "ext" && v.kind === "rat") {
    const { n, d } = v.v as RatPayload;
    const top = intHead(n);
    return d === 1n || top.length > CELL_CHARS ? top : `${top}/${intHead(d)}`;
  }
  if (v.tag === "ext" && v.kind === "cplx") {
    const { re, im } = v.v as CplxPayload;
    // a part of more than 192 bits has more than CELL_CHARS digits: its head is all that can be shown
    if (isLong(re) || isLong(im)) {
      const head = isPlusZero(re) ? cellHead(im) : cellHead(re);
      return head.length > CELL_CHARS ? head : `${head}${"…".repeat(CELL_CHARS)}`;
    }
  }
  return cellText(v, CELL_CHARS + 1);
}

/** The first `n` code units of `s`, not ending inside a surrogate pair. */
function head(s: string, n: number): string {
  const last = s.charCodeAt(n - 1);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? n - 1 : n);
}

/** Whether a cell is exact; null for a kind that this pack does not know. */
function isExact(v: Value): boolean | null {
  if (v.tag === "int") return true;
  if (v.tag === "num") return false;
  if (v.tag !== "ext") return null;
  if (v.kind === "rat") return true;
  if (v.kind !== "cplx" || getExtKind("cplx") === undefined) return null;
  const { re, im } = v.v as CplxPayload;
  return isExact(re) === true && isExact(im) === true;
}

function exactness(cells: readonly Value[]): boolean | null {
  let all: boolean | null = true;
  for (const c of cells) {
    const e = isExact(c);
    if (e === false) return false;
    if (e === null) all = null;
  }
  return all;
}

export function matrixView(p: MatrixPayload, o: { readonly maxRows: number }): MatrixView {
  const shown = Math.max(0, Math.min(o.maxRows, p.rows));
  let cut = false;
  const cells: string[][] = [];
  for (let i = 0; i < shown; i++) {
    const row: string[] = [];
    for (let j = 0; j < p.cols; j++) {
      const text = cellHead(p.cells[i * p.cols + j] as Value);
      if (text.length > CELL_CHARS) {
        cut = true;
        row.push(`${head(text, CELL_CHARS - 1)}…`);
      } else row.push(text);
    }
    cells.push(row);
  }
  return {
    rows: p.rows,
    cols: p.cols,
    vector: p.vector,
    exact: exactness(p.cells),
    cells,
    cut,
  };
}
