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
 * The enable offer (PACKS.md section 7.4, UI-TOOLKIT.md section 6.5). This controller holds the one pending offer and
 * the three decisions on it. The rule of PK15 is in its shape:
 *
 * - `present` and `offerForCurrent` only record the offer and open the dialog. They never call the pack manager.
 * - The only code that calls `setPackEnabled` is `accept`, which the dialog's primary button calls.
 * - The packs it turns on are recomputed from the recipe and the page's own `PackIndex` and registry when the button is
 *   pressed. The link contributes the recipe and nothing else: not a pack id, not a text.
 */
import type { Recipe } from "@forge/recipe";
import type { Store } from "../../state/store.js";
import type { Actions, AppStore } from "../../state/actions.js";
import { createStore } from "../../state/store.js";
import type { PacksManager } from "../manager.js";
import { planOffer } from "./plan.js";
import type { OfferPack, OfferPlan } from "./plan.js";

/** A recipe that waits for the person's decision. */
export interface PendingOffer {
  readonly recipe: Recipe;
  /** Loads the recipe (and what the link carried) into the editor. Called by Turn on and open, and by Open without. */
  readonly open: () => void;
  /** What Open without the pack does instead of `open`, when loading the recipe would make no sense (an op to add). */
  readonly skip?: () => void;
}

export interface OfferUiState {
  readonly pending: PendingOffer | null;
  /** True while a click on Turn on is being carried out. */
  readonly busy: boolean;
  /** True after a Turn on that left a pack off or failed. The plan then carries the reasons. */
  readonly failed: boolean;
}

export type OfferUiStore = Store<OfferUiState>;

export function createOfferUiStore(): OfferUiStore {
  return createStore<OfferUiState>({ pending: null, busy: false, failed: false });
}

export interface OfferDeps {
  readonly store: AppStore;
  readonly actions: Actions;
  readonly ui: OfferUiStore;
  /** The build's registry. */
  readonly packs: readonly OfferPack[];
  readonly manager: () => PacksManager | null;
  /** A whole pipeline was accepted: its packs are on and it is in the editor. Not after Open without, nor for one op. */
  readonly loaded?: () => void;
}

export interface OfferController {
  /** The plan for a recipe against the page's current pack state. */
  planFor(recipe: Recipe): OfferPlan;
  /** A link that needs packs: remember it and ask. Enables nothing. */
  present(offer: PendingOffer): void;
  /** A recipe that is already open and uses packs that are not on: ask for them. Enables nothing. */
  offerForCurrent(): void;
  /**
   * An op of a pack that is off, picked from a search: ask for its pack, with the open recipe plus that op as the
   * pipeline the offer is about. `add` runs only after Turn on has turned the pack on; Not now adds nothing. Enables nothing.
   */
  offerForOp(qname: string, add: () => void): void;
  /** Turn on and open: the one place that enables packs. */
  accept(): Promise<void>;
  /** Open without the pack: load the recipe, change nothing else. */
  openWithout(): void;
  /** Cancel, Escape and a newer link: discard the offer, change nothing. */
  cancel(): void;
  dispose(): void;
}

const DIALOG = "pack-offer";

export function createOfferController(deps: OfferDeps): OfferController {
  const { store, actions, ui, packs } = deps;

  function planFor(recipe: Recipe): OfferPlan {
    const { index, status, message } = store.get().packs;
    return planOffer({ recipe, packs, index, status, message });
  }

  function clear(): void {
    ui.set({ pending: null, busy: false, failed: false });
  }

  function closeIfOpen(): void {
    if (store.get().ui.dialog === DIALOG) actions.closeDialog();
  }

  // Escape or the close button: the dialog went away without a decision, so the offer is discarded.
  const unsubscribe = store.select(
    (s) => s.ui.dialog,
    (dialog) => {
      if (dialog !== DIALOG && ui.get().pending !== null) clear();
    },
  );

  /** Open with every needed pack on. An offer with `skip` adds one op to the open pipeline, which is an edit. */
  function open(offer: PendingOffer): void {
    offer.open();
    if (offer.skip === undefined) deps.loaded?.();
  }

  function show(offer: PendingOffer): void {
    ui.set({ pending: offer, busy: false, failed: false });
    actions.openDialog(DIALOG);
  }

  function present(offer: PendingOffer): void {
    if (planFor(offer.recipe).items.length === 0) {
      // Nothing of the build is needed any more (the state moved on while the link was decoded). Nothing to ask.
      open(offer);
      return;
    }
    show(offer);
  }

  return {
    planFor,
    present,
    offerForCurrent() {
      const recipe = store.get().recipe;
      if (planFor(recipe).items.length === 0) return;
      show({ recipe, open: () => undefined });
    },
    offerForOp(qname, add) {
      const base = store.get().recipe;
      const recipe = {
        ...base,
        steps: [...base.steps, { kind: "op", op: qname }],
      } as unknown as Recipe;
      present({ recipe, open: add, skip: () => undefined });
    },
    async accept() {
      const offer = ui.get().pending;
      if (offer === null || ui.get().busy) return;
      const manager = deps.manager();
      const ids = planFor(offer.recipe).actionable;
      if (manager === null || ids.length === 0) {
        ui.set({ failed: true });
        return;
      }
      ui.set({ busy: true, failed: false });
      for (const id of ids) await manager.setPackEnabled(id, true);
      if (ui.get().pending !== offer) return; // cancelled while the packs were loading: the packs stay on, nothing opens
      // Validate again with the new index: whatever is still not on is why the dialog stays.
      const left = planFor(offer.recipe).items.filter((i) => i.kind !== "unavailable");
      if (left.length > 0) {
        ui.set({ busy: false, failed: true });
        actions.announce(`The ${left.map((i) => i.name).join(", ")} pack did not turn on.`);
        return;
      }
      clear();
      closeIfOpen();
      open(offer);
    },
    openWithout() {
      const offer = ui.get().pending;
      if (offer === null) return;
      clear();
      closeIfOpen();
      if (offer.skip !== undefined) {
        offer.skip();
        actions.announce("Did not add the operation. Its pack is still off.");
        return;
      }
      offer.open();
      actions.announce(
        "Opened the pipeline without the pack. Its steps show an error until you turn the pack on.",
      );
    },
    cancel() {
      clear();
      closeIfOpen();
    },
    dispose() {
      unsubscribe();
    },
  };
}
