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
// X3: an ext parameter round-trips through the three carriers of a recipe (the JSON document, the FL text and the share
// URL), and comes out as the text that went in, whatever the text holds.
import { describe, expect, test } from "vitest";
import type { ParamSpec } from "@forge/lang";
import { slotCatalogue } from "../test/helpers.js";
import { compileRecipe } from "./compile.js";
import { canonicalRecipe } from "./normalise.js";
import { decodeShare, encodeShare } from "./share.js";
import { parseRecipeText } from "./text.js";
import type { CatalogueOpView, CatalogueView, Recipe } from "./types.js";

const filter: CatalogueOpView = {
  qname: "table:filter",
  aliases: [],
  input: "ext",
  output: "ext",
  params: [
    { name: "expr", type: "ext", kind: "relix-expr", required: true, index: 1 } as ParamSpec,
  ],
  hash: "ab".repeat(32),
  needsHardKill: false,
};
const cat: CatalogueView = { version: slotCatalogue.version, ops: [...slotCatalogue.ops, filter] };

const recipeWith = (expr: string): Recipe =>
  ({
    forge: 1,
    steps: [
      { kind: "op", op: "csv:parse" },
      { kind: "op", op: "table:filter", params: { expr } },
    ],
  }) as unknown as Recipe;
const exprOf = (r: Recipe) => (r.steps[1] as unknown as { params: { expr: string } }).params.expr;

const TEXTS = [
  'age > 30 and name <> "Bob"',
  "age>30",
  "  leading and trailing  ",
  "line one\nline two\ttabbed",
  "back\\slash and `quoted` 'single'",
  "café \u{1F600} σ ∨",
  "a & b = c # d ? e%20",
  "",
];

describe("an ext parameter round-trips JSON, FL and URL", () => {
  for (const expr of TEXTS) {
    test(`${JSON.stringify(expr).slice(0, 40)}`, async () => {
      const recipe = recipeWith(expr);

      // JSON: the document survives a stringify and a parse.
      const viaJson = JSON.parse(JSON.stringify(recipe)) as Recipe;
      expect(exprOf(viaJson)).toBe(expr);

      // FL: compile to text, read the text back.
      const compiled = compileRecipe(recipe, cat, { pins: "ignore" });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.issues));
      const parsed = parseRecipeText(compiled.text, cat);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
      expect(exprOf(parsed.recipe)).toBe(expr);
      expect(parsed.recipe).toEqual(canonicalRecipe(recipe, cat));

      // URL: encode to a fragment, decode it.
      const shared = await encodeShare({ recipe }, { catalogue: cat });
      if (!shared.ok) throw new Error(shared.error.message);
      const decoded = await decodeShare(shared.fragment, { catalogue: cat });
      if (!decoded.ok) throw new Error(decoded.error.message);
      expect(exprOf(decoded.recipe)).toBe(expr);

      // And the three agree on the parameter, as canonical forms of the steps.
      const params = (r: Recipe) => (r.steps[1] as unknown as { params: unknown }).params;
      expect(params(canonicalRecipe(decoded.recipe, cat))).toEqual(params(parsed.recipe));
    });
  }
});
