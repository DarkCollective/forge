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
 * The application's one offer controller, made on first use. The dialog, the banner and the URL sync reach it here without
 * importing each other.
 */
import { bakeController } from "../../bake/service.js";
import { actions, store } from "../../state/app.js";
import { PACKS } from "../registry.generated.js";
import { getPacksManager } from "../service.js";
import { createOfferController, createOfferUiStore } from "./controller.js";
import type { OfferController, OfferUiStore } from "./controller.js";

/** The offer's own state (the pending offer), shared by the controller and the dialog. */
export const offerUi: OfferUiStore = createOfferUiStore();

let current: OfferController | null = null;

export function getOfferController(): OfferController {
  current ??= createOfferController({
    store,
    actions,
    ui: offerUi,
    packs: PACKS,
    manager: getPacksManager,
    loaded: () => bakeController()?.runLoaded(),
  });
  return current;
}
