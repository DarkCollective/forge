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
// The words of the Tree view (UI-TOOLKIT.md section 4.6): what a node says to a screen reader, its detail line (the type,
// the schema and, when R8 supplies it, the row count) and the names of its sockets. Pure: no DOM, no store.
import type { SlotName } from "@forge/recipe";
import { slotTitle } from "../slots.js";
import { stepNumber } from "../paths.js";
import type { TreeNode } from "./layout.js";

/** What the pane knows about one step, from the catalogue and the last bake. The Tree only shows it. */
export interface NodeFacts {
  /** The step's display name ("Join", "Parse CSV"). */
  readonly title: string;
  /** The badge of the type the step leaves (`table`, `relation · lazy`), or null. */
  readonly badge: string | null;
  /** The columns of what the step left, from the last bake (`StepReport.out.schema`); undefined when unknown. */
  readonly columns?: number | undefined;
  /** True when the schema was cut, so `columns` is a lower bound. */
  readonly columnsCut?: boolean | undefined;
  /**
   * The row count of what the step left, once the user has asked for it with Count rows (R8, RELIX.md RQ2); null before.
   * It is part of the node's accessible name. The node's count line shows it and the state of the count.
   */
  readonly rows?: number | null | undefined;
  readonly disabled?: boolean | undefined;
}

/** "4 columns", "1 column", "40+ columns"; null when the schema is unknown. */
export function schemaText(facts: NodeFacts): string | null {
  if (facts.columns === undefined) return null;
  const n = facts.columns;
  return `${String(n)}${facts.columnsCut === true ? "+" : ""} ${n === 1 && facts.columnsCut !== true ? "column" : "columns"}`;
}

/** "1 row", "1,204 rows"; null while there is no count (R8 hook). */
export function rowsText(facts: NodeFacts): string | null {
  if (facts.rows === undefined || facts.rows === null) return null;
  return `${facts.rows.toLocaleString("en")} ${facts.rows === 1 ? "row" : "rows"}`;
}

/** The detail line of a node: the type badge and the schema, joined with a middle dot. Empty when nothing is known. */
export function detailText(facts: NodeFacts): string {
  return [facts.badge, schemaText(facts)]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

/**
 * The accessible name of a node (UI-TOOLKIT.md section 4.6): "Step 5, Join, 2 inputs, takes the data above on the
 * left". `facts` is the step's own; for a placeholder it is the facts of the step that owns the empty side.
 */
export function nodeName(t: TreeNode, facts: NodeFacts): string {
  const node = t.node;
  const num = stepNumber(node.path);
  if (node.kind === "placeholder") {
    return `${slotTitle(node.slot as SlotName)} of step ${num}, ${facts.title}, is empty. Choose a table in Lanes.`;
  }
  const parts = [`Step ${num}`, facts.title];
  const inputs = node.children.length;
  if (inputs > 0) parts.push(plural(inputs, "input", "inputs"));
  if (node.pipe !== undefined && inputs > 0) {
    parts.push(`takes the data above on the ${slotTitle(node.pipe).replace(/ side$/, "")}`);
  }
  if (node.inside > 0) parts.push(`${plural(node.inside, "step", "steps")} inside, shown in Lanes`);
  const detail = [detailText(facts), rowsText(facts) ?? ""].filter((p) => p !== "");
  parts.push(...detail);
  if (facts.disabled === true) parts.push("disabled");
  if (t.expandable && !t.expanded) {
    parts.push(`closed, ${plural(t.hidden, "step", "steps")} hidden`);
  }
  return parts.join(", ");
}

/** The name of a socket button: "Left side, takes the data above. Swap sides." */
export function socketLabel(slot: SlotName, piped: boolean, holds: string): string {
  return `${slotTitle(slot)}, ${piped ? "takes the data above" : holds}. Swap sides.`;
}

/** The text on a placeholder node. */
export function placeholderText(slot: SlotName): string {
  const title = slotTitle(slot);
  return `${title.charAt(0).toUpperCase()}${title.slice(1)} is empty. Choose a table in Lanes.`;
}

/** What the live region says after Enter on a node: the view changed, and to which step. */
export function openText(path: string, title: string): string {
  return `Showing step ${stepNumber(path)}, ${title}, in Lanes.`;
}
