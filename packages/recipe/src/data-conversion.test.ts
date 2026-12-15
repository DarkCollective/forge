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
// RECIPES.md section 5.3, "Data into text": the compiler inserts `recipe:as-data` before a step that takes `str` or
// `bytes`, and before a container, when the data above may be an int, num, bool, record, list or `any`.
import { describe, expect, test } from "vitest";
import { conversionCatalogue } from "../test/conversions-fixture.js";
import { op as catOp, recipeOf, seed } from "../test/helpers.js";
import { compileRecipe } from "./compile.js";
import { planConversions } from "./conversions.js";
import { canonicalRecipe } from "./normalise.js";
import { parseRecipeText } from "./text.js";
import type { CatalogueView } from "./types.js";

const cat: CatalogueView = {
  version: "00000000000000a3",
  ops: [
    ...seed.ops,
    catOp("value:get", "any", "any", [{ name: "path", type: "str" }]),
    catOp("value:from-json", "str", "any", []),
    catOp("sub:solve", "bytes", "record", []),
    catOp("an:count", "str", "int", []),
    catOp("an:score", "bytes", "num", []),
    catOp("an:flag", "bytes", "bool", []),
    catOp("an:split", "str", "list", []),
    catOp("any:id", "any", "any", []),
    catOp("an:text", "str", "str", []),
    catOp("an:bytes", "bytes", "bytes", []),
    catOp("tx:len", "list", "int", []),
  ],
};

const step = (name: string, extra: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...extra,
});
const plan = (steps: unknown[], catalogue: CatalogueView = cat) =>
  planConversions(recipeOf(steps), catalogue).map((c) => `${c.at} ${c.path} ${c.op} ${c.from}`);
const text = (steps: unknown[]): string => {
  const out = compileRecipe(recipeOf(steps), cat, { pins: "ignore" });
  if (!out.ok) throw new Error(JSON.stringify(out.issues));
  return out.text;
};

describe("recipe:as-data (RECIPES.md section 5.3)", () => {
  test("the cryptanalysis example: a record, value:get, then a text op", () => {
    const steps = [
      step("sub:solve"),
      step("value:get", { params: { path: "plaintext" } }),
      step("text:lower"),
    ];
    // value:get takes any, so only the text op after it needs the word
    expect(plan(steps)).toEqual(["before /steps/2 recipe:as-data any"]);
    expect(text(steps)).toBe(
      [
        "\\ forge-recipe 1",
        ": main ( bytes -- any )",
        "  sub:solve",
        '  "plaintext" value:get',
        "  recipe:as-data  \\ @implicit",
        "  text:lower",
        ";",
        "",
      ].join("\n"),
    );
  });

  test("each statically typed output that is not text gets the word; str, bytes and any-input ops do not", () => {
    expect(plan([step("an:count"), step("text:lower")])).toEqual([
      "before /steps/1 recipe:as-data int",
    ]);
    expect(plan([step("an:score"), step("text:upper")])).toEqual([
      "before /steps/1 recipe:as-data num",
    ]);
    expect(plan([step("an:flag"), step("text:upper")])).toEqual([
      "before /steps/1 recipe:as-data bool",
    ]);
    expect(plan([step("an:split"), step("an:bytes")])).toEqual([
      "before /steps/1 recipe:as-data list",
    ]);
    // a text output, a bytes output and the input itself are already text
    expect(
      plan([step("text:lower"), step("an:text"), step("an:bytes"), step("text:upper")]),
    ).toEqual([]);
    // an op that takes any or the tag itself needs no conversion
    expect(plan([step("sub:solve"), step("any:id")])).toEqual([]);
    expect(plan([step("an:split"), step("tx:len")])).toEqual([]);
    // nothing is known after a disabled step or an unknown op
    expect(plan([step("sub:solve", { disabled: true }), step("text:lower")])).toEqual([]);
  });

  test("an op that takes any leaves any, so the next text op gets the word", () => {
    expect(plan([step("value:from-json"), step("any:id"), step("text:lower")])).toEqual([
      "before /steps/2 recipe:as-data any",
    ]);
  });

  test("containers get it too, and the kind after a container is unknown", () => {
    const body = [step("text:lower")];
    expect(
      plan([
        step("sub:solve"),
        {
          kind: "fork",
          split: { value: "\n", enc: "utf8" },
          join: { value: "\n", enc: "utf8" },
          steps: body,
        },
      ]),
    ).toEqual(["before /steps/1 recipe:as-data record"]);
    expect(
      plan([step("an:count"), { kind: "repeat", times: 2, steps: body }, step("text:upper")]),
    ).toEqual(["before /steps/1 recipe:as-data int"]);
    expect(
      plan([step("an:count"), { kind: "if", test: { kind: "regex", pattern: "a" }, then: body }]),
    ).toEqual(["before /steps/1 recipe:as-data int"]);
    expect(plan([step("an:count"), { kind: "subsection", pattern: "a", steps: body }])).toEqual([
      "before /steps/1 recipe:as-data int",
    ]);
    // a register body sees the data above; the data after the register is unchanged
    expect(
      plan([step("an:count"), { kind: "register", name: "r", steps: body }, step("text:upper")]),
    ).toEqual(["before /steps/1/steps/0 recipe:as-data int", "before /steps/2 recipe:as-data int"]);
    const out = text([
      step("an:count"),
      {
        kind: "fork",
        split: { value: "\n", enc: "utf8" },
        join: { value: "\n", enc: "utf8" },
        steps: body,
      },
    ]);
    expect(out).toContain("  recipe:as-data  \\ @implicit\n  recipe:as-bytes ");
  });

  test("a recipe that needs no conversion has the same text as before; the line is dropped by the parser", () => {
    const plain = text([step("text:lower"), step("text:upper")]);
    expect(plain).not.toContain("@implicit");
    const steps = [step("sub:solve"), step("text:lower")];
    const out = text(steps);
    expect(out).toContain("recipe:as-data");
    const back = parseRecipeText(out, cat);
    expect(back.ok && JSON.stringify(back.recipe)).toBe(
      JSON.stringify(canonicalRecipe(recipeOf(steps), cat)),
    );
  });

  test("it is built in: a catalogue with no conversions still gets it, and Relix conversions are unchanged", () => {
    expect(
      plan([step("sub:solve"), step("text:lower")], { version: cat.version, ops: cat.ops }),
    ).toEqual(["before /steps/1 recipe:as-data record"]);
    const withRelix: CatalogueView = { ...conversionCatalogue };
    expect(plan([step("text:lower")], withRelix)).toEqual([]);
  });
});
