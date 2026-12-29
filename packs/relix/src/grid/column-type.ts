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
 * What Relix makes of the cells of an inline table (RELIX.md section 4.2). The engine reads the type of a column off its
 * cells and there is no way to say it in the table, so the grid editor shows the type and says when it changes a cell
 * ("007" is the number 7). The rules are the engine's, found by asking it; `test/inline-grid.test.ts` asks it again.
 */

/** How one cell reads. `broken` looks like a number to the engine, which then fails to read it. */
type CellClass = "null" | "int" | "num" | "decimal" | "integral" | "broken" | "text";

export type ColumnType = "int" | "num" | "decimal" | "str" | "";

/** The white space the engine drops at the ends of a cell. */
export function trimCell(cell: string): string {
  return cell.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
}

const NUMBER = /^([+-]?)(\d+\.?\d*|\.\d+)(?:[eE]([+-]?\d+))?$/;
/** Texts that pass the engine's test for a number and then fail to parse: `1f`, `NaN`, `1e2.5`. */
const BROKEN =
  /^[+-]?(?:NaN|Infinity)$|^[+-]?(?:\d+\.?\d*|\.\d+)(?:(?:[eE][+-]?\d+)?[dDfF]|[eE][+-]?\d+[.eE][\d.eE+-]*)$/;

const MAX_INT = "9223372036854775807";
const MIN_INT = "9223372036854775808";

/** The digits of a number without zeros at either end, and the power of ten of the last one. */
function normal(text: string): { neg: boolean; digits: string; exp: number } {
  const m = NUMBER.exec(text) as RegExpExecArray;
  const [whole = "", fraction = ""] = (m[2] as string).split(".");
  const all = (whole + fraction).replace(/^0+/, "");
  const digits = all.replace(/0+$/, "");
  if (digits === "") return { neg: false, digits: "", exp: 0 };
  return {
    neg: m[1] === "-",
    digits,
    exp: Number(m[3] ?? 0) - fraction.length + (all.length - digits.length),
  };
}

function classOf(cell: string): CellClass {
  const text = trimCell(cell);
  if (text === "" || /^null$/i.test(text)) return "null";
  if (BROKEN.test(text)) return "broken";
  if (!NUMBER.test(text)) return "text";
  const n = normal(text);
  if (n.exp >= 0) {
    if (n.digits === "") return "int";
    const size = n.digits.length + n.exp;
    if (size < MAX_INT.length) return "int";
    if (size === MAX_INT.length) {
      const value = n.digits + "0".repeat(n.exp);
      if (value <= (n.neg ? MIN_INT : MAX_INT)) return "int";
    }
    return "integral";
  }
  return isDouble(text) ? "num" : "decimal";
}

/** True when the nearest double prints as the same number, so that nothing is lost by using it. */
function isDouble(text: string): boolean {
  const x = Number(text);
  if (!Number.isFinite(x)) return false;
  const a = normal(text);
  const b = normal(String(x));
  return a.neg === b.neg && a.digits === b.digits && a.exp === b.exp;
}

export interface ColumnReading {
  readonly type: ColumnType;
  /** The rows whose cell the engine cannot read. */
  readonly broken: readonly number[];
  /** The rows whose number loses characters that may matter: leading zeros, a plus sign. */
  readonly changed: readonly { readonly row: number; readonly to: string }[];
}

/** The number as the engine shows it, for a cell with a leading zero or plus sign. */
function shown(cell: string): string | undefined {
  const text = trimCell(cell);
  if (!/^(?:\+|-?0\d)/.test(text)) return undefined;
  const to = text.replace(/^\+/, "").replace(/^(-?)0+(?=\d)/, "$1");
  return to === text ? undefined : to;
}

/** Reads a column as the engine does: numbers when every cell that is not empty is one, else text. */
export function readColumn(cells: readonly string[]): ColumnReading {
  const classes = cells.map(classOf);
  const used = classes.filter((c) => c !== "null");
  if (used.length === 0) return { type: "", broken: [], changed: [] };
  if (used.includes("text")) return { type: "str", broken: [], changed: [] };
  const broken = classes.flatMap((c, row) => (c === "broken" ? [row] : []));
  const changed = cells.flatMap((cell, row) => {
    const to = classes[row] === "null" ? undefined : shown(cell);
    return to === undefined ? [] : [{ row, to }];
  });
  if (broken.length > 0) return { type: "", broken, changed: [] };
  let type: ColumnType = "decimal";
  if (used.every((c) => c === "int")) type = "int";
  else if (used.some((c) => c === "num" || c === "decimal")) {
    const doubles = cells.every((cell, row) => classes[row] === "null" || isDouble(trimCell(cell)));
    if (doubles) type = "num";
  }
  return { type, broken, changed };
}
