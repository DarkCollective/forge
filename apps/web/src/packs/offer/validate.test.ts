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
import { describe, expect, it } from "vitest";
import { parseRecipeFile } from "../../persist/recipe-io.js";
import { fakeCatalogue } from "../fixtures.js";
import { createPackIndex } from "../model.js";
import { PACKS, core, recipeOf } from "./test-harness.js";
import { checkRecipeForOpen } from "./validate.js";

const index = (on: string[] = []) => createPackIndex(PACKS, new Set(on));

describe("checkRecipeForOpen (saved pipelines and imported files)", () => {
  it("a pipeline that names an op of a pack that is off can open: it waits for the pack", () => {
    const r = checkRecipeForOpen(recipeOf("av:one", "core:a"), core, index());
    expect(r).toMatchObject({ ok: true, needsPacks: true });
    if (r.ok) {
      expect(r.recipe.steps).toHaveLength(2);
      expect(r.issues.map((i) => i.code)).toEqual(["pack-not-enabled"]);
    }
  });

  it("a pipeline with a second kind of error is still refused", () => {
    expect(checkRecipeForOpen(recipeOf("av:one", "zz:one"), core, index())).toMatchObject({
      ok: false,
    });
    expect(checkRecipeForOpen({ forge: 2, steps: [] }, core, index())).toMatchObject({ ok: false });
  });

  it("an ordinary pipeline is as before, and with no index an op of a pack is an unknown op", () => {
    expect(checkRecipeForOpen(recipeOf("core:a"), core, index())).toMatchObject({
      ok: true,
      needsPacks: false,
    });
    expect(checkRecipeForOpen(recipeOf("av:one"), core, null)).toMatchObject({ ok: false });
    expect(checkRecipeForOpen(recipeOf("av:one"), core, undefined)).toMatchObject({ ok: false });
  });

  it("with the pack on there is nothing to wait for", () => {
    const merged = fakeCatalogue({ core: ["a", "b"], av: ["one"] });
    expect(checkRecipeForOpen(recipeOf("av:one"), merged, index(["a"]))).toMatchObject({
      ok: true,
      needsPacks: false,
    });
  });
});

describe("parseRecipeFile with the page's PackIndex", () => {
  const text = JSON.stringify(recipeOf("av:one"));

  it("accepts a file whose only errors are packs that are off, and refuses it without an index", () => {
    expect(parseRecipeFile(text, core, index())).toMatchObject({ ok: true });
    expect(parseRecipeFile(text, core)).toMatchObject({ ok: false });
  });
});
