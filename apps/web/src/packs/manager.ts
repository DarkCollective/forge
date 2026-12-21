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
 * The pack manager's model: reads the store, loads the fragments of the enabled packs, and is the one place a pack is
 * switched (UI-TOOLKIT.md section 6.4, `setPackEnabled`). It writes `state.packs`, keeps the merged catalogue in step,
 * and registers or removes the lazy stubs. The bake controller and the console read the enabled set from the state and
 * re-initialise their workers when it changes (PACKS.md section 4.7).
 */
import type { Catalogue } from "@forge/ops";
import type { Database } from "../persist/db.js";
import type { Actions, AppStore } from "../state/actions.js";
import type { PacksState } from "../state/types.js";
import { fetchFragment, packVocabsPresent, withFragments } from "./fragments.js";
import type { FragmentFetcher } from "./fragments.js";
import {
  createPackIndex,
  dependentsClosure,
  offeredGrant,
  requiredClosure,
  resolvePacks,
} from "./model.js";
import type { PackFacts } from "./model.js";
import { registerStubs, removeStubs } from "./stubs.js";
import type { StubPack } from "./stubs.js";
import { EMPTY_DOC, loadDoc, saveDoc } from "./store.js";
import type { PackRecord, PacksDoc } from "./store.js";

/** What the manager reads of a pack of the build: the generated `PackInfo`, in the parts it uses. */
export interface ManagedPack extends Omit<PackFacts, "kinds">, StubPack {
  readonly name: string;
  readonly fragments: () => Promise<{ readonly catalogue: string }>;
}

export interface PacksManagerDeps {
  readonly store: AppStore;
  readonly actions: Actions;
  readonly db: Database;
  /** The build's registry (`PACKS`). */
  readonly packs: readonly ManagedPack[];
  readonly fetchFragment?: FragmentFetcher;
  readonly now?: () => number;
}

