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
// The pure parts of the drawer's Tables group and of the fit filter for slot lanes (RELIX-LANES.md sections 4, 6
// and 11.2, RL5; UI-TOOLKIT.md section 4.8): which tables the drawer offers, the type each one shows, and the type
// of the data at an insertion point inside a slot lane. No DOM, no store.
import { inputNames } from "@forge/recipe";
import type { OpStep, Recipe, SlotName, Step } from "@forge/recipe";
import type { CatalogueOp } from "@forge/ops";
import {
  dataAboveAt,
  hasSlotOps,
  slotFamilyOfOp,
  slotTitle,
  tableStep,
  typeBadge,
  typeFrom,
} from "../recipe/slots.js";
import type { OpList } from "../recipe/slots.js";
import { getList, getStep } from "../state/recipe-ops.js";
import { familyOfKeys } from "../state/slot-normal.js";
import type { ListPath, StepPath } from "../state/recipe-ops.js";
import { describeSlotOp, slotOfList } from "../state/slot-ops.js";
import { extKindOf, opOutputType } from "./fit.js";
import type { ListModel } from "./group.js";
import type { DataType } from "./fit.js";

/** One table the drawer offers: an input tab, or a saved relation (a recipe promoted to a word). */
export interface TableEntry {
  /** Stable key: `tab:<name>` or `saved:<qname>`. */
  readonly id: string;
  readonly kind: "tab" | "saved";
  /** The tab's name, or the saved relation's word. */
  readonly name: string;
  /** The source step that the table makes when it is dropped or clicked. */
  readonly step: OpStep;
  /** What the source leaves: `bytes` for an `input:tab`, `ext{relation}` for a `relix:input` or a saved relation. */
  readonly type: DataType;
  /** The type badge of RELIX-LANES.md section 6: `bytes`, `relation · lazy`, `relation`; null when it is not known. */
  readonly badge: string | null;
  /** True for an input tab that the recipe reads by name (RW6 `inputNames`). */
  readonly used: boolean;
}

/**
 * True for a saved relation: a user word whose effect is `( -- relation )`, so it starts a lane and ignores the data
 * above (RELIX.md section 3.2). The catalogue says it; there is no second list of them.
 */
export function isSavedRelation(op: CatalogueOp): boolean {
  if (op.vocab !== "user") return false;
  const kind = (op as { readonly outputKind?: unknown }).outputKind;
  return op.input === "any" && op.output === "ext" && kind === "relation";
}

/** The saved relations of the catalogue, in the catalogue's order. */
export function savedRelations(ops: OpList): CatalogueOp[] {
  return (ops ?? []).filter(isSavedRelation);
}

/**
 * The tables the drawer offers: each input tab, then each saved relation. Empty when the catalogue has no slot
 * operator (the core catalogue has none), so a linear recipe's drawer is as it was.
 */
export function tableEntries(
  inputs: readonly { readonly name: string }[],
  ops: OpList,
  recipe: Recipe,
): TableEntry[] {
  if (!hasSlotOps(ops)) return [];
  const read = new Set(inputNames(recipe).map((n) => n.name));
  const out: TableEntry[] = [];
  const seen = new Set<string>();
  for (const tab of inputs) {
    if (seen.has(tab.name)) continue;
    seen.add(tab.name);
    const step = tableStep(tab.name, ops);
    const op = (ops ?? []).find((o) => o.qname === step.op);
    const type = op === undefined ? "unknown" : opOutputType(op);
    out.push({
      id: `tab:${tab.name}`,
      kind: "tab",
      name: tab.name,
      step,
      type,
      badge: typeBadge(type),
      used: read.has(tab.name),
    });
  }
  for (const op of savedRelations(ops)) {
    const type = opOutputType(op);
    out.push({
      id: `saved:${op.qname}`,
      kind: "saved",
      name: op.name,
      step: { kind: "op", op: op.qname, params: {} } as OpStep,
      type,
      // A saved relation is a finished relation, not a lazy read of a tab (RELIX-LANES.md section 6).
      badge: extKindOf(type) === "relation" ? "relation" : typeBadge(type),
      used: false,
    });
  }
  return out;
}

/** The entries whose name contains `query`, ignoring case; every entry for an empty query. */
export function filterTables(entries: readonly TableEntry[], query: string): TableEntry[] {
  const q = query.trim().toLowerCase();
  return q === "" ? [...entries] : entries.filter((t) => t.name.toLowerCase().includes(q));
}

/** The words after a table's name in its row: "input tab, relation · lazy", "saved relation, relation". */
export function tableSummary(entry: TableEntry): string {
  const what = entry.kind === "tab" ? "input tab" : "saved relation";
  const read = entry.used ? ", read by this pipeline" : "";
  return `${what}, ${entry.badge ?? "type unknown"}${read}`;
}

// ---- the fit filter for slot lanes -----------------------------------------------------------

/** The type of the data at an insertion point, and where that is, for the words of the drawer. */
export interface Insertion {
  readonly type: DataType;
  /** "the main line", "the right side of Join". */
  readonly label: string;
}

