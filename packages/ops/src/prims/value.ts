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
 * value primitive: `_records`, a table read as a list of records. It is here, and not the FL word `table:records`,
 * so that the `value` vocabulary does not depend on the `table` vocabulary: that one pulls in the yaml, msgpack, cbor
 * and avro bridges (and deflate and list with them), 11 more vocabularies and 56 KB of FL source in every
 * pipeline that reads a value, while this word needs only the table payload.
 */
import { definePrimitive, valueHelpers } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { limitFailure } from "../prim-util.js";
import { cellAt } from "../table/payload.js";
import type { TablePayload } from "../table/payload.js";
import { valueOf } from "./table.js";

const { record } = valueHelpers;

/** One record for each row, keyed by the column names; a null cell is `null`. The same as `table:records`. */
function recordsOf(p: TablePayload, ctx: PrimitiveContext): Value[] {
  // each cell is charged by the VM when the list is returned; stop early on a table that cannot fit
  const cells = p.rows * p.columns.length;
  if (cells * 16 > ctx.limits.maxValueBytes) {
    throw limitFailure("maxValueBytes", ctx.limits.maxValueBytes, cells * 16, "table records");
  }
  const rows: Value[] = [];
  for (let i = 0; i < p.rows; i++) {
    rows.push(record(p.columns.map((c) => [c.name, valueOf(cellAt(c, i))] as const)));
  }
  return rows;
}

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive("value", "_records", "( t:ext{table} -- list )", recordsOf, {
    doc: "Private. The rows of a table as records keyed by the column names, a null cell as null.",
  }),
];
