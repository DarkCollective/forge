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
 * Work package R4: table interchange (RELIX.md sections 5.3 and 2.1) and the implicit lift and run that the compiler writes
 * (section 2.4). Every case goes through the real pack loader, the compiler and the engine: a table goes in as the faithful
 * text of the `table` kind, passes a Relix query, and comes back as a table.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getExtKind } from "@forge/lang";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { BakeResult } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fromEngineResult } from "../src/interchange/from-engine.js";
import { toEngineTable } from "../src/interchange/to-engine.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;

const entry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["relix"],
  kinds: ["relation", "relix-expr"],
  effects: [],
  conversions: manifest.conversions ?? [],
  load: () => import("../src/worker.js"),
};

let baker: ReturnType<typeof createBakerCore>;
beforeAll(async () => {
  baker = createBakerCore({
    packLoader: createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } }),
  });
  await baker.init({ packs: ["relix"] });
}, 120_000);
afterAll(async () => baker.dispose());

const bytes = (text: string) => new TextEncoder().encode(text);

function bake(steps: unknown[], input = ""): Promise<BakeResult> {
  return baker.bake({ forge: 1, steps }, bytes(input), { trust: "trusted" });
}

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  params,
});

function tableText(r: BakeResult): string {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  if (r.output.kind !== "ext" || r.output.extKind !== "table")
    throw new Error(`not a table: ${r.output.kind}`);
  return r.output.text;
}

/** The faithful text of a table that has a column of every kind of data, and nulls in each. */
const EVERY_TYPE = {
  columns: [
    { name: "n", type: "int" },
    { name: "big", type: "int" },
    { name: "x", type: "num" },
    { name: "dec", type: "str", origin: "NUMBER" },
    { name: "s", type: "str" },
    { name: "b", type: "bool" },
    { name: "d", type: "str", origin: "DATE" },
    { name: "t", type: "str", origin: "TIME" },
    { name: "ts", type: "str", origin: "TIMESTAMP" },
    { name: "tz", type: "str", origin: "TIMESTAMPTZ" },
    { name: "du", type: "str", origin: "DURATION" },
    { name: "st", type: "json", origin: "STRUCT" },
    { name: "ar", type: "json", origin: "ARRAY" },
    { name: "any", type: "json", origin: "ANY" },
    { name: "raw", type: "str", origin: "BYTES" },
    { name: "none", type: "str" },
  ],
  rows: [
    [
      1,
      "9007199254740993",
      0.5,
      "0.3333333333333333333333333333333333",
      "Ann",
      true,
      "2026-01-02",
      "13:40:00",
      "2026-01-02T10:00:00Z",
      "2026-01-02T10:00:00+02:00",
      "P1Y2M",
      '{"a":1,"b":[1,null,"x"]}',
      "[1,2,3]",
      "1",
      "00ff10",
      null,
    ],
    [null, null, null, null, "", null, null, null, null, null, null, null, null, '"z"', null, null],
    [
      3,
      "-9223372036854775808",
      -2.25,
      "12345678901234567890123456789",
      "Bob é",
      false,
      "1999-12-31",
      "00:00:00",
      "1999-12-31T23:59:59Z",
      "1999-12-31T23:59:59-05:00",
      "PT36H",
      '{"a":2,"b":[]}',
      "[]",
      '{"k":true}',
      "",
      null,
    ],
  ],
};

