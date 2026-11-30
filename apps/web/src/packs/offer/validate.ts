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
 * Judging a recipe that was not decoded from a link: a saved recipe of the library, an imported file. `decodeShare` has
 * the rule for a link (RECIPES-1.2.md section 8.3): a recipe whose only errors are `pack-not-enabled` is sound and waits
 * for the pack. This is the same rule for the other two doors, so such a recipe opens in the editor (where the banner and
 * the issue list say what is missing) instead of being refused as damaged.
 */
import { normaliseRecipe, validateRecipe } from "@forge/recipe";
import type { CatalogueView, PackIndex, Recipe, RecipeIssue } from "@forge/recipe";

export type OpenCheck =
  | {
      readonly ok: true;
      readonly recipe: Recipe;
      readonly issues: readonly RecipeIssue[];
      /** True when the recipe names ops of packs that are off: it opens with `pack-not-enabled` errors. */
      readonly needsPacks: boolean;
    }
  | { readonly ok: false; readonly issues: readonly RecipeIssue[] };

/** `validateRecipe` with the page's `PackIndex`, treating "only `pack-not-enabled` errors" as a recipe that can open. */
export function checkRecipeForOpen(
  json: unknown,
  catalogue: CatalogueView | undefined,
  packs: PackIndex | null | undefined,
): OpenCheck {
  const result = validateRecipe(
    json,
    catalogue,
    packs === null || packs === undefined ? {} : { packs },
  );
  if (result.ok) {
    return { ok: true, recipe: result.recipe, issues: result.issues, needsPacks: false };
  }
  const errors = result.issues.filter((i) => i.severity === "error");
  if (packs && errors.length > 0 && errors.every((i) => i.code === "pack-not-enabled")) {
    // Structurally sound: the validator reached the ops, so it had read the whole recipe first (as `decodeShare` relies on).
    return {
      ok: true,
      recipe: normaliseRecipe(json as Recipe),
      issues: result.issues,
      needsPacks: true,
    };
  }
  return { ok: false, issues: result.issues };
}
