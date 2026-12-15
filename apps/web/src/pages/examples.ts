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
// The Examples pages (UI.md section 8.3): the share link of an example. The link is made with the app's own encoder against
// the catalogue the app has with the example's packs on, so it opens the recipe and the data exactly as the example has
// them. Pure apart from the share encoding (async, no I/O). The page markup is in examples-page.ts, the files of an example
// are read by examples-fs.ts, and examples.test.ts checks all of it.
import { mergeCatalogues } from "@forge/packs";
import type { Catalogue } from "@forge/ops";
import { decodeShare, encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";

/** The recipe, the main input and the named tabs of one example, as committed in its directory. */
export interface ExampleSources {
  readonly recipe: Recipe;
  readonly input: Uint8Array | null;
  readonly tabs: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}

/**
 * The catalogue the app encodes a share link against when packs are on: the core catalogue merged with the fragments of the
 * packs (the pipeline's packs and their `requires` closure), carrying the core version (PACKS.md decision PK9), as
 * `recipeCatalogue` of the app does. With no fragment it is the core catalogue.
 */
export function catalogueWithPacks(core: Catalogue, fragments: readonly Catalogue[]): Catalogue {
  return fragments.length === 0
    ? core
    : { ...mergeCatalogues(core, fragments), version: core.version };
}

/** `catalogueWithPacks` for one pack's fragment, as the Relix pack's own link tests call it. */
export function catalogueWithPack(core: Catalogue, fragment: Catalogue): Catalogue {
  return catalogueWithPacks(core, [fragment]);
}

/** The share fragment (no leading `#`) that opens the example: the recipe, its main input if any and its tabs. */
export async function exampleFragment(
  sources: ExampleSources,
  catalogue: Catalogue,
): Promise<string> {
  const result = await encodeShare(
    {
      recipe: sources.recipe,
      ...(sources.input === null ? {} : { input: sources.input }),
      tabs: sources.tabs.map((t) => ({ name: t.name, bytes: t.bytes })),
    },
    { catalogue },
  );
  if (!result.ok) throw new Error(`examples: the link cannot be made: ${result.error.message}`);
  return result.fragment;
}

/**
 * Whether a fragment opens the same recipe, input and tabs as the example now has. The bytes of a fragment depend on the
 * compressor, so the fragment is compared by what it says and not byte by byte. Returns the reasons it differs, or [].
 */
export async function fragmentDiffers(
  committed: string,
  sources: ExampleSources,
  catalogue: Catalogue,
): Promise<string[]> {
  const now = await decodeShare(await exampleFragment(sources, catalogue), {
    catalogue,
    pins: "strict",
  });
  const then = await decodeShare(committed, { catalogue, pins: "strict" });
  if (!now.ok) return [`the example's own link does not decode: ${now.error.message}`];
  if (!then.ok) return [`the link on the page does not decode: ${then.error.message}`];
  const out: string[] = [];
  if (JSON.stringify(then.recipe) !== JSON.stringify(now.recipe)) {
    out.push("the pipeline in the link is not the pipeline of the example (or its pins are stale)");
  }
  const text = (t: ExampleSources["tabs"] | undefined): string =>
    JSON.stringify((t ?? []).map((x) => [x.name, [...x.bytes]]));
  if (text(then.tabs) !== text(now.tabs)) out.push("the tabs in the link are not the tabs");
  const bytes = (b: Uint8Array | undefined): string =>
    JSON.stringify(b === undefined ? null : [...b]);
  if (bytes(then.input) !== bytes(now.input)) {
    out.push("the main input in the link is not the input");
  }
  return out;
}
