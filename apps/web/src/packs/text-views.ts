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
 * The text forms that packs print (RELIX-LANES section 5.3): a pack's page entry may export `textViews`, and the "View as
 * text" dialog shows one tab for each. Like viewers and helpers, the page entry is imported on first use: `registerStubs`
 * registers a source for each pack that has a page entry, and nothing loads until the dialog is opened.
 */
import { packsUsed } from "@forge/recipe";
import type { PackIndex, Recipe } from "@forge/recipe";
import type { PagePack, TextView } from "./page-types.js";

const sources = new Map<string, () => Promise<PagePack>>();
/** The packs whose page entry was read and holds no text view: the button is not offered for them again. */
const without = new Set<string>();

export function registerTextViewSource(pack: string, load: () => Promise<PagePack>): void {
  sources.set(pack, load);
}

export function removeTextViewSource(pack: string): void {
  sources.delete(pack);
  without.delete(pack);
}

/** The enabled packs that the recipe uses and that may have a text view, in order of first use. Cheap and synchronous. */
export function textViewPacks(recipe: Recipe, index: PackIndex | null): readonly string[] {
  if (index === null || sources.size === 0) return [];
  return packsUsed(recipe, index)
    .filter((u) => u.enabled && sources.has(u.pack) && !without.has(u.pack))
    .map((u) => u.pack);
}

export interface LoadedTextView {
  readonly pack: string;
  readonly view: TextView;
}

/** Loads the page entries of `packs` and returns their text views. A pack that fails to load is left out. */
export async function loadTextViews(packs: readonly string[]): Promise<readonly LoadedTextView[]> {
  const out: LoadedTextView[] = [];
  for (const pack of packs) {
    const load = sources.get(pack);
    if (load === undefined) continue;
    try {
      const page = await load();
      const factories = Object.values(page.textViews ?? {});
      if (factories.length === 0) without.add(pack);
      for (const make of factories) out.push({ pack, view: make() });
    } catch {
      // the page entry did not load: the pack's own failure reporting has said so
    }
  }
  return out;
}

/** Forgets everything. For tests. */
export function resetTextViews(): void {
  sources.clear();
  without.clear();
}
