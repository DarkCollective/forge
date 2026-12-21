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
 * What the rest of the app reads of the pack state (PACKS.md sections 5.3 and 5.4). Pure: no registry, no store, no DOM.
 */
import type { Catalogue } from "@forge/ops";
import type { CatalogueOptionView, PackIndex } from "@forge/recipe";
import { recipeView } from "../bake/recipe-view.js";
import type { PackView } from "../bake/closure.js";
import type { AppState, PacksState } from "../state/types.js";

/** The state of a build before the store has been read: nothing enabled, no index. */
export const INITIAL_PACKS: PacksState = Object.freeze({
  ready: false,
  status: Object.freeze({}),
  message: Object.freeze({}),
  enabled: Object.freeze([]) as readonly string[],
  index: null,
  coreVersion: null,
  persistent: true,
});

/**
 * The catalogue that goes to `validateRecipe`, `encodeShare` and `compileRecipe`: the merged catalogue with the core
 * version when a pack is on (decision PK9), and the catalogue itself otherwise, so a build with packs off behaves as
 * it did before packs. `undefined` until the catalogue is ready.
 */
export function recipeCatalogue(state: AppState): (Catalogue & CatalogueOptions) | undefined {
  const c = state.catalogue;
  if (c.status !== "ready") return undefined;
  const { enabled, coreVersion, index } = state.packs;
  const base =
    enabled.length === 0 || coreVersion === null
      ? c.catalogue
      : recipeView(c.catalogue, coreVersion);
  // The pipeline options (RECIPES.md section 3.1, v1.4) of the enabled packs: what `validateRecipe` checks `options` against.
  const options = (index?.optionDecls ?? []).filter(
    (o) => o.pack !== undefined && index?.enabled.has(o.pack),
  );
  return options.length === 0 ? base : { ...base, options };
}

/** The `options` member that the recipe layer reads from its catalogue view. */
interface CatalogueOptions {
  readonly options?: readonly CatalogueOptionView[];
}

/** The `packs` option of the recipe layer: present only when the build has packs. */
export function packOptions(state: AppState): { readonly packs?: PackIndex } {
  const index = state.packs.index;
  return index === null ? {} : { packs: index };
}

/** What the bake controller needs (closure loading, PACKS.md section 4.4). */
export function packView(state: AppState): PackView {
  const { index, enabled } = state.packs;
  return index === null
    ? { vocabs: new Map(), enabled: [] }
    : { vocabs: index.vocabs, enabled, ...(index.tags === undefined ? {} : { tags: index.tags }) };
}
