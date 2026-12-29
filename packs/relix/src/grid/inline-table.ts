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
 * The grid form of an inline table (RELIX.md section 4.2, UI-TOOLKIT.md section 3.7). A text whose first line starts with
 * `|` is Markdown, anything else is CSV, as `fragments/templates.ts` wraps it. A Markdown table stays one while its cells
 * allow it; a cell with a `|`, a line break or an open quote needs CSV, which can quote it.
 */
import type { GridData, GridFormat, GridIssue, GridRead } from "@forge/packs/page";
import { MAX_EXPR_CHARS, checkShape } from "../kinds/relix-expr/shape.js";
import { readColumn, trimCell } from "./column-type.js";

const MARKDOWN = "markdown";

function rect(table: readonly (readonly string[])[], style?: string): GridRead {
  const [names = [], ...rows] = table;
  const bad = rows.findIndex((r) => r.length !== names.length);
  if (bad >= 0) {
    const n = (rows[bad] as readonly string[]).length;
    return {
      ok: false,
      message: `Row ${bad + 1} has ${n} ${n === 1 ? "cell" : "cells"}, but there are ${names.length} column names.`,
    };
  }
  return { ok: true, grid: { names, rows, ...(style === undefined ? {} : { style }) } };
}

function readMarkdown(text: string): GridRead {
  const table: string[][] = [];
  for (const [i, raw] of text.split("\n").entries()) {
    const line = trimCell(raw);
    if (line === "") continue;
    if (!line.startsWith("|") || !line.endsWith("|") || line.length < 2) {
      return { ok: false, message: `Line ${i + 1} does not start and end with |.` };
    }
    table.push(line.slice(1, -1).split("|").map(trimCell));
  }
  // The line of dashes under the names is optional. Later ones are rows for the reader, which the engine skips.
  return rect(
    table.filter((row, i) => i === 0 || !row.every((c) => /^-+$/.test(c))),
    MARKDOWN,
  );
}

function readCsv(text: string): GridRead {
  const table: string[][] = [];
  let row: string[] = [];
  let i = 0;
  let line = 1;
  const space = (): void => {
    while (text[i] === " " || text[i] === "\t") i++;
  };
  while (i < text.length) {
    space();
    let cell = "";
    let quoted = false;
    if (text[i] === '"') {
      quoted = true;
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
      space();
      if (i < text.length && !",\n".includes(text[i] as string)) {
        return { ok: false, message: `There is text after a closing quote on line ${line}.` };
      }
    } else {
      while (i < text.length && !",\n".includes(text[i] as string)) {
        if (text[i] === '"') {
          return { ok: false, message: `There is a quote inside a cell on line ${line}.` };
        }
        cell += text[i++];
      }
    }
    row.push(trimCell(cell));
    if (text[i] === ",") {
      i++;
      if (i === text.length) row.push("");
      else continue;
    }
    // The end of a line. A line with nothing on it is not a row.
    if (row.length > 1 || quoted || row[0] !== "") table.push(row);
    row = [];
    if (text[i] === "\n") line++;
    i++;
  }
  if (table.length === 0) return { ok: false, message: "There are no column names." };
  return rect(table);
}

/** Characters that never need a quote: nothing here opens a string, a bracket or a comment. */
const PLAIN = /^[\p{L}\p{N} _.:+%@\\-]*$/u;

/**
 * A quoted cell. The check of the text (`shape.ts`) takes a backslash before a quote for an escape, which the table does
 * not have, so a space goes after a last backslash; the engine drops the spaces at the end of a cell.
 */
function quote(cell: string): string {
  return `"${cell.replaceAll('"', '""')}${cell.endsWith("\\") ? " " : ""}"`;
}

function csvCell(cell: string): string {
  return PLAIN.test(cell) && !cell.includes("--") ? cell : quote(cell);
}

/** A name with a colon needs its quotes: `n:int` would be a name and a type, which the table of a step cannot have. */
function csvName(name: string): string {
  return name === "" || name.includes(":") ? quote(name) : csvCell(name);
}

