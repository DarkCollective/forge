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
// The pure parts of the lanes rendering for slot steps (RELIX-LANES.md sections 2.4, 4, 6 and 7): what a slot
// step shows, the types that flow through its lanes, the traffic light messages, the table steps that a
// table source makes, and the texts that name a slot to a screen reader. No DOM, no store.
import { NAMED_INPUT_OPS, NAMED_INPUT_PARAM, SLOT_FAMILIES, recipeUsesSlots } from "@forge/recipe";
import type { OpStep, Recipe, SlotName, Step } from "@forge/recipe";
import type { CatalogueOp } from "@forge/ops";
import { kindRepairs } from "../io/viewers.js";
import {
  convertHint,
  dataLabel,
  extKindOf,
  fitLevel,
  lastActive,
  needOf,
  opOutputType,
  whyNotFit,
} from "../ops/fit.js";
import type { DataType, KindConversion, Need } from "../ops/fit.js";
import { getList, splitStepPath } from "../state/recipe-ops.js";
import type { StepPath } from "../state/recipe-ops.js";
import type { SlotFamilyKey } from "../state/slot-normal.js";
import { describeSlotOp, slotOfList } from "../state/slot-ops.js";
import type { OrderKind } from "../state/slot-ops.js";

/** The catalogue ops, or null while the catalogue is not loaded. */
export type OpList = readonly CatalogueOp[] | null;

export { recipeUsesSlots };

/** The slot family a catalogue op declares (`slot`: "right" or "step"), or undefined. */
export function slotFamilyOfOp(op: CatalogueOp | undefined): SlotFamilyKey | undefined {
  const slot = (op as { readonly slot?: unknown } | undefined)?.slot;
  return slot === "right" || slot === "step" ? slot : undefined;
}

/** True when the catalogue has any slot op: only then does the pane offer tables (the core catalogue has none). */
export function hasSlotOps(ops: OpList): boolean {
  return (ops ?? []).some((o) => slotFamilyOfOp(o) !== undefined);
}

// ---- tables ----------------------------------------------------------------------------------

const RELATION_TABS = /\.(csv|tsv|json|ndjson|jsonl)$/i;

/** True for a tab whose name says it is a format that `relix:input` reads and parses (CSV, TSV, JSON, NDJSON). */
export function isRelationTab(name: string): boolean {
  return RELATION_TABS.test(name);
}

/**
 * The source step that an input tab makes (RELIX-LANES.md section 4.2): `relix:input` for a tab in a relation
 * format, else `input:tab`, which gives the raw bytes. When the catalogue lacks the op that was meant but has the
 * other one, the other is used.
 */
export function tableStep(tab: string, ops: OpList): OpStep {
  const has = (q: string): boolean => (ops ?? []).some((o) => o.qname === q);
  const wanted = isRelationTab(tab) ? "relix:input" : "input:tab";
  const other = wanted === "input:tab" ? "relix:input" : "input:tab";
  const op = !has(wanted) && has(other) ? other : wanted;
  return { kind: "op", op, params: { [NAMED_INPUT_PARAM]: tab } } as OpStep;
}

/** True for a source step: it reads an input tab by name and ignores the data above. */
export function isSourceStep(step: Step): boolean {
  return step.kind === "op" && NAMED_INPUT_OPS.includes(step.op);
}

// ---- types through the lanes -----------------------------------------------------------------

/**
 * The type the data has entering step `index` of `steps`, when the data entering the list is `start`: the output
 * of the last active step before it, else `start`. A container leaves bytes, as `dataAboveStatic` says.
 */
export function typeFrom(
  steps: readonly Step[],
  index: number,
  ops: OpList,
  start: DataType,
): DataType {
  const before = lastActive(steps.slice(0, index));
  if (before === undefined) return start;
  if (before.kind !== "op") {
    return before.kind === "fork" || before.kind === "subsection" || before.kind === "repeat"
      ? "bytes"
      : "unknown";
  }
  const op = ops?.find((o) => o.qname === before.op);
  return op === undefined ? "unknown" : opOutputType(op);
}

/**
 * The type of the data entering the step at `path`, from the declared outputs alone. In the main line the input
 * is `bytes`. A slot lane runs on a copy of the data that enters its slot step (RECIPES-1.2.md section 4.3), so its
 * first step has that data above it. Null in every other list, which the pane does not follow (as before).
 */
export function dataAboveAt(recipe: Recipe, path: StepPath, ops: OpList): DataType | null {
  const { listPath, index } = splitStepPath(path);
  const list = getList(recipe, listPath);
  if (listPath === "/steps") return typeFrom(list, index, ops, "bytes");
  const where = slotOfList(listPath);
  if (where === null) return null;
  const entering = dataAboveAt(recipe, where.step, ops);
  return entering === null ? null : typeFrom(list, index, ops, entering);
}

/** The type a slot lane ends in (`entering` is the data that enters its slot step); `unknown` for an empty lane. */
export function laneEndType(steps: readonly Step[], ops: OpList, entering: DataType): DataType {
  if (lastActive(steps) === undefined) return "unknown";
  return typeFrom(steps, steps.length, ops, entering);
}