export interface PacksManager {
  /** Read the store, load the fragments of the enabled packs and publish `state.packs`. */
  start(): Promise<void>;
  /**
   * Turn a pack on or off. On: also the packs it requires (and, for a pack in `needs-review`, the new grant). Off: also
   * the enabled packs that require it. Resolves when the change is stored and the fragments are loaded; a failed load
   * leaves the pack in state `failed`, not a rejection.
   */
  setPackEnabled(id: string, enabled: boolean): Promise<void>;
  /** A pack failed after it was enabled (its worker entry or its page entry did not load): off for this session. */
  markFailed(id: string, message: string): void;
  /** The packs that turning `id` on would turn on, `id` last. Packs already on are left out. */
  enableClosure(id: string): readonly string[];
  /** The enabled packs that turning `id` off would turn off, `id` first. */
  disableClosure(id: string): readonly string[];
  dispose(): void;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

export function createPacksManager(deps: PacksManagerDeps): PacksManager {
  const { store, actions, db, packs } = deps;
  const fetcher = deps.fetchFragment ?? fetchFragment;
  const now = deps.now ?? Date.now;
  const byId = new Map(packs.map((p) => [p.id, p]));
  const allPackVocabs = new Set(packs.flatMap((p) => p.vocabularies.map((v) => v.name)));

  let doc: PacksDoc = EMPTY_DOC;
  const failed = new Map<string, string>();
  const fragments = new Map<string, Catalogue>();
  const stubbed = new Set<string>();
  let work: Promise<void> = Promise.resolve();
  let started = false;
  let storageComplaint = false;
  let unsubscribe: (() => void) | null = null;

  function statusNow(): ReturnType<typeof resolvePacks> {
    const resolved = resolvePacks({ packs, doc, failed: new Set(failed.keys()) });
    // A pack that is on in the store but whose fragment has not loaded yet is loading, and is not yet in the set.
    const status = { ...resolved.status };
    for (const id of resolved.enabled) if (!fragments.has(id)) status[id] = "loading";
    return { status, enabled: resolved.enabled.filter((id) => fragments.has(id)) };
  }

  async function persist(next: PacksDoc): Promise<void> {
    doc = next;
    try {
      await saveDoc(db, next);
    } catch (e) {
      if (!storageComplaint) {
        storageComplaint = true;
        console.warn(`packs: could not write: ${messageOf(e)}`);
        actions.announce("The list of turned-on packs could not be saved to browser storage.");
      }
    }
  }

  /** Keep the merged catalogue in step with the enabled set (PACKS.md section 5.2). */
  function reconcile(): void {
    const c = store.get().catalogue;
    if (c.status !== "ready" || allPackVocabs.size === 0) return;
    const wanted = store
      .get()
      .packs.enabled.map((id) => fragments.get(id))
      .filter((f): f is Catalogue => f !== undefined);
    const expected = new Set(wanted.flatMap((f) => f.ops.map((o) => o.vocab)));
    if (sameSet(expected, packVocabsPresent(c.catalogue, allPackVocabs))) return;
    actions.setCatalogue(withFragments(c.catalogue, wanted, allPackVocabs));
  }

  function syncStubs(enabled: readonly string[]): void {
    const wanted = new Set(enabled);
    for (const id of [...stubbed]) {
      if (wanted.has(id)) continue;
      stubbed.delete(id);
      removeStubs(byId.get(id) as ManagedPack);
    }
    for (const id of enabled) {
      if (stubbed.has(id)) continue;
      stubbed.add(id);
      registerStubs(byId.get(id) as ManagedPack, (pack, message) =>
        controller.markFailed(pack, message),
      );
    }
  }

  function publish(ready: boolean): void {
    const { status, enabled } = statusNow();
    const message: Record<string, string> = {};
    for (const [id, text] of failed) if (status[id] === "failed") message[id] = text;
    const next: Partial<PacksState> = {
      ready,
      status,
      message,
      enabled,
      index: packs.length === 0 ? null : createPackIndex(packs, new Set(enabled)),
      persistent: db.persistent,
    };
    syncStubs(enabled);
    actions.setPacks(next);
    reconcile();
  }

  /** Fetch the fragment of one pack. Throws with a message for the row. */
  async function loadFragment(pack: ManagedPack): Promise<void> {
    if (fragments.has(pack.id)) return;
    const fragment = await fetcher((await pack.fragments()).catalogue);
    const own = new Set(pack.vocabularies.map((v) => v.name));
    const stray = fragment.ops.find((op) => !own.has(op.vocab));
    if (stray !== undefined)
      throw new Error("the catalogue fragment names a vocabulary that the pack does not own");
    fragments.set(pack.id, fragment);
  }

  /** Load the fragment of a pack under the `pending` mark (PACKS.md section 8.4, PK21). */
  async function loadMarked(id: string): Promise<void> {
    const pack = byId.get(id) as ManagedPack;
    await persist({ ...doc, pending: id });
    try {
      await loadFragment(pack);
    } catch (e) {
      failed.set(id, messageOf(e));
    }
    await persist({ ...doc, pending: null });
  }

  async function doStart(): Promise<void> {
    doc = await loadDoc(db);
    if (doc.pending !== null) {
      // The earlier load never finished. The pack is failed for this session and off for the next (PK21).
      const id = doc.pending;
      failed.set(
        id,
        "The last time this pack was loading, the page closed or crashed, so it was turned off.",
      );
      const record = doc.packs[id];
      await persist({
        ...doc,
        pending: null,
        packs:
          record === undefined ? doc.packs : { ...doc.packs, [id]: { ...record, enabled: false } },
      });
    }
    publish(false);
    const order = resolvePacks({ packs, doc, failed: new Set(failed.keys()) }).enabled;
    for (const id of order) {
      if (failed.has(id)) continue;
      await loadMarked(id);
    }
    publish(true);
  }

  async function doSet(id: string, enabled: boolean): Promise<void> {
    if (!byId.has(id)) return;
    const at = now();
    const records: Record<string, PackRecord> = { ...doc.packs };
    const before = statusNow();
    if (enabled) {
      const closure = requiredClosure(packs, id);
      const turning = closure.filter((x) => before.status[x] !== "on");
      for (const x of turning) {
        const pack = byId.get(x) as ManagedPack;
        failed.delete(x);
        records[x] = { enabled: true, version: pack.version, granted: offeredGrant(pack), at };
      }
      await persist({ ...doc, packs: records });
      publish(true);
      for (const x of turning) await loadMarked(x);
    } else {
      for (const x of dependentsClosure(packs, id)) {
        failed.delete(x);
        const record = records[x];
        if (record !== undefined && record.enabled) records[x] = { ...record, enabled: false, at };
      }
      await persist({ ...doc, packs: records });
    }
    publish(true);
    const after = statusNow();
    const name = (byId.get(id) as ManagedPack).name;
    const count = fragments.get(id)?.ops.length ?? 0;
    if (enabled) {
      actions.announce(
        after.status[id] === "on"
          ? `${name} pack is on. ${count} operation${count === 1 ? "" : "s"} added.`
          : `The ${name} pack did not load.`,
      );
    } else {
      actions.announce(`${name} pack is off. ${count} operation${count === 1 ? "" : "s"} removed.`);
    }
  }

  const controller: PacksManager = {
    start() {
      if (started) return work;
      started = true;
      unsubscribe = store.select((s) => s.catalogue, reconcile);
      work = work.then(doStart);
      return work;
    },
    setPackEnabled(id, enabled) {
      const run = work.then(() => doSet(id, enabled));
      work = run.catch((e) => console.warn(`packs: ${messageOf(e)}`));
      return work;
    },
    markFailed(id, message) {
      if (!byId.has(id) || failed.has(id)) return;
      failed.set(id, message.slice(0, 500));
      publish(true);
      actions.announce(
        `The ${(byId.get(id) as ManagedPack).name} pack did not load and was turned off for this session.`,
      );
    },
    enableClosure(id) {
      const status = statusNow().status;
      return requiredClosure(packs, id).filter((x) => status[x] !== "on");
    },
    disableClosure(id) {
      const status = statusNow().status;
      return dependentsClosure(packs, id).filter((x) => x === id || status[x] === "on");
    },
    dispose() {
      unsubscribe?.();
      unsubscribe = null;
      for (const id of [...stubbed]) removeStubs(byId.get(id) as ManagedPack);
      stubbed.clear();
    },
  };
  return controller;
}
