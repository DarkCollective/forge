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
 * The pack loader (PACKS.md section 4.3): checks a pack list against the worker's registry, loads the worker
 * entry of each chosen pack, registers its kinds and puts the vocabulary sources of core and of the chosen
 * packs behind one bundle loader. `@forge/worker` does not import this file: the app's worker entries create the
 * loader and inject it (RECIPES.md section 8.1, rule R24).
 */
import { registerExtKind } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import {
  PackConflictError,
  PackInitError,
  createBundleLoader,
  createCompositeProvider,
} from "@forge/ops";
import type {
  CatalogueConversion,
  LoadBundleFn,
  VocabBundle,
  VocabSourceProvider,
  WorkerPack,
  WorkerPackHost,
} from "@forge/ops";
import { PACK_API } from "./names.js";

/**
 * What the loader knows of a pack without loading it. The generated registry (`WORKER_PACKS`) has this shape,
 * with an `id` besides. `load` imports the pack's worker entry: the module namespace (its default export is the
 * `WorkerPack`) or the `WorkerPack` itself.
 */
export interface WorkerPackEntry {
  readonly requires: readonly string[];
  readonly vocabularies: readonly string[];
  /** The vocabularies marked `internal` in the manifest (a subset of `vocabularies`); absent for none. */
  readonly internalVocabularies?: readonly string[];
  readonly kinds: readonly string[];
  readonly effects: readonly string[];
  /** The implicit conversions the manifest declares (RECIPES-1.2.md section 6.9); absent for none. */
  readonly conversions?: readonly CatalogueConversion[];
  readonly load: () => Promise<unknown>;
}

export interface PackBundle extends VocabBundle {
  /** The packs whose worker entry was loaded, in dependency order (a pack comes after what it requires). */
  readonly packs: readonly string[];
  /** The implicit conversions of the loaded packs, which the worker puts into its catalogue (RECIPES-1.2.md section 6.9). */
  readonly conversions: readonly CatalogueConversion[];
  /** The internal vocabularies of the loaded packs, which `buildCatalogue` skips as it skips `INTERNAL_VOCABS`. */
  readonly internalVocabs: readonly string[];
  /** The union of `capabilities.effects` of the loaded packs, sorted (PACKS.md section 6.5). */
  readonly grants: readonly string[];
  /** Each vocabulary of a loaded pack with the pack that owns it (PACKS.md section 6.6). */
  readonly vocabPacks: Readonly<Record<string, string>>;
  /** Runs the `activate` of each loaded pack, in order. */
  activate(host: WorkerPackHost): Promise<void>;
}

export interface PackLoader {
  /**
   * The bundle for `names` (as `LoadBundleFn`: `"all"` or undefined is every vocabulary of core and of the enabled
   * packs) with the enabled packs `packs`. Throws `PackInitError` for a refused list or a pack that fails.
   */
  loadBundle(
    names: readonly string[] | "all" | undefined,
    packs: readonly string[],
  ): Promise<PackBundle>;
}

export interface PackLoaderOptions {
  readonly core: VocabSourceProvider;
  /** The worker's registry, keyed by pack id. */
  readonly packs: Readonly<Record<string, WorkerPackEntry>>;
}

const UNKNOWN_VOCAB = /^unknown vocabulary '([^']*)'$/;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function loadFailure(id: string, what: string, e: unknown): PackInitError {
  return new PackInitError(
    "pack-load",
    `pack '${id}' ${what}: ${messageOf(e)}`,
    { pack: id, message: messageOf(e) },
    { cause: e },
  );
}

function isWorkerPack(v: unknown): v is WorkerPack {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Partial<WorkerPack>;
  return (
    p.packApi === PACK_API &&
    typeof p.registerKinds === "function" &&
    typeof p.provider === "object" &&
    p.provider !== null &&
    typeof p.provider.fthFiles === "function" &&
    typeof p.provider.primitiveLoaders === "function" &&
    (p.activate === undefined || typeof p.activate === "function")
  );
}