/** What the pointer is over, read from the recipe pane's targets: a lane (`list`), or a slot box (`step`, `slot`). */
export type HoverTarget =
  { readonly list: ListPath } | { readonly step: StepPath; readonly slot: SlotName };

/** The label of a slot lane: "the right side of Join". */
function slotLabel(recipe: Recipe, step: StepPath, slot: SlotName): string {
  const owner = getStep(recipe, step);
  const word = owner !== undefined && owner.kind === "op" ? describeSlotOp(owner.op).label : "step";
  return `the ${slotTitle(slot)} of ${word}`;
}

function laneOf(owner: OpStep, slot: SlotName): { readonly steps: readonly Step[] } | undefined {
  return (owner as unknown as Record<string, { readonly steps: readonly Step[] } | undefined>)[
    slot
  ];
}

/**
 * The type of the data at the end of a lane, the place a drop on the lane adds to. In the main line the data starts
 * as `bytes`. A slot lane runs on a copy of the data that enters its step (RECIPES-1.2.md section 4.3), so an empty
 * slot lane has that data, and a lane with steps has what its last active step leaves. Null for any other list
 * (a fork, a subsection and so on), which the drawer does not follow: it keeps judging by the end of the recipe.
 */
export function insertionAtLane(recipe: Recipe, listPath: ListPath, ops: OpList): Insertion | null {
  if (listPath === "/steps") {
    const steps = getList(recipe, listPath);
    return { type: typeFrom(steps, steps.length, ops, "bytes"), label: "the main line" };
  }
  const where = slotOfList(listPath);
  if (where === null) return null;
  const owner = getStep(recipe, where.step);
  if (owner === undefined || owner.kind !== "op") return null;
  const entering = dataAboveAt(recipe, where.step, ops);
  if (entering === null) return null;
  const steps = laneOf(owner, where.slot)?.steps ?? [];
  return {
    type: typeFrom(steps, steps.length, ops, entering),
    label: slotLabel(recipe, where.step, where.slot),
  };
}

/** The insertion point of what the pointer is over: a lane, or a slot box (its lane, or the data entering an empty slot). */
export function insertionAt(recipe: Recipe, target: HoverTarget, ops: OpList): Insertion | null {
  if ("list" in target) return insertionAtLane(recipe, target.list, ops);
  const owner = getStep(recipe, target.step);
  if (owner === undefined || owner.kind !== "op") return null;
  // Only a slot step has slot boxes: its own keys say so, else the catalogue.
  const declared = (ops ?? []).find((o) => o.qname === owner.op);
  if (familyOfKeys(owner) === undefined && slotFamilyOfOp(declared) === undefined) return null;
  if (laneOf(owner, target.slot) !== undefined) {
    return insertionAtLane(recipe, `${target.step}/${target.slot}/steps`, ops);
  }
  // An empty slot, or the piped one: the data entering the step is what a new lane there would read.
  const entering = dataAboveAt(recipe, target.step, ops);
  return entering === null
    ? null
    : { type: entering, label: slotLabel(recipe, target.step, target.slot) };
}

// ---- one row sequence for the keyboard ---------------------------------------------------------

/**
 * Where the table rows sit among the operation rows, for the arrow keys: they come after the rows of "Suggested next"
 * (`at` of them, when that group is open) and before every other group, which is where they are drawn. A row's
 * place in this sequence is its "global" index; the operations list (`ListModel.visible`) keeps its own.
 */
export interface RowSpace {
  readonly at: number;
  readonly count: number;
}

/** The sequence for a list model and the number of table rows on show. */
export function rowSpace(model: ListModel | null, tableRows: number): RowSpace {
  const suggested = model?.sections.find((s) => s.kind === "suggested");
  const at = suggested === undefined || suggested.collapsed ? 0 : suggested.ops.length;
  return { at, count: tableRows };
}

/** The global index of the operation row `index` of `ListModel.visible`. */
export function toGlobalOp(space: RowSpace, index: number): number {
  return index < space.at ? index : index + space.count;
}

/** What a global index names: an operation row or a table row, with its index in its own list. */
export type RowRef =
  | { readonly kind: "op"; readonly index: number }
  | { readonly kind: "table"; readonly index: number };

export function whichRow(space: RowSpace, global: number): RowRef {
  if (global < space.at) return { kind: "op", index: global };
  if (global < space.at + space.count) return { kind: "table", index: global - space.at };
  return { kind: "op", index: global - space.count };
}

/** What a drop target of the recipe pane is, from its data attributes: a lane (`data-list`) or a slot box (`data-step`, `data-slot`). */
export function hoverTarget(el: { readonly dataset: DOMStringMap }): HoverTarget | null {
  const { list, step, slot } = el.dataset;
  if (list !== undefined) return { list };
  if (
    step !== undefined &&
    (slot === "left" || slot === "right" || slot === "base" || slot === "step")
  ) {
    return { step, slot };
  }
  return null;
}
