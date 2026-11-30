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
 * The additive D2 amendment of RELIX.md section 2.1: the `origin` annotation of a column and the `json` column kind.
 */
import { describe, expect, test } from "vitest";
import { tableKind } from "./kind.js";
import { buildPayload } from "./payload.js";
import type { TablePayload } from "./payload.js";
import { readFaithful, writeFaithful, writeJson } from "./text.js";

const annotated = (): TablePayload =>
  buildPayload(3, [
    { name: "d", type: "str", cells: ["2026-01-02", null, ""], origin: "DATE" },
    {
      name: "s",
      type: "str",
      cells: ['{"a":[1,null]}', "[1,2]", null],
      origin: "STRUCT",
      json: true,
    },
    { name: "n", type: "int", cells: [1n, null, 3n], origin: "NUMBER" },
  ]);

describe("origin and json columns (RELIX.md section 2.1)", () => {
  test("the text form carries both and reads back equal", () => {
    const p = annotated();
    const text = writeFaithful(p, Number.POSITIVE_INFINITY);
    expect(JSON.parse(text).columns).toEqual([
      { name: "d", type: "str", origin: "DATE" },
      { name: "s", type: "json", origin: "STRUCT" },
      { name: "n", type: "int", origin: "NUMBER" },
    ]);
    expect(tableKind.equals(readFaithful(text), p)).toBe(true);
  });

  test("a column without them is written as before", () => {
    const p = buildPayload(1, [{ name: "a", type: "int", cells: [1n] }]);
    expect(writeFaithful(p, Number.POSITIVE_INFINITY)).toBe(
      '{"columns":[{"name":"a","type":"int"}],"rows":[[1]]}',
    );
  });

  test("equality sees origin and the json flag, and sizeOf charges the origin", () => {
    const p = annotated();
    const plain = buildPayload(3, [
      { name: "d", type: "str", cells: ["2026-01-02", null, ""] },
      { name: "s", type: "str", cells: ['{"a":[1,null]}', "[1,2]", null] },
      { name: "n", type: "int", cells: [1n, null, 3n] },
    ]);
    expect(tableKind.equals(p, plain)).toBe(false);
    expect(p.size).toBeGreaterThan(plain.size);
    const onlyFlag = buildPayload(1, [{ name: "s", type: "str", cells: ["1"], json: true }]);
    const noFlag = buildPayload(1, [{ name: "s", type: "str", cells: ["1"] }]);
    expect(tableKind.equals(onlyFlag, noFlag)).toBe(false);
    expect(tableKind.equals(annotated(), annotated())).toBe(true);
  });

  test("the viewer shows json as the type, and the cells as compact JSON text", () => {
    const view = tableKind.view?.(annotated(), { maxRows: 5 }) as {
      columns: { name: string; type: string }[];
      rows: (string | null)[][];
    };
    expect(view.columns.map((c) => c.type)).toEqual(["str", "json", "int"]);
    expect(view.rows[0]).toEqual(["2026-01-02", '{"a":[1,null]}', "1"]);
  });

  test("table:to-json embeds the value of a json column, and a null stays null", () => {
    expect(writeJson(annotated(), 0)).toBe(
      '[{"d":"2026-01-02","s":{"a":[1,null]},"n":1},{"d":null,"s":[1,2],"n":null},{"d":"","s":null,"n":3}]',
    );
  });

  test("a bad header or a json cell that is not JSON is E_COERCE", () => {
    const head = (c: string, row: string): string => `{"columns":[${c}],"rows":[[${row}]]}`;
    for (const [c, row] of [
      ['{"name":"a","type":"json"}', '"{"'],
      ['{"name":"a","type":"json"}', "1"],
      ['{"name":"a","type":"str","origin":3}', '"x"'],
      ['{"name":"a","type":"str","extra":1}', '"x"'],
      ['{"name":"a","type":"date"}', '"x"'],
    ] as const) {
      expect(() => readFaithful(head(c, row))).toThrow(
        expect.objectContaining({ code: "E_COERCE" }),
      );
    }
  });
});
