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
 * Pack catalogue fragments on the page (PACKS.md section 5): fetched by the URL the generated registry holds, checked,
 * and merged with the catalogue the page has. The merge itself is `mergeCatalogues` of `@forge/packs`.
 */
import { mergeCatalogues } from "@forge/packs";
import type { Catalogue } from "@forge/ops";

export type FragmentFetcher = (url: string) => Promise<Catalogue>;

/** Fetches one fragment. The URL is the build's own; the body is checked for the shape the merge relies on. */
export async function fetchFragment(url: string): Promise<Catalogue> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = (await response.json()) as Catalogue;
  if (
    typeof data !== "object" ||
    data === null ||
    data.format !== 1 ||
    !Array.isArray(data.ops) ||
    !Array.isArray(data.vocabs)
  ) {
    throw new Error("unexpected catalogue fragment format");
  }
  return data;
}

/** The vocabularies that have at least one op in the catalogue and belong to a pack. */
export function packVocabsPresent(
  catalogue: Catalogue,
  packVocabs: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>();
  for (const op of catalogue.ops) if (packVocabs.has(op.vocab)) out.add(op.vocab);
  return out;
}

/**
 * The catalogue with the ops of the packs removed. The same object when it holds none, so core alone keeps identity.
 * The base may be the console's catalogue (core, packs it loaded and user ops), so this is what makes the merge
 * independent of which packs the base already carried.
 */
export function withoutPacks(catalogue: Catalogue, packVocabs: ReadonlySet<string>): Catalogue {
  if (!catalogue.ops.some((op) => packVocabs.has(op.vocab))) return catalogue;
  const conversions = (catalogue.conversions ?? []).filter(
    (c) => !packVocabs.has(c.op.slice(0, c.op.indexOf(":"))),
  );
  const stripped: Catalogue = {
    ...catalogue,
    ops: catalogue.ops.filter((op) => !packVocabs.has(op.vocab)),
    vocabs: catalogue.vocabs.filter((v) => !packVocabs.has(v)),
  };
  const { conversions: _drop, ...rest } = stripped;
  void _drop;
  return conversions.length === 0 ? rest : { ...rest, conversions };
}

/** The base catalogue and the fragments of the enabled packs, merged (given in pack order). */
export function withFragments(
  base: Catalogue,
  fragments: readonly Catalogue[],
  packVocabs: ReadonlySet<string>,
): Catalogue {
  const stripped = withoutPacks(base, packVocabs);
  return fragments.length === 0 ? stripped : mergeCatalogues(stripped, fragments);
}
