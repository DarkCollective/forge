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
 * The two effect checks of PACKS.md section 2.4 (decision PK11): `effect-undeclared` and `effect-unused`. They work on the
 * transitive `effects` of the catalogue ops of one pack, so a pack that calls another pack's `+media` word carries the
 * label on its own ops and must list it (section 6.3).
 */
import { CAPABILITY_EFFECTS, EFFECT_LABELS } from "@forge/lang";
import type { EffectLabel } from "@forge/lang";
import type { GenProblem } from "../gen/types.js";

/** The base labels: they describe determinism and asynchronicity and are not capabilities (section 6.1). */
const BASE_EFFECTS: readonly EffectLabel[] = EFFECT_LABELS.filter(
  (l) => !CAPABILITY_EFFECTS.includes(l),
);

/** What the checks need of an op: its name and the labels it carries, through any callee. */
export interface EffectOp {
  readonly qname: string;
  readonly effects: readonly string[];
}

/**
 * `effect-undeclared`: an op carries a capability label that the manifest's `capabilities.effects` does not list (the base
 * labels need no listing to be carried). `effect-unused`: the manifest lists a label that no op of the pack carries.
 */
export function checkEffects(
  packId: string,
  declared: readonly string[],
  ops: readonly EffectOp[],
): GenProblem[] {
  const problems: GenProblem[] = [];
  const carried = new Set<string>();
  for (const op of ops) for (const label of op.effects) carried.add(label);
  for (const op of ops) {
    for (const label of [...new Set(op.effects)].sort()) {
      if (declared.includes(label) || BASE_EFFECTS.includes(label as EffectLabel)) continue;
      problems.push({
        code: "effect-undeclared",
        pack: packId,
        path: "/capabilities/effects",
        message: `op '${op.qname}' carries the effect ${label}, which capabilities.effects does not list`,
      });
    }
  }
  declared.forEach((label, i) => {
    if (carried.has(label)) return;
    problems.push({
      code: "effect-unused",
      pack: packId,
      path: `/capabilities/effects/${i}`,
      message: `capabilities.effects lists ${label}, which no op of the pack carries`,
    });
  });
  return problems;
}
