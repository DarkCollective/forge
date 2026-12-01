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
 * The "include data" option of View as Relix (RELIX.md section 9.1 and RQ6): a table that is a `relix:input` tab is written
 * as an inline table of at most MAX_DATA_ROWS rows, so that the script runs on its own in JVM Relix. The tab's bytes are
 * read here with the same formats as `relix:input` (csv, tsv, json, ndjson), without the engine and without a bake. Cells
 * are written as text in a CSV inline table, which the engine reads back with its own type inference.
 */

/** The most rows of one table that "include data" writes (T34). */
export const MAX_DATA_ROWS = 200;

export type DataFormat = "csv" | "tsv" | "json" | "ndjson";

export interface DataTable {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly string[])[];
  /** The rows before the cap. */
  readonly total: number;
}

function delimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i] as string;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

function fromObjects(items: readonly unknown[]): { columns: string[]; rows: string[][] } | null {
  const columns: string[] = [];
  for (const it of items) {
    if (typeof it !== "object" || it === null || Array.isArray(it)) return null;
    for (const k of Object.keys(it)) if (!columns.includes(k)) columns.push(k);
  }
  return {
    columns,
    rows: items.map((it) => columns.map((k) => scalar((it as Record<string, unknown>)[k]))),
  };
}

/** The table a tab holds, or null when it cannot be read in that format. */
export function readTable(
  bytes: Uint8Array,
  format: DataFormat,
  header: boolean,
): DataTable | null {
  const text = new TextDecoder().decode(bytes).replace(/^\uFEFF/, "");
  let columns: string[];
  let rows: string[][];
  try {
    if (format === "csv" || format === "tsv") {
      const all = delimited(text, format === "csv" ? "," : "\t");
      const first = all[0];
      if (first === undefined) return null;
      columns = header ? first : first.map((_c, i) => `c${i + 1}`);
      rows = header ? all.slice(1) : all;
    } else if (format === "json") {
      const v: unknown = JSON.parse(text);
      const r = fromObjects(Array.isArray(v) ? (v as unknown[]) : [v]);
      if (r === null) return null;
      ({ columns, rows } = r);
    } else {
      const r = fromObjects(
        text
          .split(/\r?\n/)
          .filter((l) => l.trim() !== "")
          .map((l) => JSON.parse(l) as unknown),
      );
      if (r === null) return null;
      ({ columns, rows } = r);
    }
  } catch {
    return null;
  }
  if (columns.length === 0 || columns.some((c) => c.trim() === "")) return null;
  const width = columns.length;
  const fixed = rows.map((r) => Array.from({ length: width }, (_x, i) => r[i] ?? ""));
  return { columns, rows: fixed.slice(0, MAX_DATA_ROWS), total: fixed.length };
}

const cellText = (s: string): string =>
  /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;

/** The inline table in the CSV form (`name := csv[ ... ];`), which quotes what a cell may hold. */
export function csvTable(t: DataTable): string {
  const line = (cells: readonly string[]): string => cells.map(cellText).join(",");
  return [line(t.columns), ...t.rows.map(line)].join("\n");
}
