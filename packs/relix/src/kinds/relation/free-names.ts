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
 * The free relation names of a parsed Relix expression (RELIX.md sections 3.1 and 7.4): the names that the text uses and
 * nothing declares. `relix:parse` and the relation kind's `fromText` keep them in the `tabs` parameter of the `text` leaf, as
 * a JSON array of strings, so a `text` leaf is a leaf over named input tabs. The engine's `decompose` finds them (it parses,
 * and a name that is a relation leaf of the tree is one); a text that is not read, or that holds none, has no tabs. A name
 * written only inside a clause (a subquery of `IN`) is not a leaf of the tree and is not found.
 */
import { readDecomposed } from "../../import/decompose.js";
import type { DNode } from "../../import/decompose.js";
import type { RelixWeb } from "../../../engine/relix-web.mjs";
import type { RelationNode } from "./node.js";

/** The free names of one expression, once each, in the order the tree reads them. Never throws. */
export function freeNamesOf(engine: RelixWeb, text: string): string[] {
  const r = readDecomposed(engine.decompose(`query { ${text}\n};`));
  if (!r.ok) return [];
  const names = new Set<string>();
  const visit = (n: DNode): void => {
    const name = n.params["name"];
    if (n.kind === "relation" && typeof name === "string" && name !== "") names.add(name);
    for (const c of n.children) visit(c);
  };
  for (const s of r.value.statements) {
    if (s.kind === "query" && s.tree !== undefined) visit(s.tree);
  }
  return [...names];
}

/** The `tabs` parameter of a `text` leaf as a list; empty when it has none or is not a list. */
export function tabsParam(node: RelationNode): string[] {
  const raw = node.params["tabs"];
  if (typeof raw !== "string") return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The input-tab names a leaf asks for: a `tab` leaf's own name, and the free names of a `text` leaf. */
export function tabNamesOf(node: RelationNode): string[] {
  if (node.op === "tab") return [String(node.params["name"] ?? "")];
  if (node.op === "text") return tabsParam(node);
  return [];
}
