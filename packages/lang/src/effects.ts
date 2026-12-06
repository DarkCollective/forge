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
 * The closed list of effect labels as values (PACKS.md section 6.2). `EffectLabel` itself is declared in `types.ts`.
 */
import type { EffectLabel } from "./types.js";

/** Every `EffectLabel`, in the order of PACKS.md section 6.2. The manifest schema's `effects` enum equals it (a test keeps them equal). */
export const EFFECT_LABELS = Object.freeze([
  "+async",
  "+random",
  "+time",
  "+media",
] as const satisfies readonly EffectLabel[]);

/** The labels a run denies unless an enabled pack requests them (PACKS.md section 6.1): today `+media` only. */
export const CAPABILITY_EFFECTS: readonly EffectLabel[] = Object.freeze(["+media"] as const);

// Compile-time: `EFFECT_LABELS` lists every member of the type (a missing one makes this line an error).
type MissingLabel = Exclude<EffectLabel, (typeof EFFECT_LABELS)[number]>;
const labelsAreComplete: [MissingLabel] extends [never] ? true : never = true;
void labelsAreComplete;
