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
 * Where an `fl.*` call is written (RELIX.md section 7.5): the recipe step whose clause contains it.
 *
 * The engine reports an FL error by function and arguments, not by position, and a relation is built by several steps, so the
 * step that wrote a clause is not known to the node. The worker's `onStepOutput` hook sees each relation a step leaves and the
 * path of that step, and records it here: the first step to leave a node is the one that built it (a node never changes, and
 * a later step that merely passes it on does not take it over). `stepOfCall` then walks a relation in printing order and
 * answers the origin of the first node whose clause text calls the function.
 */
import type { RelationNode } from "../kinds/relation/node.js";

const origins = new WeakMap<RelationNode, string>();

/** Records that the step at `path` left `node`; the first record of a node stands. */
export function recordOrigin(node: RelationNode, path: string): void {
  if (!origins.has(node)) origins.set(node, path);
}

/** The step that built a node, when the worker saw it leave one. */
export function originOf(node: RelationNode): string | undefined {
  return origins.get(node) ?? node.origin ?? undefined;
}

/** The text of every clause a node holds (its `expr` parameters). */
function clauseText(node: RelationNode): string {
  let s = "";
  for (const v of Object.values(node.params)) {
    if (typeof v === "object" && v !== null && "expr" in v) s += `${v.expr}\n`;
  }
  return s;
}

/** True when `text` calls `name` (case-insensitive, a `(` right after the name, no longer name before it). */
export function callsFunction(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![A-Za-z0-9_.])${escaped}\\(`, "i").test(text);
}

/**
 * The step of the first clause, in printing order, that calls `fn`; undefined when no clause does or no step is known. A
 * unary operator prints its clause before its input, a binary one between its two inputs, so that is the order walked.
 */
export function stepOfCall(root: RelationNode, fn: string): string | undefined {
  const seen = new Set<RelationNode>();
  let found: RelationNode | undefined;
  const visit = (n: RelationNode): void => {
    if (found !== undefined || seen.has(n)) return;
    seen.add(n);
    const own = (): void => {
      if (found === undefined && callsFunction(clauseText(n), fn)) found = n;
    };
    if (n.children.length >= 2) {
      visit(n.children[0] as RelationNode);
      own();
      for (const c of n.children.slice(1)) visit(c);
    } else {
      own();
      for (const c of n.children) visit(c);
    }
  };
  visit(root);
  return found === undefined ? undefined : originOf(found);
}
