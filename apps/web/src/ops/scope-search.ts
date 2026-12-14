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
// The operations a search covers beyond the catalogue the page holds (UI.md section 2.3, T45). The catalogue in the store
// has core and the packs that are turned on. A pack that is off is searched through its catalogue fragment, a JSON file
// that is fetched when a search needs it and kept here, read only. It is never merged into the store's catalogue, so
// nothing in it can run, and no pack code is loaded.
import type { Catalogue, CatalogueOp } from "@forge/ops";
import {
  CORE,
  DEFAULT_SCOPE,
  filterBySources,
  offSources,
  sanitiseScope,
  sourcesFor,
} from "./scope.js";
import type { ParsedQuery, Scope, Sourced } from "./scope.js";

/** What the source reads of a pack of the build (the generated `PackInfo` satisfies it). */
export interface PackListing {
  readonly id: string;
  readonly name: string;
  readonly vocabularies: readonly { readonly name: string; readonly internal: boolean }[];
  readonly fragments: () => Promise<{ readonly catalogue: string }>;
}

export interface OffPackSource {
  /** The ids of the packs of the build. */
  readonly ids: readonly string[];
  nameOf(id: string): string;
  /** The source an operation of this vocabulary belongs to: its pack, or core. */
  sourceOf(vocab: string): string;
  /** The fragment's operations once loaded (those of internal vocabularies left out), else undefined. */
  cached(id: string): readonly CatalogueOp[] | undefined;
  /** Fetches the fragment once; a second call while it loads or after it has loaded shares the first. Rejects on failure. */
  load(id: string): Promise<void>;
}

export function createOffPackSource(
  packs: readonly PackListing[],
  fetchFragment: (url: string) => Promise<Catalogue>,
): OffPackSource {
  const byId = new Map(packs.map((p) => [p.id, p]));
  const packOfVocab = new Map<string, string>();
  const internal = new Set<string>();
  for (const p of packs) {
    for (const v of p.vocabularies) {
      packOfVocab.set(v.name, p.id);
      if (v.internal) internal.add(v.name);
    }
  }
  const loaded = new Map<string, readonly CatalogueOp[]>();
  const inflight = new Map<string, Promise<void>>();
  return {
    ids: packs.map((p) => p.id),
    nameOf: (id) => byId.get(id)?.name ?? id,
    sourceOf: (vocab) => packOfVocab.get(vocab) ?? CORE,
    cached: (id) => loaded.get(id),
    load(id) {
      const pack = byId.get(id);
      if (pack === undefined || loaded.has(id)) return Promise.resolve();
      let p = inflight.get(id);
      if (p === undefined) {
        p = pack
          .fragments()
          .then((urls) => fetchFragment(urls.catalogue))
          .then((c) => {
            loaded.set(
              id,
              c.ops.filter((op) => !internal.has(op.vocab)),
            );
          })
          .finally(() => inflight.delete(id));
        inflight.set(id, p);
      }
      return p;
    },
  };
}

export interface Pool {
  /** The operations to search: the catalogue's that are in scope, then those of packs that are off. */
  readonly ops: readonly CatalogueOp[];
  /** Qualified name to pack id, for the operations that come from a pack that is off. */
  readonly off: ReadonlyMap<string, string>;
  /** Packs that are off, in scope, and whose fragment is not loaded yet. */
  readonly missing: readonly string[];
}

const NO_OFF: ReadonlyMap<string, string> = new Map();

/**
 * What a search over `scope` (or the `pack:` words) looks at. The default scope with no `pack:` word returns the
 * catalogue's own array: exactly what the pane searched before the scope existed.
 */
export function buildPool(
  catalogueOps: readonly CatalogueOp[],
  parsed: Pick<ParsedQuery, "sources">,
  scope: Scope,
  enabled: readonly string[],
  source: OffPackSource,
): Pool {
  if (scope.kind === DEFAULT_SCOPE.kind && parsed.sources.length === 0) {
    return { ops: catalogueOps, off: NO_OFF, missing: [] };
  }
  const sources = sourcesFor(scope, parsed, enabled, source.ids);
  const tagged: Sourced<CatalogueOp>[] = catalogueOps.map((op) => ({
    op,
    source: source.sourceOf(op.vocab),
  }));
  const ops = filterBySources(tagged, sources).map((t) => t.op);
  const off = new Map<string, string>();
  const missing: string[] = [];
  for (const id of offSources(sources, enabled, source.ids)) {
    const list = source.cached(id);
    if (list === undefined) {
      missing.push(id);
      continue;
    }
    for (const op of list) {
      ops.push(op);
      off.set(op.qname, id);
    }
  }
  return { ops, off, missing };
}

const KEY = "forge.opsScope";

/** The remembered scope of this browser, or the default. */
export function loadScope(
  known: readonly string[],
  storage: Pick<Storage, "getItem"> | undefined,
): Scope {
  try {
    const text = storage?.getItem(KEY);
    return text === null || text === undefined
      ? DEFAULT_SCOPE
      : sanitiseScope(JSON.parse(text) as unknown, known);
  } catch {
    return DEFAULT_SCOPE;
  }
}

export function saveScope(scope: Scope, storage: Pick<Storage, "setItem"> | undefined): void {
  try {
    storage?.setItem(KEY, JSON.stringify(scope));
  } catch {
    // Storage may be full or blocked: the choice then lasts for this visit only.
  }
}
