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
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Catalogue } from "@forge/ops";
import { validateRecipe } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { recipeView } from "./recipe-view.js";

const core = JSON.parse(
  readFileSync(fileURLToPath(import.meta.resolve("@forge/ops/catalogue.json")), "utf8"),
) as Catalogue;
/** Stands for the merged catalogue of a page with packs on: another version, the same ops here. */
const merged: Catalogue = { ...core, version: "ffffffffffffffff" };

describe("recipeView (PK9)", () => {
  it("replaces the version with the core version, and keeps the rest", () => {
    const view = recipeView(merged, core.version);
    expect(view.version).toBe(core.version);
    expect(view.ops).toBe(merged.ops);
    expect(merged.version).toBe("ffffffffffffffff");
  });

  it("is the same object when the version already is the core version", () => {
    expect(recipeView(core, core.version)).toBe(core);
  });

  it("a pack-free pipeline stamped with the core version has no catalogue-mismatch through the view", () => {
    const recipe = {
      forge: 1,
      catalogue: core.version,
      steps: [{ kind: "op", op: "text:upper" }],
    };
    const codes = (c: Catalogue) => validateRecipe(recipe, c).issues.map((i) => i.code);
    expect(codes(merged)).toContain("catalogue-mismatch");
    expect(codes(recipeView(merged, core.version))).not.toContain("catalogue-mismatch");
  });
});
