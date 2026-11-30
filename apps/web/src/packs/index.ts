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

import type { Feature } from "../state/feature.js";
import { getServices } from "../persist/services.js";
import { createPacksManager } from "./manager.js";
import { PACKS } from "./registry.generated.js";
import { markPacksStarted, setPacksManager } from "./service.js";
import "./forge-packs-dialog.js";
import "./offer/index.js";

/**
 * Entry of the "packs" work package (PACKS.md section 4.1). It starts after `persist`: it reads the enabled set, loads
 * the catalogue fragments of the enabled packs and publishes `state.packs`, which the bake controller and the console
 * read. A build with no packs and an empty store does nothing beyond reading one key.
 */
export const feature: Feature = {
  name: "packs",
  async start({ store, actions }) {
    try {
      const services = await getServices();
      const manager = createPacksManager({ store, actions, db: services.db, packs: PACKS });
      setPacksManager(manager);
      await manager.start();
    } finally {
      markPacksStarted();
    }
  },
};