function writeCsv(names: readonly string[], rows: readonly (readonly string[])[]): string {
  const row = (r: readonly string[]): string =>
    r.length === 1 && r[0] === "" ? '""' : r.map(csvCell).join(",");
  return [names.map(csvName).join(","), ...rows.map(row)].join("\n");
}

/** The Markdown spelling, or undefined when a cell cannot be written in it. */
function writeMarkdown(
  names: readonly string[],
  rows: readonly (readonly string[])[],
): string | undefined {
  if (names.some((n) => n.includes(":"))) return undefined;
  if ([names, ...rows].some((row) => row.some((c) => /[|\r\n]/.test(c)))) return undefined;
  // A row of dashes would be taken for the line under the names.
  if (rows.some((row) => row.every((c) => /^-+$/.test(c)))) return undefined;
  const line = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
  const text = [line(names), line(names.map(() => "---")), ...rows.map(line)].join("\n");
  const ok = checkShape(text);
  return ok.ok || [...text].length > MAX_EXPR_CHARS ? text : undefined;
}

function write(grid: GridData): string {
  const names = (grid.names ?? []).map(trimCell);
  if (names.length === 0) return "";
  const rows = grid.rows.map((r) => r.map(trimCell));
  // The engine does not take one name on its own for a CSV table; as Markdown it does.
  const markdown = grid.style === MARKDOWN || (names.length === 1 && rows.length === 0);
  return (markdown ? writeMarkdown(names, rows) : undefined) ?? writeCsv(names, rows);
}

/** At most this many notes of one kind per column: the first few say it. */
const NOTES_PER_COLUMN = 2;

function issues(grid: GridData): readonly GridIssue[] {
  const out: GridIssue[] = [];
  const names = (grid.names ?? []).map(trimCell);
  const seen = new Map<string, number>();
  if (names.length === 1 && names[0] !== "" && grid.rows.length === 0) {
    if (writeMarkdown(names, []) === undefined) {
      const message = "Relix cannot read this name without a row under it. Add a row.";
      out.push({ severity: "error", message, row: -1, column: 0 });
    }
  }
  names.forEach((name, column) => {
    [name, ...grid.rows.map((r) => trimCell(r[column] ?? ""))].forEach((cell, i) => {
      if (!cell.includes('\\"') || checkShape(quote(cell)).ok) return;
      const message = "Relix cannot read a backslash right before a quote in a table.";
      out.push({ severity: "error", message, row: i - 1, column });
    });
    const at = { row: -1, column } as const;
    const key = name.toLowerCase();
    const first = seen.get(key);
    if (name === "") {
      out.push({ severity: "error", message: "Give the column a name.", ...at });
    } else if (first !== undefined) {
      const message = `Column ${first + 1} has this name too. Capitals do not make it another name.`;
      out.push({ severity: "error", message, ...at });
    } else {
      seen.set(key, column);
    }
    const reading = readColumn(grid.rows.map((r) => r[column] ?? ""));
    for (const row of reading.broken) {
      const cell = trimCell(grid.rows[row]?.[column] ?? "");
      const message = `Relix takes "${cell}" for a number and cannot read it. It works as text when another cell of the column is text.`;
      out.push({ severity: "error", message, row, column });
    }
    for (const { row, to } of reading.changed.slice(0, NOTES_PER_COLUMN)) {
      const cell = trimCell(grid.rows[row]?.[column] ?? "");
      const message = `${cell} becomes the number ${to}, because every cell of the column is a number.`;
      out.push({ severity: "note", message, row, column });
    }
  });
  return out;
}

export const inlineTableFormat: GridFormat = {
  label: "Relix table",
  names: "required",
  limits: { rows: 500, columns: 64, cells: 2000, chars: MAX_EXPR_CHARS },
  hint: "Relix reads the type of a column from its cells. An empty cell is null.",
  read(text) {
    // The engine ends every line with a line feed, inside a cell too.
    const lines = text.replace(/\r\n?/g, "\n");
    return lines.trimStart().startsWith("|") ? readMarkdown(lines) : readCsv(lines);
  },
  write,
  issues,
  columnTypes: (grid) =>
    (grid.names ?? []).map((_, c) => readColumn(grid.rows.map((r) => r[c] ?? "")).type),
};
