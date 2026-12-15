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
/**
 * Paths into a record or a list, in the canonical form of `value:get` (packages/ops/README.md, "The path
 * grammar"): `$` for the root, `.name` for a key that fits the name rule, `["any key"]` (a JSON string) for
 * any other key, and `[n]` for a list index. The first segment is written with its dot too (`$.items[0].name`),
 * as the error messages of `value:get` write it, and `value:get` reads it back to the same entry.
 */

/** The root of a value. */
export const ROOT_PATH = "$";

/** The name rule of `value:get`: a key that matches is written `.key`. */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The longest path `value:get` takes (code points). */
export const MAX_PATH_LENGTH = 4096;

/** The path of the field `key` of the record at `path`. */
export function keyPath(path: string, key: string): string {
  return NAME.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

/** The path of element `index` (from 0) of the list at `path`. */
export function indexPath(path: string, index: number): string {
  return `${path}[${index}]`;
}

/** True when `value:get` takes the path: not longer than its limit (counted in code points). */
export function fitsPathLimit(path: string): boolean {
  // Only a path longer than the limit in UTF-16 units needs counting by code points.
  return path.length <= MAX_PATH_LENGTH || [...path].length <= MAX_PATH_LENGTH;
}

/**
 * The base of a register name for an entry: its last key as the name rule of registers wants it
 * (`^[a-z][a-z0-9-]{0,31}$`): lower case, any run of other characters one `-`, no leading digit or `-`, no trailing
 * `-`. A list element, a key with no letter, and the empty key give `value`.
 */
export function registerBase(lastKey: string | null): string {
  if (lastKey === null) return "value";
  const dashed = lastKey
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return dashed === "" ? "value" : dashed;
}

// ---- tables ---------------------------------------------------------------------------------------
// `value:get` reads a table as a list of records, one per row, keyed by column name (packages/ops/README.md), so a
// cell is `$[row].column` and a row is `$[row]`. The row is the index in the table's data (from 0): the view never
// sorts, and the number in its row header is that index plus one.

/** The base of the register name of a whole row. */
export const TABLE_ROW_KEY = "row";

/** The path of row `row` (from 0) of a table. */
export function tableRowPath(row: number): string {
  return indexPath(ROOT_PATH, row);
}

/** The path of the cell of column `column` (by name) in row `row` (from 0) of a table. */
export function tableCellPath(row: number, column: string): string {
  return keyPath(tableRowPath(row), column);
}

/** The event with which the table view asks the output pane for an action on a cell or a row. */
export const TABLE_ACTION_EVENT = "forge-table-action";

/** What the event carries: the action, the path, and the base of the register name (the column name, or `row`). */
export interface TableActionDetail {
  readonly action: "extract" | "register" | "copy";
  readonly path: string;
  readonly lastKey: string;
}