/** The `WorkerPack` of a loaded module: its default export, or the module itself. */
function workerPackOf(id: string, loaded: unknown): WorkerPack {
  const inner =
    typeof loaded === "object" && loaded !== null && "default" in loaded
      ? (loaded as { default: unknown }).default
      : loaded;
  if (!isWorkerPack(inner)) {
    const api = (inner as { packApi?: unknown } | null | undefined)?.packApi;
    const why =
      api === undefined
        ? `the worker entry is not a WorkerPack of pack API ${String(PACK_API)}`
        : `the worker entry has pack API ${String(api)}, this build has ${String(PACK_API)}`;
    throw loadFailure(id, "failed to load", why);
  }
  return inner;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x) => b.includes(x));

export function createPackLoader(options: PackLoaderOptions): PackLoader {
  const registry = options.packs;
  const entryOf = (id: string): WorkerPackEntry => registry[id] as WorkerPackEntry;
  const loaded = new Map<string, Promise<WorkerPack>>();
  const loaders = new Map<string, LoadBundleFn>();
  /** The worker entries being imported, or imported and not yet registered. */
  const imports = new Map<string, Promise<unknown>>();

  /** Refuses unknown ids, an unclosed list and a clash in the registry; returns the ids, dependencies first. */
  function check(list: readonly string[]): string[] {
    const ids = [...new Set(list)].sort();
    for (const id of ids) {
      if (!Object.hasOwn(registry, id)) {
        throw new PackInitError("unknown-pack", `unknown pack '${id}'`, { pack: id });
      }
    }
    for (const id of ids) {
      const missing = entryOf(id).requires.filter((r) => !ids.includes(r));
      if (missing.length > 0) {
        const names = missing.map((m) => `'${m}'`).join(", ");
        throw new PackInitError(
          "pack-closure",
          `pack '${id}' requires ${names}, which ${missing.length === 1 ? "is" : "are"} not enabled`,
          { pack: id, missing },
        );
      }
    }
    const vocabOwner = new Map<string, string>();
    const kindOwner = new Map<string, string>();
    for (const id of ids) {
      for (const vocab of entryOf(id).vocabularies) {
        const other = vocabOwner.get(vocab);
        if (other !== undefined) {
          throw new PackConflictError(
            `packs '${other}' and '${id}' both provide vocabulary '${vocab}'`,
            { vocab, pack: id, other },
          );
        }
        vocabOwner.set(vocab, id);
      }
      for (const kind of entryOf(id).kinds) {
        const other = kindOwner.get(kind);
        if (other !== undefined) {
          throw new PackConflictError(`packs '${other}' and '${id}' both own kind '${kind}'`, {
            kind,
            pack: id,
            other,
          });
        }
        kindOwner.set(kind, id);
      }
    }
    const order: string[] = [];
    const state = new Map<string, "open" | "done">();
    const visit = (id: string): void => {
      const s = state.get(id);
      if (s === "done") return;
      if (s === "open") {
        throw new PackInitError("pack-closure", `pack '${id}' requires itself`, {
          pack: id,
          missing: [],
        });
      }
      state.set(id, "open");
      for (const r of [...entryOf(id).requires].sort()) visit(r);
      state.set(id, "done");
      order.push(id);
    };
    for (const id of ids) visit(id);
    return order;
  }

  /** The packs to load for `names`: the owners of the named vocabularies and what they require (conservative). */
  function choose(
    order: readonly string[],
    names: readonly string[] | "all" | undefined,
  ): string[] {
    if (names === undefined || names === "all") return [...order];
    const chosen = new Set<string>();
    const add = (id: string): void => {
      if (chosen.has(id)) return;
      chosen.add(id);
      for (const r of entryOf(id).requires) add(r);
    };
    for (const id of order) {
      if (entryOf(id).vocabularies.some((v) => names.includes(v))) add(id);
    }
    return order.filter((id) => chosen.has(id));
  }

  /** Starts the import of a pack's worker entry, or returns the one there is. A failed import is dropped. */
  function importOnce(id: string): Promise<unknown> {
    let p = imports.get(id);
    if (p === undefined) {
      const made = (async () => entryOf(id).load())();
      p = made;
      imports.set(id, made);
      // This also handles a failure that nothing awaits, because an earlier pack failed first.
      made.catch(() => {
        if (imports.get(id) === made) imports.delete(id);
      });
    }
    return p;
  }

  async function loadPack(id: string, imported: Promise<unknown>): Promise<WorkerPack> {
    const entry = entryOf(id);
    let pack: WorkerPack;
    try {
      pack = workerPackOf(id, await imported);
    } catch (e) {
      throw e instanceof PackInitError ? e : loadFailure(id, "failed to load", e);
    }
    const registered: ExtKind<unknown>[] = [];
    try {
      pack.registerKinds((kind) => void registered.push(kind));
    } catch (e) {
      throw loadFailure(id, "failed to register its kinds", e);
    }
    const names = registered.map((k) => k.kind);
    if (!sameSet(names, entry.kinds) || new Set(names).size !== names.length) {
      throw new PackInitError(
        "pack-kinds",
        `pack '${id}' registered the kinds [${names.join(", ")}], the manifest has [${entry.kinds.join(", ")}]`,
        { pack: id, kinds: names },
      );
    }
    try {
      // Nothing is registered before the kinds have been compared with the manifest. The registry is process-wide
      // and idempotent (the last registration wins), so a module evaluated twice registers cleanly.
      for (const kind of registered) registerExtKind(kind);
    } catch (e) {
      throw loadFailure(id, "failed to register a kind", e);
    }
    return pack;
  }

  function packOnce(id: string, imported: Promise<unknown> | undefined): Promise<WorkerPack> {
    let p = loaded.get(id);
    if (p === undefined) {
      const made = loadPack(id, imported ?? importOnce(id));
      p = made;
      loaded.set(id, made);
      made.then(
        () => imports.delete(id),
        () => {
          imports.delete(id);
          if (loaded.get(id) === made) loaded.delete(id);
        },
      );
    }
    return p;
  }

  return {
    async loadBundle(names, packs): Promise<PackBundle> {
      const order = check(packs);
      const chosen = choose(order, names);
      // Every entry is imported at once (each is a network round trip). The kinds are registered one pack at a time,
      // dependencies first, and nothing after a pack that fails.
      const imported = chosen.map((id) => (loaded.has(id) ? undefined : importOnce(id)));
      const instances: WorkerPack[] = [];
      for (const [i, id] of chosen.entries()) instances.push(await packOnce(id, imported[i]));

      const key = [...chosen].sort().join(",");
      let load = loaders.get(key);
      if (load === undefined) {
        load = createBundleLoader(
          createCompositeProvider([options.core, ...instances.map((p) => p.provider)]),
        );
        loaders.set(key, load);
      }
      let bundle: VocabBundle;
      try {
        bundle = await load(names);
      } catch (e) {
        const unknown = e instanceof Error ? UNKNOWN_VOCAB.exec(e.message) : null;
        if (unknown === null) throw e;
        const vocab = unknown[1] as string;
        throw new PackInitError(
          "unknown-vocab",
          `'${vocab}' is neither a core vocabulary nor one of an enabled pack`,
          { vocab },
          { cause: e },
        );
      }
      return {
        ...bundle,
        packs: chosen,
        conversions: chosen.flatMap((id) => options.packs[id]?.conversions ?? []),
        internalVocabs: chosen.flatMap((id) => entryOf(id).internalVocabularies ?? []),
        grants: [...new Set(chosen.flatMap((id) => entryOf(id).effects))].sort(),
        vocabPacks: Object.fromEntries(
          chosen.flatMap((id) => entryOf(id).vocabularies.map((v) => [v, id] as const)),
        ),
        async activate(host: WorkerPackHost): Promise<void> {
          for (const [i, pack] of instances.entries()) {
            try {
              await pack.activate?.(host);
            } catch (e) {
              throw loadFailure(chosen[i] as string, "failed to activate", e);
            }
          }
        },
      };
    },
  };
}
