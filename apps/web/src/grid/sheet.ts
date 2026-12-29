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
 * The state of the grid editor (UI-TOOLKIT.md section 3.7), without the DOM: text cells, the edits, undo and redo. Every
 * edit gives a new sheet; the rows it did not touch are shared.
 *
 * The editor may hold rows and columns that nobody asked for (an empty grid has a few to type in). `kept` counts the ones
 * that came from the text or that the person added; blank ones past them are left out of the result.
 */
import type { GridData, GridIssue } from "../packs/page-types.js";

export interface Sheet {
  /** Absent when the columns are numbered. */
  readonly names: readonly string[] | undefined;
  readonly rows: readonly (readonly string[])[];
  readonly columns: number;
  readonly style: string | undefined;
  readonly kept: { readonly rows: number; readonly columns: number };
}

/** A cell; `row` is -1 for a name. */
export interface Cell {
  readonly row: number;
  readonly column: number;
}

/** The size of an empty grid. */
export const BLANK_ROWS = 3;
export const BLANK_COLUMNS = 3;

const blankRow = (columns: number): string[] => new Array<string>(columns).fill("");

export function blankSheet(named: boolean): Sheet {
  return {
    names: named ? blankRow(BLANK_COLUMNS) : undefined,
    rows: Array.from({ length: BLANK_ROWS }, () => blankRow(BLANK_COLUMNS)),
    columns: BLANK_COLUMNS,
    style: undefined,
    kept: { rows: 0, columns: 0 },
  };
}

/** The sheet of a grid as a format read it. A short row is filled up. */
export function sheetOf(grid: GridData): Sheet {
  const columns = Math.max(1, grid.names?.length ?? 0, ...grid.rows.map((r) => r.length));
  const fill = (row: readonly string[]): readonly string[] =>
    row.length === columns ? row : [...row, ...blankRow(columns - row.length)];
  return {
    names: grid.names === undefined ? undefined : fill(grid.names),
    rows: grid.rows.map(fill),
    columns,
    style: grid.style,
    kept: { rows: grid.rows.length, columns },
  };
}

const isBlank = (cell: string | undefined): boolean => cell === undefined || cell.trim() === "";

/** The grid that the sheet stands for: without the blank rows and columns at its ends that are not kept. */
export function gridOf(sheet: Sheet): GridData {
  let rows = sheet.rows.length;
  while (rows > sheet.kept.rows && (sheet.rows[rows - 1] as readonly string[]).every(isBlank))
    rows--;
  const used = sheet.rows.slice(0, rows);
  let columns = sheet.columns;
  while (
    columns > sheet.kept.columns &&
    isBlank(sheet.names?.[columns - 1]) &&
    used.every((r) => isBlank(r[columns - 1]))
  ) {
    columns--;
  }
  return {
    ...(sheet.names === undefined ? {} : { names: sheet.names.slice(0, columns) }),
    rows: columns === 0 ? [] : used.map((r) => (r.length === columns ? r : r.slice(0, columns))),
    ...(sheet.style === undefined ? {} : { style: sheet.style }),
  };
}

export function isBlankSheet(sheet: Sheet): boolean {
  return (sheet.names ?? []).every(isBlank) && sheet.rows.every((r) => r.every(isBlank));
}

export function cellText(sheet: Sheet, at: Cell): string {
  return (at.row < 0 ? sheet.names?.[at.column] : sheet.rows[at.row]?.[at.column]) ?? "";
}

const replaced = <T>(list: readonly T[], i: number, value: T): T[] =>
  list.map((x, j) => (j === i ? value : x));
const inserted = <T>(list: readonly T[], i: number, value: T): T[] => [
  ...list.slice(0, i),
  value,
  ...list.slice(i),
];
const without = <T>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i);

export function setCell(sheet: Sheet, at: Cell, text: string): Sheet {
  if (cellText(sheet, at) === text) return sheet;
  if (at.row < 0) {
    if (sheet.names === undefined) return sheet;
    return { ...sheet, names: replaced(sheet.names, at.column, text) };
  }
  const row = sheet.rows[at.row];
  if (row === undefined) return sheet;
  return { ...sheet, rows: replaced(sheet.rows, at.row, replaced(row, at.column, text)) };
}

/**
 * A new blank row at `at`, which moves the rows from there on down. `keep` is false for a row that is only offered to type
 * in: while it is blank it is not part of the result.
 */
export function insertRow(sheet: Sheet, at: number, keep = true): Sheet {
  return {
    ...sheet,
    rows: inserted(sheet.rows, at, blankRow(sheet.columns)),
    kept: keep ? { ...sheet.kept, rows: Math.max(sheet.kept.rows, at) + 1 } : sheet.kept,
  };
}

export function insertColumn(sheet: Sheet, at: number): Sheet {
  return {
    ...sheet,
    names: sheet.names === undefined ? undefined : inserted(sheet.names, at, ""),
    rows: sheet.rows.map((r) => inserted(r, at, "")),
    columns: sheet.columns + 1,
    kept: { ...sheet.kept, columns: Math.max(sheet.kept.columns, at) + 1 },
  };
}

