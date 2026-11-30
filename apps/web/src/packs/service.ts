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
 * The application's one pack manager, set by the `packs` feature when it starts. The dialog and the controllers of the
 * bake and the console reach it here without importing the feature (which would be a cycle).
 */
import type { PacksManager } from "./manager.js";

let current: PacksManager | null = null;

export function setPacksManager(manager: PacksManager | null): void {
  current = manager;
}

/** The manager, or null before the feature has started. */
export function getPacksManager(): PacksManager | null {
  return current;
}

let markStarted: () => void = () => undefined;
const started = new Promise<void>((resolve) => {
  markStarted = resolve;
});

/** Called by the `packs` feature when its start has finished, whether it worked or not. */
export function markPacksStarted(): void {
  markStarted();
}

/**
 * Settles when the `packs` feature has started. The features start together (`boot`), so what needs the page's
 * `PackIndex` (the first share link) waits for this rather than for the order of the feature list.
 */
export function whenPacksStarted(): Promise<void> {
  return started;
}
