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
 * What the pack knows of the output columns of a relation, and of the relations that the last bake left (R8).
 *
 * The columns of a relation come from the engine's analysis (`session.prepareColumns`), never from running it. The
 * `schema(payload)` of the kind (LANGUAGE-0.3.md section 4: O(1) or cached) only reads the answer kept here, so it never
 * loads the engine; the worker's `onStepOutput` hook is what makes the answer ready, and it runs only when a step has left a
 * relation. A node is immutable, so its columns are worked out at most once: `null` is an analysis that said no (an unknown
 * name, an input tab that is not bound, an error), and a node never analysed is absent.
 *
 * The relations of the last bake are kept by the path of the step that left them, so that a count (RQ2) can be asked of a
 * step after the bake. The map is emptied when the next bake starts.
 */
import type { RelationNode } from "./node.js";

/** One output column as the per-step schema reports it (`StepOutputInfo.schema`). */
export interface Column {
  readonly name: string;
  readonly type: string;
}

const analysed = new WeakMap<RelationNode, readonly Column[] | null>();

/** The columns of a relation, or null when they are not known (never analysed, or the analysis failed). */
export function knownColumns(node: RelationNode): readonly Column[] | null {
  return analysed.get(node) ?? null;
}

/** True once the node has been analysed, whatever the answer was. */
export function wasAnalysed(node: RelationNode): boolean {
  return analysed.has(node);
}

/** Keeps the answer of an analysis (null for a node that cannot be analysed). */
export function keepColumns(node: RelationNode, columns: readonly Column[] | null): void {
  analysed.set(
    node,
    columns === null ? null : Object.freeze(columns.map((c) => Object.freeze({ ...c }))),
  );
}

/** The most steps remembered in a bake: a recipe has far fewer, and the bound keeps a hostile one from holding memory. */
export const MAX_REMEMBERED = 4096;

const remembered = new Map<string, RelationNode>();

/** Forgets the relations of the last bake. */
export function forgetRelations(): void {
  remembered.clear();
}

/** Remembers the relation that the steps at `paths` left. */
export function rememberRelation(paths: readonly string[], node: RelationNode): void {
  for (const path of paths) {
    if (remembered.size >= MAX_REMEMBERED && !remembered.has(path)) return;
    remembered.set(path, node);
  }
}

/** The relation that the step at `path` left in the last bake, or undefined. */
export function rememberedAt(path: string): RelationNode | undefined {
  return remembered.get(path);
}