export function deleteRow(sheet: Sheet, at: number): Sheet {
  if (sheet.rows[at] === undefined) return sheet;
  const kept = at < sheet.kept.rows ? sheet.kept.rows - 1 : sheet.kept.rows;
  return { ...sheet, rows: without(sheet.rows, at), kept: { ...sheet.kept, rows: kept } };
}

/** The last column stays. */
export function deleteColumn(sheet: Sheet, at: number): Sheet {
  if (sheet.columns <= 1 || at < 0 || at >= sheet.columns) return sheet;
  const kept = at < sheet.kept.columns ? sheet.kept.columns - 1 : sheet.kept.columns;
  return {
    ...sheet,
    names: sheet.names === undefined ? undefined : without(sheet.names, at),
    rows: sheet.rows.map((r) => without(r, at)),
    columns: sheet.columns - 1,
    kept: { ...sheet.kept, columns: kept },
  };
}

/** The names become the first row, or the first row becomes the names. */
export function setNamed(sheet: Sheet, named: boolean): Sheet {
  if (named === (sheet.names !== undefined)) return sheet;
  if (sheet.names !== undefined) {
    const used = !sheet.names.every(isBlank);
    return {
      ...sheet,
      names: undefined,
      rows: used ? [sheet.names, ...sheet.rows] : sheet.rows,
      kept: { ...sheet.kept, rows: sheet.kept.rows + (used ? 1 : 0) },
    };
  }
  const [first, ...rest] = sheet.rows;
  return {
    ...sheet,
    names: first ?? blankRow(sheet.columns),
    rows: rest,
    kept: { ...sheet.kept, rows: Math.max(0, sheet.kept.rows - 1) },
  };
}

/**
 * Puts a block of cells into the sheet with its first cell at `at`, and grows the sheet to hold it. A block put on the names
 * gives its first row to them.
 */
export function pasteBlock(sheet: Sheet, at: Cell, block: readonly (readonly string[])[]): Sheet {
  const width = Math.max(0, ...block.map((r) => r.length));
  if (width === 0) return sheet;
  const columns = Math.max(sheet.columns, at.column + width);
  const put = (row: readonly string[], cells: readonly string[]): string[] => {
    const out = [...row, ...blankRow(columns - row.length)];
    cells.forEach((cell, i) => (out[at.column + i] = cell));
    return out;
  };
  const height = Math.max(sheet.rows.length, at.row + block.length);
  const rows = Array.from({ length: height }, (_, r) => {
    const from = r - at.row;
    return put(sheet.rows[r] ?? [], from >= 0 ? (block[from] ?? []) : []);
  });
  return {
    ...sheet,
    names:
      sheet.names === undefined ? undefined : put(sheet.names, at.row < 0 ? (block[0] ?? []) : []),
    rows,
    columns,
    kept: {
      rows: Math.max(sheet.kept.rows, at.row + block.length),
      columns: Math.max(sheet.kept.columns, at.column + width),
    },
  };
}

/** "2 rows, 1 column", of the grid that the sheet stands for. */
export function shapeText(grid: GridData): string {
  const rows = grid.rows.length;
  const columns = grid.names?.length ?? grid.rows[0]?.length ?? 0;
  const count = (n: number, noun: string): string => `${n} ${n === 1 ? noun : `${noun}s`}`;
  return `${count(rows, "row")}, ${count(columns, "column")}`;
}

/** Where an issue is, in words: "Row 2, price". */
export function placeText(sheet: Sheet, issue: GridIssue): string {
  if (issue.column === undefined) return "";
  const name = sheet.names?.[issue.column]?.trim();
  const column = name ? name : `column ${issue.column + 1}`;
  if (issue.row === undefined || issue.row < 0) return `Name of column ${issue.column + 1}`;
  return `Row ${issue.row + 1}, ${column}`;
}

/** The most steps back. */
const MAX_UNDO = 200;

/** Undo and redo. Typing in one cell is one step until something else happens. */
export class SheetHistory {
  private past: Sheet[] = [];
  private future: Sheet[] = [];
  private typing: string | null = null;

  constructor(private now: Sheet) {}

  get sheet(): Sheet {
    return this.now;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** `typing` names the cell that a run of typing is in; the same name as last time joins the step. */
  push(next: Sheet, typing: string | null = null): boolean {
    if (next === this.now) return false;
    if (typing === null || typing !== this.typing) {
      this.past.push(this.now);
      if (this.past.length > MAX_UNDO) this.past.shift();
    }
    this.typing = typing;
    this.future = [];
    this.now = next;
    return true;
  }

  /** Ends a run of typing: the next change is a step of its own. */
  settle(): void {
    this.typing = null;
  }

  undo(): boolean {
    const back = this.past.pop();
    if (back === undefined) return false;
    this.future.push(this.now);
    this.now = back;
    this.typing = null;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.now);
    this.now = next;
    this.typing = null;
    return true;
  }
}
