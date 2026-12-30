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
import { decodeShare, encodeShare } from "@forge/recipe";
import type { Feature } from "../state/feature.js";
import { packView } from "../packs/view.js";
import { PACKS } from "../packs/registry.generated.js";
import { getVariableStore } from "../variables/instance.js";
import { receiveVariables } from "../variables/link.js";
import "../variables/forge-link-variables-dialog.js";
import { getOfferController } from "../packs/offer/service.js";
import { getPacksManager, whenPacksStarted } from "../packs/service.js";
import { createBakeController } from "./controller.js";
import { shortcutAction } from "./format.js";
import { bakeController, setBakeController } from "./service.js";
import { createUrlSync } from "./url-sync.js";
import { createWebBaker } from "./web-baker.js";
import "./forge-bake-controls.js";
import "./forge-share-dialog.js";

function inTextField(event: KeyboardEvent): boolean {
  const target = event.composedPath()[0];
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && !["checkbox", "radio", "button"].includes(target.type))
  );
}

const KIND_PACKS: ReadonlyMap<string, string> = new Map(
  PACKS.flatMap((p) => p.kinds.map((k) => [k.name, p.id] as const)),
);

/**
 * Entry of the "bake" work package: import its elements, export its `feature`.
 * Start order matters: the URL sync loads a `#` link before the first auto-bake runs, so the
 * controller starts after it.
 */
export const feature: Feature = {
  name: "bake",
  async start({ store, actions }) {
    const urlSync = createUrlSync({
      store,
      actions,
      env: window,
      encode: encodeShare,
      decode: decodeShare,
      ready: whenPacksStarted(),
      offer: {
        present: (offer) => getOfferController().present(offer),
        dismiss: () => getOfferController().cancel(),
      },
      onLoaded: () => bakeController()?.runLoaded(),
      receive: (variables) => void receiveVariables(variables),
    });
    urlSync.start();
    const controller = createBakeController({
      store,
      actions,
      createBaker: createWebBaker,
      packs: () => ({ ...packView(store.get()), kinds: KIND_PACKS }),
      variables: getVariableStore(),
      onPackFailure: (pack, message) => getPacksManager()?.markFailed(pack, message),
    });
    setBakeController(controller);
    window.addEventListener("keydown", (event) => {
      const action = shortcutAction(
        event.key,
        store.get().bake.status === "paused",
        inTextField(event),
      );
      if (action === null) return;
      event.preventDefault();
      if (action === "step") controller.step();
      else controller.continue();
    });
    await controller.start();
  },
};