/** The implicit conversions the catalogue declares, as the fit levels read them: a conversion into a relation is a lift. */
export function conversionsOf(
  declared: readonly { readonly from: string; readonly to: string }[] | undefined,
): KindConversion[] {
  return (declared ?? []).map((c) => ({
    from: c.from,
    to: c.to,
    lift: c.to === "relation",
    ...(c.from === "relation" ? { hint: "runs the query first" } : {}),
  }));
}

// ---- the traffic light -----------------------------------------------------------------------

export interface SlotMessage {
  /** `no` is red and `converts` is amber; each has its own mark so that colour is never the only signal. */
  readonly level: "no" | "converts";
  readonly text: string;
}

/** The label of the step that repairs `data` for a kind, from the viewer's repairs ("Parse CSV"), else a plain phrase. */
function repairFor(kind: string | undefined, data: DataType): string {
  if (kind === undefined) return "a parse step";
  return kindRepairs(kind).find((r) => r.from === data)?.label ?? "a parse step";
}

/**
 * The message on a slot that takes the data above, when that data does not fit the operator (section 6): "The data
 * above is bytes. Add Parse CSV above this step." Null when it fits.
 */
export function pipedSlotMessage(
  need: Need,
  dataAbove: DataType,
  conversions: readonly KindConversion[] = [],
): SlotMessage | null {
  const level = fitLevel(need, dataAbove, "unknown", conversions);
  if (level === "fits") return null;
  if (level === "converts") {
    const hint = convertHint(need, dataAbove, "unknown", conversions);
    return {
      level,
      text: hint === "" ? "The data above is converted." : `The data above ${hint}.`,
    };
  }
  if (extKindOf(dataAbove) === undefined) {
    return {
      level,
      text: `The data above is ${dataLabel(dataAbove)}. Add ${repairFor(need.kind, dataAbove)} above this step.`,
    };
  }
  const why = whyNotFit(need, dataAbove, "unknown", conversions);
  return { level, text: `The data above does not fit: ${why}.` };
}

/** The message on a slot whose lane ends in the wrong type (section 6): "This side ends as bytes. Add Parse CSV to it." */
export function laneEndMessage(
  end: DataType,
  need: Need,
  conversions: readonly KindConversion[] = [],
): SlotMessage | null {
  if (end === "unknown") return null;
  const level = fitLevel(need, end, "unknown", conversions);
  if (level === "fits") return null;
  if (level === "converts") {
    const hint = convertHint(need, end, "unknown", conversions);
    return { level, text: `This side ${hint === "" ? "is converted" : hint}.` };
  }
  if (extKindOf(end) === undefined) {
    return {
      level,
      text: `This side ends as ${dataLabel(end)}. Add ${repairFor(need.kind, end)} to it.`,
    };
  }
  return {
    level,
    text: `This side does not fit: ${whyNotFit(need, end, "unknown", conversions)}.`,
  };
}

/** The need of the slot lanes of a step: what its catalogue entry takes as data (a relation or a table). */
export function slotNeed(info: CatalogueOp | undefined): Need {
  return info === undefined ? { type: "any" } : needOf(info);
}

// ---- badges ----------------------------------------------------------------------------------

/**
 * The badge of the type a step leaves, in a recipe that uses slots (section 6): `bytes`, `str`, `table`, `relation
 * · lazy`. `reported` is what a bake left at the step. Null when nothing is known.
 */
export function typeBadge(
  declared: DataType,
  reported?: { readonly tag: string; readonly kind?: string | undefined },
): string | null {
  const kind =
    reported !== undefined && reported.tag === "ext" ? reported.kind : extKindOf(declared);
  if (kind !== undefined) return kind === "relation" ? "relation · lazy" : kind;
  const tag = reported !== undefined && reported.tag !== "other" ? reported.tag : declared;
  return tag === "unknown" || tag === "ext" ? null : tag;
}

// ---- texts -----------------------------------------------------------------------------------

/** What the card says about the order of the sides (section 2.4). */
export function orderNote(order: OrderKind): string {
  return order === "commutative" ? "same rows either way round" : "order matters";
}

const SIDE_NAME: Readonly<Record<SlotName, string>> = {
  left: "left side",
  right: "right side",
  base: "base",
  step: "loop step",
};

/** The name of a slot for a screen reader and the slot's title: "left side", "right side", "base", "loop step". */
export function slotTitle(slot: SlotName): string {
  return SIDE_NAME[slot];
}

/** The accessible name of a slot (section 7): "Step 5, Join, left side, takes the data above". */
export function slotRegionLabel(
  stepNumber: string,
  opName: string,
  slot: SlotName,
  piped: boolean,
  empty: boolean,
): string {
  const tail = piped ? ", takes the data above" : empty ? ", empty, choose a table" : "";
  return `Step ${stepNumber}, ${describeSlotOp(opName).label}, ${slotTitle(slot)}${tail}`;
}

/** One slot of a step in display order: whether it holds the pipe, where its lane is and what it holds. */
export interface SlotView {
  readonly slot: SlotName;
  readonly piped: boolean;
  readonly lanePath: string;
  readonly steps: readonly Step[];
}

export function slotViews(step: OpStep, path: StepPath, family: SlotFamilyKey): SlotView[] {
  return SLOT_FAMILIES[family].slots.map((slot) => ({
    slot,
    piped: step.pipe === slot,
    lanePath: `${path}/${slot}/steps`,
    steps: step[slot]?.steps ?? [],
  }));
}
