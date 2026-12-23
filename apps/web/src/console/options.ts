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
// The pipeline options a console line runs with (MATH.md section 9, RECIPES.md E.6). Pure functions.
import type { RunOptionValues } from "../fl/protocol.js";

/**
 * The pipeline's options whose pack is enabled (a key is `<pack-id>.<name>`), so that an option of a pack that is off
 * has no effect in the console. `undefined` when none is left.
 */
export function consoleRunOptions(
  options: RunOptionValues | undefined,
  enabled: readonly string[],
): RunOptionValues | undefined {
  const kept = Object.entries(options ?? {}).filter(([key]) =>
    enabled.includes(key.slice(0, key.indexOf("."))),
  );
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

/** The options as text, sorted by key (`math.angle deg, math.mode approx`); "" for none. */
export function describeOptions(options: RunOptionValues | undefined): string {
  return Object.entries(options ?? {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key} ${String(value)}`)
    .join(", ");
}
