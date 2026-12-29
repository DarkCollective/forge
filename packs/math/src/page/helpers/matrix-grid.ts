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
 * The grid form of a matrix (MATH.md section 9, UI-TOOLKIT.md section 3.7): `[[1, 2], [3, 4]]`, or `[1 2 3]` for a vector,
 * which stays one while it has one row. An empty cell is written as 0. No kernel is imported.
 */
import { checkMatrix } from "../../kinds/shape.js";

/** The part of the page's grid contract that a matrix uses (the page owns the types; these agree with them). */
export interface GridData {
  readonly names?: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly style?: string;
}

export interface GridIssue {
  readonly severity: "error" | "note";
  readonly message: string;
  readonly row?: number;
  readonly column?: number;
}

const VECTOR = "vector";
const REAL = String.raw`\d+(?:\/\d+|(?:\.\d+)?(?:[eE][+-]?\d+)?)`;
/** An integer, a fraction, a decimal or a complex number, as the kind's `fromText` reads a cell. */
const CELL = new RegExp(`^-?(?:${REAL}|(?:${REAL})?i|${REAL}[+-](?:${REAL})?i)$`);

function read(
  text: string,
):
  | { readonly ok: true; readonly grid: GridData }
  | { readonly ok: false; readonly message: string } {
  const shape = checkMatrix(text);
  if (!shape.ok) return { ok: false, message: shape.message };
  // The shape holds, so the brackets only say where a row ends.
  const inner = text.trim().slice(1, -1).trim();
  const nested = inner.startsWith("[");
  const rows = (
    nested ? [...inner.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1] as string) : [inner]
  ).map((row) => row.split(/[\s,]+/).filter((cell) => cell !== ""));
  return { ok: true, grid: { rows, ...(nested ? {} : { style: VECTOR }) } };
}

/** A cell the kind takes: no zero under a fraction line, no decimal past the largest double. */
function isCell(text: string): boolean {
  return (
    CELL.test(text) &&
    !/\/0+(?!\d)/.test(text) &&
    (text.match(/[\d.]+[eE][+-]?\d+/g) ?? []).every((n) => Number.isFinite(Number(n)))
  );
}

const value = (cell: string): string => cell.trim() || "0";

function write(grid: GridData): string {
  const rows = grid.rows.map((row) => row.map(value));
  if (rows.length === 0 || rows[0]?.length === 0) return "";
  if (grid.style === VECTOR && rows.length === 1) return `[${(rows[0] as string[]).join(" ")}]`;
  return `[${rows.map((row) => `[${row.join(", ")}]`).join(", ")}]`;
}

function issues(grid: GridData): readonly GridIssue[] {
  const out: GridIssue[] = [];
  let empty = 0;
  grid.rows.forEach((cells, row) => {
    cells.forEach((cell, column) => {
      const text = cell.trim();
      if (text === "") empty++;
      else if (!isCell(text)) {
        const message = `"${text}" is not a number. Type one such as 5, -7/2, 0.25 or 3+4i.`;
        out.push({ severity: "error", message, row, column });
      }
    });
  });
  if (empty > 0) {
    const message = `${empty === 1 ? "An empty cell is" : `${empty} empty cells are`} written as 0.`;
    out.push({ severity: "note", message });
  }
  return out;
}

export const matrixFormat = {
  label: "Matrix",
  names: "none",
  limits: { rows: 256, columns: 256, cells: 4096, chars: 65_536 },
  hint: "Type a whole number, a fraction, a decimal or a complex number in each cell.",
  read,
  write,
  issues,
} as const;
