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
 * A Forge `table` as a Relix source (RELIX.md sections 5.2 and 5.3). The pack reads a table through the public text form of
 * the kind (`getExtKind("table")`, the faithful JSON of D2), which carries each column's `origin` and the `json` column type.
 *
 * Column types, as they go to the engine's `registerTable`:
 *
 *   table column                                    engine column and cells
 *   `int`, `num`                                    NUMBER, the cell as decimal text
 *   `bool`                                          BOOLEAN
 *   `str`, origin DATE TIME TIMESTAMP TIMESTAMPTZ   that type, the cell parsed by the engine as ISO text
 *         DURATION NUMBER
 *   `str`, origin BYTES                             ANY, each cell the carrier struct `{ bytes_hex }` (RELIX.md section 5.6)
 *   `str`, any other or no origin                   STRING
 *   `json`                                          ANY, each cell parsed into a struct, an array or a scalar
 *
 * A null cell is a null of the column's type. Core ignores `origin`, so a column that carries one this module does not know
 * is a STRING column.
 */
import { ForgeError, getExtKind } from "@forge/lang";
import { plainDecimal } from "./decimal.js";

/** The origins whose text the engine parses as a value of that type. */
const PARSED_ORIGINS: ReadonlySet<string> = new Set([
  "DATE",
  "TIME",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "DURATION",
  "NUMBER",
]);

interface FaithfulColumn {
  readonly name: string;
  readonly type: string;
  readonly origin?: string;
}

interface Faithful {
  readonly columns: readonly FaithfulColumn[];
  readonly rows: readonly (readonly unknown[])[];
}

/** The engine's `TableJson` (RELIX.md section 5.3). */
export interface EngineTable {
  columns: { name: string; type: string }[];
  rows: unknown[][];
}

/** The `table` kind, registered by the `table` vocabulary of core. */
export function tableKind() {
  const kind = getExtKind("table");
  if (kind === undefined) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: "the table kind is not registered",
      detail: { source: "relix" },
    });
  }
  return kind;
}

/** The faithful form of a table payload. */
export function faithfulOf(table: unknown): Faithful {
  return JSON.parse(tableKind().toText(table, Number.POSITIVE_INFINITY)) as Faithful;
}

/** The engine type that a `table` column registers as. */
export function engineTypeOf(c: FaithfulColumn): string {
  switch (c.type) {
    case "json":
      return "ANY";
    case "bool":
      return "BOOLEAN";
    case "int":
    case "num":
      return "NUMBER";
    default:
      if (c.origin === "BYTES") return "ANY";
      return c.origin !== undefined && PARSED_ORIGINS.has(c.origin) ? c.origin : "STRING";
  }
}

function cellOf(c: FaithfulColumn, cell: unknown, where: string): unknown {
  if (cell === null) return null;
  if (c.type === "json") {
    try {
      return JSON.parse(cell as string);
    } catch {
      throw new ForgeError({
        code: "E_COERCE",
        message: `${where}: the cell is not JSON text`,
        detail: { source: "relix", column: c.name },
      });
    }
  }
  if (c.type === "int" || c.type === "num") return plainDecimal(String(cell));
  if (c.type === "str" && c.origin === "BYTES") {
    const hex = (cell as string).toLowerCase();
    if (!/^(?:[0-9a-f]{2})*$/.test(hex)) {
      throw new ForgeError({
        code: "E_COERCE",
        message: `${where}: the cell is not hexadecimal text`,
        detail: { source: "relix", column: c.name },
      });
    }
    return { bytes_hex: hex };
  }
  return cell;
}

/** A `table` payload as the engine's `TableJson`. */
export function toEngineTable(table: unknown): EngineTable {
  const f = faithfulOf(table);
  const columns = f.columns.map((c) => ({ name: c.name, type: engineTypeOf(c) }));
  const rows = f.rows.map((row, i) =>
    row.map((cell, k) => {
      const c = f.columns[k] as FaithfulColumn;
      return cellOf(c, cell, `column '${c.name}', row ${i + 1}`);
    }),
  );
  return { columns, rows };
}
