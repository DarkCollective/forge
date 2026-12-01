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
 * The gate of "View as Relix", on its own so that the page entry can use it without the printer or the engine.
 */
import type { ViewRecipe } from "./build.js";

/** True when the recipe has an enabled `relix:` step on its main line. */
export function hasRelixSteps(recipe: ViewRecipe): boolean {
  return recipe.steps.some(
    (s) => s.kind === "op" && s.disabled !== true && (s.op ?? "").startsWith("relix:"),
  );
}
