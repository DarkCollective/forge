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

// RECIPES.md section 5.3, "A relation before a generic op": a catalogue op whose data input is `any` and that is not a
// source (`input:tab`, `relix:input`, `relix:recur`) gets the catalogue's relation-to-table conversion before it, read
// from the declared `atEnd` conversions and not from a name.
import { describe, expect, test } from "vitest";
import { conversionCatalogue } from "../test/conversions-fixture.js";
import { op as catOp, recipeOf } from "../test/helpers.js";
import { compileRecipe } from "./compile.js";
import { planConversions } from "./conversions.js";
import type { CatalogueView } from "./types.js";

const cat: CatalogueView = {
  ...conversionCatalogue,
  ops: [
    ...conversionCatalogue.ops,
    catOp("value:get", "any", "any", [{ name: "path", type: "str" }]),
    catOp("value:length", "any", "int", []),
    catOp("any:keep", "any", "any", []),
  ],
};

const step = (name: string, extra: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...extra,
});
const plan = (steps: unknown[], catalogue: CatalogueView = cat) =>
  planConversions(recipeOf(steps), catalogue).map(
    (c) => `${c.at} ${c.path} ${c.op} ${c.from}>${c.to}`,
  );
const get = step("value:get", { params: { path: "[0].name" } });
const select = step("relix:select", { params: { cond: "id > 1" } });

describe("a relation before a generic op", () => {
  test("a relation from a source gets the conversion before value:get, and the end has nothing more", () => {
    expect(plan([step("relix:input", { params: { tab: "a.csv" } }), get])).toEqual([
      "before /steps/1 relix:run relation>table",
    ]);
  });

  test("after a table, a relation operator and the generic op: from, then run", () => {
    expect(plan([step("csv:parse"), select, get])).toEqual([
      "before /steps/1 relix:from table>relation",
      "before /steps/2 relix:run relation>table",
    ]);
    expect(plan([step("csv:parse"), select, step("value:length")])).toEqual([
      "before /steps/1 relix:from table>relation",
      "before /steps/2 relix:run relation>table",
    ]);
  });

  test("once converted the data is a table: a second generic op, and the end, add nothing", () => {
    expect(plan([step("csv:parse"), select, step("any:keep"), get])).toEqual([
      "before /steps/1 relix:from table>relation",
      "before /steps/2 relix:run relation>table",
    ]);
  });

  test("a source is left as it is: relix:input, input:tab and relix:recur after a relation", () => {
    const run = ["end /steps/1 relix:run relation>table"];
    expect(
      plan([
        step("relix:input", { params: { tab: "a" } }),
        step("relix:recur", { params: { name: "x" } }),
      ]),
    ).toEqual(run);
    expect(
      plan([
        step("relix:input", { params: { tab: "a" } }),
        step("relix:input", { params: { tab: "b" } }),
      ]),
    ).toEqual(run);
    expect(
      plan([
        step("relix:input", { params: { tab: "a" } }),
        step("input:tab", { params: { tab: "b" } }),
      ]),
    ).toEqual([]);
  });

  test("a source that takes any and gives a relation (relix:inline) is left alone, in a lane too", () => {
    const withInline: CatalogueView = {
      ...cat,
      ops: [
        ...cat.ops,
        catOp("relix:inline", "any", "ext", [{ name: "table", type: "str" }], {
          outputKind: "relation",
        }),
      ],
    };
    const inline = step("relix:inline", { params: { table: "| a |\n|---|\n| 1 |" } });
    expect(plan([step("relix:input", { params: { tab: "a" } }), inline, get], withInline)).toEqual([
      "before /steps/2 relix:run relation>table",
    ]);
    expect(
      plan(
        [
          step("relix:input", { params: { tab: "a" } }),
          step("relix:union", { pipe: "left", right: { steps: [inline] } }),
        ],
        withInline,
      ),
    ).toEqual(["end /steps/1 relix:run relation>table"]);
  });

  test("no conversion for a table, for text, for an unknown kind or after a disabled step", () => {
    expect(plan([step("csv:parse"), get])).toEqual([]);
    expect(plan([get])).toEqual([]);
    expect(plan([step("relix:input", { params: { tab: "a" } }), step("nope:op"), get])).toEqual([]);
    expect(plan([step("relix:input", { params: { tab: "a" }, disabled: true }), get])).toEqual([]);
  });

  test("the rule comes from the catalogue: no declared atEnd conversion, no insertion", () => {
    const without: CatalogueView = {
      ...cat,
      conversions: (cat.conversions ?? []).map((c) => ({ from: c.from, to: c.to, op: c.op })),
    };
    expect(plan([step("relix:input", { params: { tab: "a" } }), get], without)).toEqual([]);
    expect(
      plan([step("relix:input", { params: { tab: "a" } }), get], { ...cat, conversions: [] }),
    ).toEqual([]);
  });

  test("another kind and conversion, declared by a catalogue, is applied the same way", () => {
    const other: CatalogueView = {
      ...cat,
      ops: [
        ...cat.ops,
        catOp("zz:make", "bytes", "ext", [], { outputKind: "frame" }),
        catOp("zz:thaw", "ext", "ext", [], { inputKind: "frame", outputKind: "grid" }),
      ],
      conversions: [
        ...(cat.conversions ?? []),
        { from: "frame", to: "grid", op: "zz:thaw", atEnd: true },
      ],
    };
    expect(plan([step("zz:make"), get], other)).toEqual(["before /steps/1 zz:thaw frame>grid"]);
  });

  test("it applies inside a register body and does not change what follows the register", () => {
    const body = [get];
    expect(
      plan([
        step("relix:input", { params: { tab: "a" } }),
        { kind: "register", name: "r", steps: body },
      ]),
    ).toEqual([
      "before /steps/1/steps/0 relix:run relation>table",
      "end /steps/1 relix:run relation>table",
    ]);
  });

  test("the canonical text has the implicit line, and the recipe still compiles", () => {
    const out = compileRecipe(
      recipeOf([step("relix:input", { params: { tab: "a.csv" } }), get]),
      cat,
      { pins: "ignore" },
    );
    if (!out.ok) throw new Error(JSON.stringify(out.issues));
    expect(out.text).toBe(
      [
        "\\ forge-recipe 1",
        ": main ( bytes -- any )",
        '  "a.csv" "csv" true relix:input',
        "  0 relix:run  \\ @implicit",
        '  "[0].name" value:get',
        ";",
        "",
      ].join("\n"),
    );
  });
});
