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
import { getServices } from "../persist/services.js";
import { createVariableStore, type TabChannel, type VariableStore } from "./store.js";

let instance: VariableStore | undefined;

/** The one store of the page. */
export function getVariableStore(): VariableStore {
  if (instance === undefined) {
    const channel: TabChannel | undefined =
      typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("forge-variables");
    instance = createVariableStore(async () => (await getServices()).db, channel);
  }
  return instance;
}
