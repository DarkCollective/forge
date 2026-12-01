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
 * The text importers that packs offer (RELIX.md section 9.2): a pack's page entry may export `textImporters`, and the
 * "Import" dialog reads a text with them. Like text views, the page entry is imported on first use, which is when the dialog is
 * opened. The recipe pane offers the entry point for an enabled pack that has a page entry, so with no pack on the app is as it
 * was; a pack whose page entry then proves to hold no importer is not offered again. (Whether a page entry holds one is in the
 * entry, not in the manifest, and reading it when a pack is turned on would load its chunk before the first bake.)
 */
import type { PackIndex } from "@forge/recipe";
import type { PagePack, TextImporter } from "./page-types.js";

const sources = new Map<string, () => Promise<PagePack>>();
/** What each pack's page entry was found to hold: the importers, or none. A pack that is not here is not known yet. */
const known = new Map<string, readonly TextImporter[]>();
const probing = new Map<string, Promise<void>>();

export function registerImporterSource(pack: string, load: () => Promise<PagePack>): void {
  sources.set(pack, load);
}

export function removeImporterSource(pack: string): void {
  sources.delete(pack);
  known.delete(pack);
  probing.delete(pack);
}

/**
 * The enabled packs that may hold an importer: those with a page entry that has not been read, and those whose page entry was
 * read and holds one. Synchronous, and it reads nothing: a pack's page entry loads when the dialog opens, not when the pack is
 * turned on (PACKS.md section 4.5, and the first bake loads the pack's chunks). A pack found to hold none is not offered again.
 */
export function importerPacks(index: PackIndex | null): readonly string[] {
  if (index === null) return [];
  return [...index.enabled].filter(
    (pack) => sources.has(pack) && (known.get(pack)?.length ?? 1) > 0,
  );
}

/**
 * Reads the page entry of every enabled pack that is not known yet, once. Resolves when all have been read, so a caller can
 * ask again. A page entry that fails to load is not kept as "none": the pack's own failure reporting has said so, and the
 * next call tries again.
 */
export async function probeImporters(index: PackIndex | null): Promise<void> {
  if (index === null) return;
  const waits: Promise<void>[] = [];
  for (const pack of index.enabled) {
    const load = sources.get(pack);
    if (load === undefined || known.has(pack)) continue;
    let p = probing.get(pack);
    if (p === undefined) {
      p = load().then(
        (page) => {
          known.set(
            pack,
            Object.values(page.textImporters ?? {}).map((make) => make()),
          );
          probing.delete(pack);
        },
        () => {
          probing.delete(pack);
        },
      );
      probing.set(pack, p);
    }
    waits.push(p);
  }
  await Promise.all(waits);
}

export interface LoadedImporter {
  readonly pack: string;
  readonly importer: TextImporter;
}

/** The importers of the enabled packs, once they are known (`probeImporters`). */
export function loadedImporters(index: PackIndex | null): readonly LoadedImporter[] {
  return importerPacks(index).flatMap((pack) =>
    (known.get(pack) ?? []).map((importer) => ({ pack, importer })),
  );
}

/** Forgets everything. For tests. */
export function resetImporters(): void {
  sources.clear();
  known.clear();
  probing.clear();
}