describe("every column type and nulls round-trip through a query", () => {
  test("a table passes `δ` unchanged, with its origins and json columns", async () => {
    const text = JSON.stringify(EVERY_TYPE);
    const r = await bake([op("table:from-text"), op("relix:distinct")], text);
    expect(JSON.parse(tableText(r))).toEqual(EVERY_TYPE);
  });

  test("the engine sees each column as its Relix type", async () => {
    const text = JSON.stringify(EVERY_TYPE);
    const r = await bake([op("table:from-text"), op("relix:schema")], text);
    const t = JSON.parse(tableText(r)) as { rows: string[][] };
    expect(t.rows.map((row) => `${row[0]}:${row[1]}`)).toEqual([
      "n:NUMBER",
      "big:NUMBER",
      "x:NUMBER",
      "dec:NUMBER",
      "s:STRING",
      "b:BOOLEAN",
      "d:DATE",
      "t:TIME",
      "ts:TIMESTAMP",
      "tz:TIMESTAMPTZ",
      "du:DURATION",
      "st:ANY",
      "ar:ANY",
      "any:ANY",
      "raw:ANY",
      "none:STRING",
    ]);
  });

  test("a query reads the typed cells: a date, a struct field and an array", async () => {
    const text = JSON.stringify(EVERY_TYPE);
    const r = await bake(
      [op("table:from-text"), op("relix:project", { columns: "n, Year(d) → y, st.a → a" })],
      text,
    );
    const t = JSON.parse(tableText(r)) as { columns: unknown[]; rows: unknown[][] };
    expect(t.rows).toEqual([
      [1, 2026, 1],
      [null, null, null],
      [3, 1999, 2],
    ]);
  });

  test("an unparseable cell under its origin is E_COERCE naming the column and the row", async () => {
    const text = JSON.stringify({
      columns: [{ name: "d", type: "str", origin: "DATE" }],
      rows: [["2026-01-02"], ["not a date"]],
    });
    const r = await bake([op("table:from-text"), op("relix:distinct")], text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("E_COERCE");
      expect(r.error.detail).toMatchObject({ column: "d", row: 2 });
    }
  });
});

describe("the mapping, one direction at a time", () => {
  const textOf = (t: unknown): { columns: unknown[]; rows: unknown[][] } =>
    JSON.parse(getExtKind("table")?.toText(t, Number.POSITIVE_INFINITY) as string) as {
      columns: unknown[];
      rows: unknown[][];
    };

  test("an ANY column of one kind is a column of that kind, and a column of carriers is hex with origin BYTES", () => {
    const t = textOf(
      fromEngineResult(
        [
          { name: "a", type: "ANY" },
          { name: "b", type: "ANY" },
          { name: "c", type: "ANY" },
          { name: "e", type: "ANY" },
        ],
        [
          [{ k: "DATE", v: "2026-01-02" }, { k: "STRUCT", v: { bytes_hex: "0aff" } }, 5, null],
          [null, { k: "STRUCT", v: { bytes_hex: "" } }, { k: "STRING", v: "x" }, null],
        ],
      ),
    );
    expect(t.columns).toEqual([
      { name: "a", type: "str", origin: "DATE" },
      { name: "b", type: "str", origin: "BYTES" },
      { name: "c", type: "json", origin: "ANY" },
      { name: "e", type: "json", origin: "ANY" },
    ]);
    expect(t.rows).toEqual([
      ["2026-01-02", "0aff", "5", null],
      [null, "", '"x"', null],
    ]);
  });

  test("a struct that is not a carrier stays a json column, and the engine's struct and array types name the origin", () => {
    const t = textOf(
      fromEngineResult(
        [
          { name: "s", type: "struct{a: number}" },
          { name: "a", type: "array<number>" },
          { name: "o", type: "STRUCT" },
        ],
        [[{ a: 1 }, [1, 2], { bytes_hex: "0g" }]],
      ),
    );
    expect(t.columns).toEqual([
      { name: "s", type: "json", origin: "STRUCT" },
      { name: "a", type: "json", origin: "ARRAY" },
      { name: "o", type: "json", origin: "STRUCT" },
    ]);
    expect(t.rows).toEqual([['{"a":1}', "[1,2]", '{"bytes_hex":"0g"}']]);
  });

  test("a table registers with the types of its origins, and a json column registers parsed", () => {
    const table = getExtKind("table")?.fromText?.(JSON.stringify(EVERY_TYPE));
    const e = toEngineTable(table);
    expect(e.columns.map((c) => c.type)).toEqual([
      "NUMBER",
      "NUMBER",
      "NUMBER",
      "NUMBER",
      "STRING",
      "BOOLEAN",
      "DATE",
      "TIME",
      "TIMESTAMP",
      "TIMESTAMPTZ",
      "DURATION",
      "ANY",
      "ANY",
      "ANY",
      "ANY",
      "STRING",
    ]);
    expect(e.rows[0]).toEqual([
      "1",
      "9007199254740993",
      "0.5",
      "0.3333333333333333333333333333333333",
      "Ann",
      true,
      "2026-01-02",
      "13:40:00",
      "2026-01-02T10:00:00Z",
      "2026-01-02T10:00:00+02:00",
      "P1Y2M",
      { a: 1, b: [1, null, "x"] },
      [1, 2, 3],
      1,
      { bytes_hex: "00ff10" },
      null,
    ]);
    expect(e.rows[1]?.[0]).toBeNull();
  });
});

