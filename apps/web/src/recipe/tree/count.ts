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
// The row count on a Tree node (UI-TOOLKIT.md section 4.6, RELIX.md RQ2): a **Count rows** button on a node, never
// automatic. A step can be counted when the last bake left a lazy query at it: a value of an `ext` kind other than
// `table`, whose rows are known and shown already. Pure: no DOM, no store.
import type { BakeResult } from "@forge/worker";
import type { StepPath } from "../../state/recipe-ops.js";

/** The step whose own rows a node offers to count, and the `ext` kind that left them. */
export interface NodeCountOffer {
  readonly path: StepPath;
  readonly kind: string;
}

/**
 * The count that the node at `path` may offer: the last bake left a lazy query at it, and the recipe has not changed
 * since (`stale`), because the Worker counts the value of the last bake. Null otherwise.
 */
export function nodeCountOffer(
  result: BakeResult | null,
  stale: boolean,
  path: StepPath,
): NodeCountOffer | null {
  if (result === null || stale) return null;
  const out = result.steps.find((s) => s.path === path)?.out;
  if (out?.tag !== "ext" || out.kind === undefined || out.kind === "table") return null;
  return { path, kind: out.kind };
}
