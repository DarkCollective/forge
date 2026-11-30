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

/* Shared setup of the offer tests: the real store, actions, pack manager and offer controller over fake packs. */
import { vi } from "vitest";
import type { Recipe } from "@forge/recipe";
import { createMemoryDatabase } from "../../persist/db.js";
import type { Database } from "../../persist/db.js";
import { createActions, createAppStore } from "../../state/actions.js";
import { DEFAULT_LAYOUT } from "../../state/layout.js";
import { fakeCatalogue, fakeFragment, fakePack } from "../fixtures.js";
import { createPacksManager } from "../manager.js";
import type { ManagedPack, PacksManager } from "../manager.js";
import { resetStubs } from "../stubs.js";
import { loadDoc } from "../store.js";
import { createOfferController, createOfferUiStore } from "./controller.js";
import type { OfferController } from "./controller.js";

export const core = fakeCatalogue({ core: ["a", "b"] });

/** Pack `a` (vocabulary `av`), pack `b` that requires `a` (`bv`), and pack `c` with a capability (`cv`). */
export const PACKS: readonly ManagedPack[] = [
  fakePack({ id: "a" }),
  fakePack({ id: "b", requires: ["a"] }),
  fakePack({ id: "c", effects: ["+media"], csp: { "media-src": ["blob:"] } }),
];

export const recipeOf = (...ops: string[]): Recipe =>
  ({ forge: 1, steps: ops.map((op) => ({ kind: "op", op })) }) as unknown as Recipe;

export interface HarnessOptions {
  readonly packs?: readonly ManagedPack[];
  readonly db?: Database;
  /** Pack ids whose fragment fetch fails. Mutable: a test can clear it to let a retry succeed. */
  readonly fail?: Set<string>;
}

export function harness(options: HarnessOptions = {}) {
  resetStubs();
  const packs = options.packs ?? PACKS;
  const fail = options.fail ?? new Set<string>();
  const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
  const actions = createActions(store, false);
  const db = options.db ?? { ...createMemoryDatabase(), persistent: true };
  actions.setPacks({ coreVersion: core.version });
  actions.setCatalogue(core);
  const fetchFragment = vi.fn(async (url: string) => {
    const pack = packs.find((p) => url === `/packs/${p.id}/catalogue.json`) as ManagedPack;
    if (fail.has(pack.id)) throw new Error("HTTP 404");
    return fakeFragment(pack);
  });
  const real = createPacksManager({ store, actions, db, packs, fetchFragment, now: () => 99 });
  const setPackEnabled = vi.fn((id: string, enabled: boolean) => real.setPackEnabled(id, enabled));
  const manager: PacksManager = { ...real, setPackEnabled };
  const ui = createOfferUiStore();
  const offer: OfferController = createOfferController({
    store,
    actions,
    ui,
    packs: packs.map((p) => ({ ...p, description: `About ${p.id}.` })),
    manager: () => manager,
  });
  return {
    store,
    actions,
    db,
    manager,
    setPackEnabled,
    fetchFragment,
    ui,
    offer,
    fail,
    /** The stored enabled set: what the store holds, as the next page start would read it. */
    stored: async () => (await loadDoc(db)).packs,
  };
}
