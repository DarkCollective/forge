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
import { getPacksManager } from "./service.js";
import { store } from "../state/app.js";

/** Turn packs on with what they require, one after another; the ids that are still off afterwards. */
export async function turnOnPacks(ids: readonly string[]): Promise<readonly string[]> {
  const manager = getPacksManager();
  const isOff = (id: string): boolean => !store.get().packs.enabled.includes(id);
  if (manager === null) return ids.filter(isOff);
  for (const id of ids) if (isOff(id)) await manager.setPackEnabled(id, true);
  return ids.filter(isOff);
}
