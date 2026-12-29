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
 * Delimited text for the grid editor: what a spreadsheet puts on the clipboard, and the CSV and TSV of the Input pane
 * (UI-TOOLKIT.md section 3.7). It is the reading of RFC 4180 with any of three delimiters.
 */
import type { GridData, GridFormat, GridRead } from "../packs/page-types.js";

export type Delimiter = "," | "\t" | ";";

/** The rows of a text, or what is wrong with it. A quote opens a cell only at its start. */
export function parseDelimited(
  text: string,
  delimiter: Delimiter,
):
  | { readonly ok: true; readonly rows: string[][] }
  | { readonly ok: false; readonly message: string } {
  const rows: string[][] = [];
  let row: string[] = [];
  let line = 1;
  let i = 0;
  const lineEnd = (): boolean => text[i] === "\n" || text[i] === "\r";
  if (text === "") return { ok: true, rows };
  for (;;) {
    let cell = "";
    if (text[i] === '"') {
      const from = line;
      for (i++; ; i++) {
        const c = text[i];
        if (c === undefined)
          return { ok: false, message: `The quote on line ${from} is not closed.` };
        if (c === '"') {
          if (text[i + 1] !== '"') break;
          i++;
        }
        if (c === "\n") line++;
        cell += c;
      }
      i++;
      if (i < text.length && text[i] !== delimiter && !lineEnd()) {
        return { ok: false, message: `There is text after a closing quote on line ${line}.` };
      }
    } else {
      const start = i;
      while (i < text.length && text[i] !== delimiter && !lineEnd()) i++;
      cell = text.slice(start, i);
    }
    row.push(cell);
    if (text[i] === delimiter) {
      i++;
      continue;
    }
    rows.push(row);
    row = [];
    if (i >= text.length) break;
    i += text[i] === "\r" && text[i + 1] === "\n" ? 2 : 1;
    line++;
    // A line end at the end of the text ends the last row and starts none.
    if (i >= text.length) break;
  }
  return { ok: true, rows };
}

/** The first line of the text, for a guess at the delimiter. Line ends in quotes are rare there and do no harm. */
const firstLine = (text: string): string => /^[^\r\n]*/.exec(text)?.[0] ?? "";

const NUMBER = /^\s*[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?\s*$/;

/** Whether the first row looks like names: more rows follow, no name is empty, a number or given twice. */
export function looksNamed(rows: readonly (readonly string[])[]): boolean {
  const [first, ...rest] = rows;
  if (first === undefined || rest.length === 0) return false;
  const names = first.map((c) => c.trim());
  return names.every((n) => n !== "" && !NUMBER.test(n)) && new Set(names).size === names.length;
}

/**
 * The cells of a pasted text, or undefined when it is one cell and the browser should paste it. A tab makes a block; so
 * does a second line, which is split at commas only when every line has as many of them.
 */
export function pastedBlock(text: string): readonly (readonly string[])[] | undefined {
  if (!/[\t\r\n]/.test(text)) return undefined;
  if (text.includes("\t")) {
    const r = parseDelimited(text, "\t");
    // A stray quote in a cell: take the lines as they are.
    if (r.ok) return r.rows;
    return text
      .replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .map((l) => l.split("\t"));
  }
  const r = parseDelimited(text, ",");
  if (r.ok) {
    const width = r.rows[0]?.length ?? 0;
    if (width > 1 && r.rows.length > 1 && r.rows.every((row) => row.length === width))
      return r.rows;
    if (r.rows.length === 1 && width === 1) return r.rows;
  }
  const lines = text.replace(/\r?\n$/, "").split(/\r?\n/);
  return lines.map((l) => [l]);
}

const ENDS_WITH_LINE = "n";

function quoteFor(delimiter: Delimiter): (cell: string) => string {
  return (cell) =>
    cell.includes(delimiter) || /["\r\n]|^\s|\s$/.test(cell)
      ? `"${cell.replaceAll('"', '""')}"`
      : cell;
}

function delimitedFormat(
  label: string,
  read: (text: string) => Delimiter,
  fresh: Delimiter,
): GridFormat {
  return {
    label,
    names: "optional",
    limits: { rows: 2000, columns: 100, cells: 5000 },
    read(text): GridRead {
      if (isJson(text)) return { ok: false, message: "This is JSON, not a table." };
      const delimiter = read(text);
      const r = parseDelimited(text, delimiter);
      if (!r.ok) return r;
      const width = Math.max(...r.rows.map((row) => row.length));
      const short = r.rows.filter((row) => row.length < width).length;
      const named = looksNamed(r.rows) && r.rows[0]?.length === width;
      const [first, ...rest] = r.rows;
      return {
        ok: true,
        grid: {
          ...(named && first !== undefined ? { names: first, rows: rest } : { rows: r.rows }),
          style: delimiter + (/[\r\n]$/.test(text) ? ENDS_WITH_LINE : ""),
        },
        ...(short === 0
          ? {}
          : {
              note:
                short === 1
                  ? "One row was shorter than the others. It has empty cells at its end."
                  : `${short} rows were shorter than the others. They have empty cells at their ends.`,
            }),
      };
    },
    write(grid: GridData): string {
      const kept = ([",", ";", "\t"] as const).find((d) => grid.style?.startsWith(d));
      // A text that was read with `;` stays so as CSV; as TSV it does not.
      const delimiter = kept !== undefined && (kept === "\t") === (fresh === "\t") ? kept : fresh;
      const quote = quoteFor(delimiter);
      const table = grid.names === undefined ? grid.rows : [grid.names, ...grid.rows];
      if (table.length === 0 || table[0]?.length === 0) return "";
      const text = table
        .map((r) => (r.length === 1 && r[0] === "" ? '""' : r.map(quote).join(delimiter)))
        .join("\n");
      return grid.style?.endsWith(ENDS_WITH_LINE) ? `${text}\n` : text;
    },
    issues: () => [],
  };
}

function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

export const csvFormat: GridFormat = delimitedFormat(
  "CSV",
  (text) => {
    const line = firstLine(text);
    return line.includes(";") && !line.includes(",") ? ";" : ",";
  },
  ",",
);

export const tsvFormat: GridFormat = delimitedFormat("Tab-separated", () => "\t", "\t");

/**
 * The formats an input can be edited as, and which one its text is. `matrix` is the math pack's, when the pack is on. With
 * a text that none of them reads, or no text, the first one is the choice.
 */
export function inputFormats(
  text: string,
  matrix: GridFormat | undefined,
): { readonly formats: readonly GridFormat[]; readonly index: number } {
  const formats = [csvFormat, tsvFormat, ...(matrix === undefined ? [] : [matrix])];
  if (matrix !== undefined && text.trim() !== "" && matrix.read(text).ok) {
    return { formats, index: formats.indexOf(matrix) };
  }
  return { formats, index: firstLine(text).includes("\t") ? 1 : 0 };
}
