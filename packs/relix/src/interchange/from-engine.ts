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
 * An engine result as a Forge `table` (RELIX.md sections 5.1 and 5.3).
 *
 *   result column                                   table column
 *   NUMBER, every value integral and within 64 bits `int`
 *   NUMBER, every value survives a double           `num`
 *   NUMBER, otherwise                               `str` of the exact decimal text, origin NUMBER
 *   STRING                                          `str`
 *   BOOLEAN                                         `bool`
 *   DATE TIME TIMESTAMP TIMESTAMPTZ DURATION        `str` of the ISO text, origin of that name
 *   STRUCT, ARRAY                                   `json` of canonical JSON, origin STRUCT or ARRAY
 *   STRUCT whose cells are all `{ bytes_hex }`      `str` of lowercase hex, origin BYTES
 *   ANY, every non-null cell of one kind            the column of that kind
 *   ANY, otherwise                                  `json`, origin ANY
 *
 * A null cell is a null in the mask. The table keeps the result's column order and names. A decimal kept as text is the one
 * place a value changes shape (RELIX.md section 5.1): the origin NUMBER marks it, and `relix:from` reads it back as a NUMBER.
 */
import { plainDecimal } from "./decimal.js";
import { tableKind } from "./to-engine.js";

const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const INT64_MAX = (1n << 63n) - 1n;
const INT64_MIN = -(1n << 63n);

const TEMPORAL: ReadonlySet<string> = new Set([
  "DATE",
  "TIME",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "DURATION",
]);

interface Col {
  name: string;
  type: string;
  cells: unknown[];
}

/** One column of the faithful form of a table: its type, its origin and its JSON cells. */
interface Built {
  readonly type: "str" | "int" | "num" | "bool" | "json";
  readonly origin?: string;
  readonly cells: unknown[];
}

/** Unwraps a tagged cell of an `ANY` column (`{"k":"NUMBER","v":"3.25"}`) to its kind and value. */
function tagged(cell: unknown): { k: string; v: unknown } | null {
  if (cell !== null && typeof cell === "object" && !Array.isArray(cell)) {
    const o = cell as { k?: unknown; v?: unknown };
    if (typeof o.k === "string" && "v" in o && Object.keys(o).length === 2)
      return { k: o.k, v: o.v };
  }
  return null;
}

/** The scalar type name of an engine column type: `struct{...}` and `array<...>` name the kind and the rest is detail. */
function kindOfType(type: string): string {
  if (type.startsWith("struct")) return "STRUCT";
  if (type.startsWith("array")) return "ARRAY";
  return type;
}

/** The hex of a carrier cell `{ bytes_hex: "..." }` (RELIX.md section 5.6), or null for any other cell. */
function carrierHex(cell: unknown): string | null {
  if (cell === null || typeof cell !== "object" || Array.isArray(cell)) return null;
  const keys = Object.keys(cell);
  const hex = (cell as { bytes_hex?: unknown }).bytes_hex;
  return keys.length === 1 && typeof hex === "string" && /^(?:[0-9a-f]{2})*$/.test(hex)
    ? hex
    : null;
}

function numbersOf(cells: readonly unknown[]): Built {
  const plain = cells.map((c) => (c === null ? null : plainDecimal(String(c))));
  const present = plain.filter((c): c is string => c !== null);
  if (present.every((t) => /^-?\d+$/.test(t))) {
    const fits = present.every((t) => {
      const n = BigInt(t);
      return n >= INT64_MIN && n <= INT64_MAX;
    });
    if (fits) {
      return {
        type: "int",
        cells: plain.map((t) => {
          if (t === null) return null;
          const n = BigInt(t);
          return n >= -SAFE && n <= SAFE ? Number(n) : t;
        }),
      };
    }
  } else if (
    present.every((t) => Number.isFinite(Number(t)) && plainDecimal(String(Number(t))) === t)
  ) {
    return { type: "num", cells: plain.map((t) => (t === null ? null : Number(t))) };
  }
  // The digits do not fit a 64-bit integer or a double: keep them exactly, as text that says what it is.
  return { type: "str", origin: "NUMBER", cells: plain };
}

function jsonOf(origin: string, cells: readonly unknown[]): Built {
  return {
    type: "json",
    origin,
    cells: cells.map((c) => (c === null ? null : JSON.stringify(c))),
  };
}

/** One column of an engine result as a column of the faithful form of a table. */
function columnOf(col: Col): Built {
  let kind = kindOfType(col.type);
  let cells = col.cells;
  if (kind === "ANY") {
    const kinds = new Set<string>();
    let allTagged = true;
    for (const c of cells) {
      if (c === null) continue;
      const t = tagged(c);
      if (t === null) allTagged = false;
      else kinds.add(t.k);
    }
    if (!allTagged || kinds.size !== 1) {
      // Mixed kinds: canonical JSON of each value. A number keeps its exact decimal text as the JSON number.
      return {
        type: "json",
        origin: "ANY",
        cells: cells.map((c) => {
          if (c === null) return null;
          const t = tagged(c);
          if (t === null) return JSON.stringify(c);
          return t.k === "NUMBER" ? plainDecimal(String(t.v)) : JSON.stringify(t.v);
        }),
      };
    }
    kind = [...kinds][0] as string;
    cells = cells.map((c) => (c === null ? null : (tagged(c) as { v: unknown }).v));
  }
  switch (kind) {
    case "NUMBER":
      return numbersOf(cells);
    case "BOOLEAN":
      return { type: "bool", cells };
    case "STRING":
      return { type: "str", cells };
    case "STRUCT": {
      const hex = cells.map((c) => (c === null ? null : carrierHex(c)));
      if (cells.some((c) => c !== null) && hex.every((h, i) => h !== null || cells[i] === null)) {
        return { type: "str", origin: "BYTES", cells: hex };
      }
      return jsonOf("STRUCT", cells);
    }
    case "ARRAY":
      return jsonOf("ARRAY", cells);
    default:
      if (TEMPORAL.has(kind)) return { type: "str", origin: kind, cells };
      // Anything else the engine may add: canonical JSON, origin ANY.
      return jsonOf("ANY", cells);
  }
}

/** An engine result (`columns`, `rows`) as a `table` payload. */
export function fromEngineResult(
  columns: readonly { name: string; type: string }[],
  rows: readonly (readonly unknown[])[],
): unknown {
  const built = columns.map((c, i) =>
    columnOf({ name: c.name, type: c.type, cells: rows.map((r) => r[i] ?? null) }),
  );
  const faithful = {
    columns: columns.map((c, i) => {
      const b = built[i] as Built;
      return {
        name: c.name,
        type: b.type,
        ...(b.origin === undefined ? {} : { origin: b.origin }),
      };
    }),
    rows: rows.map((_r, ri) => built.map((b) => b.cells[ri])),
  };
  return tableKind().fromText?.(JSON.stringify(faithful));
}
