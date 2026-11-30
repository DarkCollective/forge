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
 * The recipe view of the page's catalogue (PACKS.md section 5.4, decision PK9). `recipe.catalogue`, when present, is the
 * core catalogue version, so a pack-free recipe compares against the same value whatever packs are on. The page keeps
 * the merged catalogue for the ops pane, the forms and `fit`, and passes this view to `validateRecipe`, `encodeShare`,
 * `compileRecipe` and every stamp.
 */
import type { Catalogue } from "@forge/ops";

/**
 * The merged catalogue with `version` replaced by the core version. The same object when the version is already
 * that (core alone is on), so the common case costs nothing and keeps identity.
 */
export function recipeView(merged: Catalogue, coreVersion: string): Catalogue {
  return merged.version === coreVersion ? merged : { ...merged, version: coreVersion };
}