describe("the implicit lift and run (RELIX.md section 2.4)", () => {
  const CSV = "species,legs\ncat,4\nbird,2\nant,6\n";
  const implicitOf = (r: BakeResult, path: string) =>
    r.ok ? r.steps.find((s) => s.path === path)?.implicit : undefined;

  test("a table into a relation word is lifted, and the recipe's relation is run at the end", async () => {
    const r = await bake([op("csv:parse"), op("relix:select", { cond: "legs > 3" })], CSV);
    expect(JSON.parse(tableText(r)).rows).toEqual([
      ["cat", 4],
      ["ant", 6],
    ]);
    expect(implicitOf(r, "/steps/0")).toBeUndefined();
    // the lift is written before the step that needs it, the run after the last step
    expect(implicitOf(r, "/steps/1")).toEqual([
      { op: "relix:from", from: "table", to: "relation" },
      { op: "relix:run", from: "relation", to: "table" },
    ]);
  });

  test("a relation into a table word is run first, and nothing is inserted at the end", async () => {
    const r = await bake(
      [
        op("csv:parse"),
        op("relix:select", { cond: "legs > 3" }),
        op("table:to-json", { indent: 0 }),
      ],
      CSV,
    );
    expect(r.ok && r.output.kind === "str" ? r.output.text : null).toBe(
      '[{"species":"cat","legs":4},{"species":"ant","legs":6}]',
    );
    expect(implicitOf(r, "/steps/1")).toEqual([
      { op: "relix:from", from: "table", to: "relation" },
    ]);
    expect(implicitOf(r, "/steps/2")).toEqual([{ op: "relix:run", from: "relation", to: "table" }]);
  });

  test("explicit words are not doubled", async () => {
    const r = await bake(
      [
        op("csv:parse"),
        op("relix:from", { name: "Pets" }),
        op("relix:select", { cond: "legs > 3" }),
        op("relix:run"),
      ],
      CSV,
    );
    expect(JSON.parse(tableText(r)).rows).toHaveLength(2);
    expect(r.ok && r.steps.every((s) => s.implicit === undefined)).toBe(true);
  });

  test("a relation into a bytes or str word is not run: it is E_TYPE", async () => {
    const r = await bake([op("relix:inline", { table: "| a |\n|---|\n| 1 |" }), op("hex:encode")]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_TYPE");
  });

  test("the lift names the table T1", async () => {
    const r = await bake(
      [op("csv:parse"), op("relix:select", { cond: "legs > 3" }), op("relix:>text")],
      CSV,
    );
    expect(r.ok && r.output.kind === "str" ? r.output.text : null).toBe("SELECT legs > 3 (T1)");
  });

  test("the end-of-recipe run is not added to a recipe that ends in a table", async () => {
    const r = await bake([op("csv:parse")], CSV);
    expect(r.ok && r.steps.every((s) => s.implicit === undefined)).toBe(true);
  });
});
