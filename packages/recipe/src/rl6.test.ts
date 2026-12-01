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
// RL6 (RELIX-LANES section 11.2): recipe -> FL text -> recipe and recipe -> JSON -> recipe are the identity on slot
// recipes, and the issues of a slot step are attributed to the slot paths (`/left/steps/…`, `/right/steps/…`,
// `/base/steps/…`, `/step/steps/…`). The compiler half is RW3; these tests hold it to the RL6 claim.
import { describe, expect, test } from "vitest";
import { conversionCatalogue as cat } from "../test/conversions-fixture.js";
import { recipeOf } from "../test/helpers.js";
import { compileRecipe } from "./compile.js";
import { canonicalRecipe } from "./normalise.js";
import { parseRecipeText } from "./text.js";
import type { Recipe } from "./types.js";
import { validateRecipe } from "./validate.js";

const op = (name: string, extra: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...extra,
});
const lane = (...steps: unknown[]) => ({ steps });
const bad = op("regex:replace", { params: { pattern: "(", replacement: "", flags: "" } });

const fixtures: [string, Recipe][] = [
  [
    "binary, piped left",
    recipeOf([op("text:upper"), op("fx:cat", { pipe: "left", right: lane(op("text:lower")) })]),
  ],
  [
    "binary, piped right",
    recipeOf([op("text:upper"), op("fx:cat", { pipe: "right", left: lane(op("text:lower")) })]),
  ],
  [
    "binary, two lanes",
    recipeOf([
      op("fx:cat", {
        left: lane(op("text:upper")),
        right: lane(op("text:lower"), op("text:reverse")),
      }),
    ]),
  ],
  [
    "base-and-step, piped base",
    recipeOf([op("text:upper"), op("fx:then", { pipe: "base", step: lane(op("text:lower")) })]),
  ],
  [
    "base-and-step, two lanes",
    recipeOf([op("fx:then", { base: lane(op("text:lower")), step: lane(op("text:reverse")) })]),
  ],
  [
    "nested lanes, three deep, with a comment and a disabled step",
    recipeOf([
      op("text:upper"),
      op("fx:cat", {
        pipe: "left",
        right: lane(
          { kind: "comment", text: "inner" },
          op("fx:then", {
            pipe: "base",
            step: lane(
              op("fx:cat", { pipe: "right", left: lane(op("text:lower")) }),
              op("text:reverse", { disabled: true }),
            ),
          }),
        ),
      }),
    ]),
  ],
];

describe("RL6 round trips: text and JSON are the identity on slot recipes", () => {
  test.each(fixtures)("%s", (_name, recipe) => {
    const checked = validateRecipe(recipe, cat, { pins: "ignore" });
    expect(checked.ok, JSON.stringify(checked.issues)).toBe(true);
    const canonical = canonicalRecipe(recipe, cat);

    // FL text: compile, parse, same canonical recipe, same text again.
    const out = compileRecipe(recipe, cat, { pins: "ignore" });
    if (!out.ok) throw new Error(JSON.stringify(out.issues));
    const parsed = parseRecipeText(out.text, cat);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
    expect(parsed.recipe).toEqual(canonical);
    const again = compileRecipe(parsed.recipe, cat, { pins: "ignore" });
    expect(again.ok && again.text).toBe(out.text);

    // JSON: the canonical JSON text reads back as the same recipe and prints the same.
    const json = JSON.stringify(canonical, null, 2);
    const back = validateRecipe(JSON.parse(json) as unknown, cat, { pins: "ignore" });
    expect(back.ok, JSON.stringify(back.issues)).toBe(true);
    if (!back.ok) return;
    const recanon = canonicalRecipe(back.recipe, cat);
    expect(recanon).toEqual(canonical);
    expect(JSON.stringify(recanon, null, 2)).toBe(json);
  });
});

describe("RL6 error attribution: an issue inside a lane carries the slot path", () => {
  const cases: [string, unknown, string][] = [
    [
      "right lane",
      recipeOf([op("fx:cat", { pipe: "left", right: lane(op("text:lower"), bad) })]),
      "/steps/0/right/steps/1/params/pattern",
    ],
    [
      "left lane",
      recipeOf([op("fx:cat", { pipe: "right", left: lane(bad) })]),
      "/steps/0/left/steps/0/params/pattern",
    ],
    [
      "two lanes, the right one",
      recipeOf([op("fx:cat", { left: lane(op("text:upper")), right: lane(bad) })]),
      "/steps/0/right/steps/0/params/pattern",
    ],
    [
      "base lane",
      recipeOf([op("fx:then", { base: lane(bad), step: lane(op("text:lower")) })]),
      "/steps/0/base/steps/0/params/pattern",
    ],
    [
      "step lane",
      recipeOf([
        op("text:upper"),
        op("fx:then", { pipe: "base", step: lane(op("text:lower"), bad) }),
      ]),
      "/steps/1/step/steps/1/params/pattern",
    ],
    [
      "a lane nested in a lane",
      recipeOf([
        op("fx:cat", {
          pipe: "left",
          right: lane(op("fx:then", { pipe: "base", step: lane(bad) })),
        }),
      ]),
      "/steps/0/right/steps/0/step/steps/0/params/pattern",
    ],
    [
      "an unknown op in a lane",
      recipeOf([op("fx:cat", { pipe: "left", right: lane(op("no:such")) })]),
      "/steps/0/right/steps/0",
    ],
  ];

  test.each(cases)("compile: %s", (_name, recipe, path) => {
    const out = compileRecipe(recipe, cat, { pins: "ignore" });
    expect(out.ok).toBe(false);
    expect(
      out.issues.some((i) => i.path === path || i.path.startsWith(`${path}/`)),
      JSON.stringify(out.issues),
    ).toBe(true);
  });

  test("a slot key on a plain op is attributed to the key", () => {
    const plain = compileRecipe(
      recipeOf([op("text:upper", { right: lane(op("text:lower")) })]),
      cat,
      { pins: "ignore" },
    );
    expect(plain.ok).toBe(false);
    expect(plain.issues[0]).toMatchObject({ code: "bad-slot", path: "/steps/0/right" });
  });

  test("text parse: an issue in a lane is attributed to the slot path and the line", () => {
    const text = [
      "\\ forge-recipe 1",
      ": main ( bytes -- any )",
      "  [",
      "    text:lower",
      '    "(" "x" "" regex:replace',
      "  ] recipe:peek swap",
      "  [",
      "    text:upper",
      "  ] recipe:peek nip",
      "  fx:then",
      ";",
      "",
    ].join("\n");
    const res = parseRecipeText(text, cat);
    expect(res.ok).toBe(false);
    const issue = res.issues.find((i) => i.code === "bad-regex");
    expect(issue?.path).toBe("/steps/0/base/steps/1/params/pattern");
    expect(issue?.detail).toMatchObject({ line: 5 });
  });
});
