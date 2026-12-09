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
// Tree actions for slots (RELIX-LANES.md sections 3 and 4): swap sides, main line, fill a slot, join a
// table in, and the drop rules of section 4.2. Pure and immutable. Every action returns an EditResult:
// the new recipe (the same object when the action is refused) and the text to announce. Nothing here
// throws for a refused gesture; a RangeError is only for a path that does not exist.
import { NAMED_INPUT_OPS, SLOT_FAMILIES } from "@forge/recipe";
import type { OpStep, SlotLane, SlotName, SlotPipe, Step, Recipe } from "@forge/recipe";
import {
  BAD_POSITION_TEXT,
  canPlace,
  childPath,
  containsReturn,
  getList,
  getStep,
  insertStep,
  isWithin,
  moveStep,
  normaliseRecipe,
  parsePath,
  setAt,
  splitStepPath,
} from "./recipe-ops.js";
import type { ListPath, StepPath } from "./recipe-ops.js";
import { EMPTY_LANE, familyOf, isEmptyLane } from "./slot-normal.js";
import type { SlotFamilyKey, SlotOf } from "./slot-normal.js";

export interface SlotEnv {
  /** The catalogue's slot parameter of an op; without it only steps that already carry slot keys are slot steps. */
  readonly slotOf?: SlotOf;
  /** True for a step that starts a lane with data and ignores what is above it. Default: the named-input ops. */
  readonly isSource?: (step: Step) => boolean;
}

export interface EditResult {
  readonly ok: boolean;
  /** The new recipe; the very same object when `ok` is false. */
  readonly recipe: Recipe;
  /** What to say through the live region (section 3.1) or why the gesture was refused (section 4.2). */
  readonly announcement: string;
  /** The path of the step the gesture concerns after the edit (the moved or inserted step), when there is one. */
  readonly path?: StepPath;
}

function done(recipe: Recipe, announcement: string, path?: StepPath): EditResult {
  return path === undefined
    ? { ok: true, recipe, announcement }
    : { ok: true, recipe, announcement, path };
}

function refuse(recipe: Recipe, announcement: string): EditResult {
  return { ok: false, recipe, announcement };
}

// ---- texts -----------------------------------------------------------------------------------

export const FIRST_STEP_TEXT =
  "This step is first in its lane, so there is no main line to change.";
export const OWN_SLOT_TEXT = "A step can't be moved into its own slot.";
export const ABOVE_NAME = "the data above";

export const piped = {
  op: (slot: string) =>
    `The ${slot} side takes the data above. Drop the operation on the main line instead.`,
  table: (slot: string, other: string) =>
    `The ${slot} side takes the data above. Drop the table on the ${other} side, or swap sides first.`,
};

export type OrderKind = "commutative" | "left-join" | "anti-join" | "minus" | "other";

export interface SlotOpInfo {
  readonly label: string;
  readonly order: OrderKind;
}

const OP_INFO: Readonly<Record<string, SlotOpInfo>> = {
  join: { label: "Join", order: "commutative" },
  "join-using": { label: "Join", order: "commutative" },
  "theta-join": { label: "Join", order: "commutative" },
  "full-join": { label: "Full join", order: "commutative" },
  cross: { label: "Cross product", order: "commutative" },
  union: { label: "Union", order: "commutative" },
  "union-all": { label: "Union all", order: "commutative" },
  "outer-union": { label: "Outer union", order: "commutative" },
  intersect: { label: "Intersect", order: "commutative" },
  "symmetric-difference": { label: "Symmetric difference", order: "commutative" },
  "left-join": { label: "Left join", order: "left-join" },
  "anti-join": { label: "Anti join", order: "anti-join" },
  difference: { label: "Minus", order: "minus" },
  minus: { label: "Minus", order: "minus" },
  "right-join": { label: "Right join", order: "other" },
  "semi-join": { label: "Semi join", order: "other" },
};

/** The display label of a slot op and whether the order of its sides matters (section 3.1). */
export function describeSlotOp(op: string): SlotOpInfo {
  const word = op.slice(op.indexOf(":") + 1);
  return OP_INFO[word] ?? { label: word, order: "other" };
}

/** The text for changing the operator in the card's select (section 3.1, last paragraph). */
export function operatorChangeText(fromOp: string, toOp: string): string {
  const to = describeSlotOp(toOp);
  const base = `Changed ${describeSlotOp(fromOp).label} to ${to.label}.`;
  return to.order === "commutative"
    ? base
    : `${base} Order matters for this operator, so check which side is which.`;
}

/** What a lane is called in an announcement: its source's tab, else its first step's op, else a plain phrase. */
export function laneName(lane: SlotLane | undefined): string {
  const first = lane?.steps[0];
  if (first === undefined || first.kind !== "op") return "the other side";
  const tab = first.params?.["tab"];
  if (typeof tab === "string" && tab !== "") return tab;
  if (typeof tab === "object" && tab !== null && "value" in tab && tab.value !== "")
    return tab.value;
  return first.op;
}

function sideName(step: OpStep, slot: SlotName): string {
  return step.pipe === slot ? ABOVE_NAME : laneName(step[slot]);
}

// ---- helpers ---------------------------------------------------------------------------------

const SLOT_KEYS = ["pipe", "left", "right", "base", "step"] as const;

/** A copy of `step` with exactly the given slot keys (the others removed). */
function withSlots(
  step: OpStep,
  slots: { pipe?: SlotPipe; left?: SlotLane; right?: SlotLane; base?: SlotLane; step?: SlotLane },
): OpStep {
  const next: Record<string, unknown> = { ...step };
  for (const k of SLOT_KEYS) delete next[k];
  for (const k of SLOT_KEYS) if (slots[k] !== undefined) next[k] = slots[k];
  return next as unknown as OpStep;
}

function slotStepAt(
  recipe: Recipe,
  path: StepPath,
  env: SlotEnv,
): { step: OpStep; family: SlotFamilyKey } | undefined {
  const step = getStep(recipe, path);
  if (step === undefined) throw new RangeError(`no step at ${path}`);
  const family = familyOf(step, env.slotOf);
  return family === undefined || step.kind !== "op" ? undefined : { step, family };
}

function otherSlot(family: SlotFamilyKey, slot: SlotName): SlotName {
  const [a, b] = SLOT_FAMILIES[family].slots;
  return slot === a ? b : a;
}

function isSource(step: Step, env: SlotEnv): boolean {
  return env.isSource !== undefined
    ? env.isSource(step)
    : step.kind === "op" && NAMED_INPUT_OPS.includes(step.op);
}

function hasEnabledStep(lane: SlotLane | undefined): boolean {
  return (lane?.steps ?? []).some((s) => s.kind !== "comment" && s.disabled !== true);
}

/** A step of a binary or base-and-step op with both lanes empty, ready to be placed (the normal form sets the pipe). */
export function completeSlotStep(step: Step, env: SlotEnv): Step {
  if (step.kind !== "op") return step;
  const family = env.slotOf?.(step.op);
  if (family === undefined) return step;
  if (SLOT_KEYS.some((k) => step[k] !== undefined)) return step;
  const [a, b] = SLOT_FAMILIES[family].slots;
  return { ...step, [a]: EMPTY_LANE, [b]: EMPTY_LANE } as unknown as OpStep;
}

/** The slot that a list path ends in, with its step: "/steps/4/right/steps" gives { step: "/steps/4", slot: "right" }. */
export function slotOfList(listPath: ListPath): { step: StepPath; slot: SlotName } | null {
  const t = parsePath(listPath);
  const slot = t.at(-2);
  if (
    t.length >= 4 &&
    t.at(-1) === "steps" &&
    (slot === "left" || slot === "right" || slot === "base" || slot === "step")
  ) {
    return { step: "/" + t.slice(0, -2).join("/"), slot };
  }
  return null;
}

/** Why a list path cannot take a step now (its slot is the piped one and holds no lane), or null. */
function listProblem(recipe: Recipe, listPath: ListPath, kind: "op" | "table"): string | null {
  const inSlot = slotOfList(listPath);
  if (inSlot === null) return null;
  const owner = getStep(recipe, inSlot.step);
  if (owner === undefined || owner.kind !== "op")
    throw new RangeError(`no slot step at ${inSlot.step}`);
  if (owner[inSlot.slot] !== undefined) return null;
  const family = familyOf(owner);
  const other = family === undefined ? "other" : otherSlot(family, inSlot.slot);
  return kind === "op" ? piped.op(inSlot.slot) : piped.table(inSlot.slot, other);
}

// ---- swap sides ------------------------------------------------------------------------------

/**
 * Swap sides (section 3). `left` and `right` trade lanes and `pipe` flips. An involution. Available for a
 * binary step only: a base-and-step step takes the data above on `base` alone.
 */
export function swap(recipe: Recipe, stepPath: StepPath, env: SlotEnv = {}): EditResult {
  const found = slotStepAt(recipe, stepPath, env);
  if (found === undefined) return refuse(recipe, "This step has no sides to swap.");
  const { step, family } = found;
  const info = describeSlotOp(step.op);
  if (family !== "right") {
    return refuse(
      recipe,
      `Swap sides is not available for ${info.label}: the data above can only feed its base.`,
    );
  }
  const next = withSlots(step, {
    ...(step.pipe === "left" ? { pipe: "right" as const } : {}),
    ...(step.pipe === "right" ? { pipe: "left" as const } : {}),
    ...(step.right === undefined ? {} : { left: step.right }),
    ...(step.left === undefined ? {} : { right: step.left }),
  });
  const result = normaliseRecipe(setAt(recipe, stepPath, next), env.slotOf);
  const left = sideName(next, "left");
  const right = sideName(next, "right");
  let text: string;
  switch (info.order) {
    case "commutative":
      text = `Swapped the sides of ${info.label}. It returns the same rows, and the columns of ${left} now come first.`;
      break;
    case "left-join":
      text = `Swapped sides. Left join now keeps every row of ${left}.`;
      break;
    case "anti-join":
      text = `Swapped sides. Anti join now returns rows of ${left} that have no match.`;
      break;
    case "minus":
      text = `Swapped sides. Minus now takes ${right} away from ${left}.`;
      break;
    default:
      text = `Swapped the sides of ${info.label}. Order matters for this operator, so check which side is which.`;
  }
  return done(result, text, stepPath);
}

// ---- main line -------------------------------------------------------------------------------

/** Whether Main line is available on this step, and why not when it is not (the button shows the reason). */
export function mainLineAvailability(
  recipe: Recipe,
  stepPath: StepPath,
  env: SlotEnv = {},
): { available: true } | { available: false; reason: string } {
  const found = slotStepAt(recipe, stepPath, env);
  if (found === undefined) return { available: false, reason: "This step has no sides." };
  const { step, family } = found;
  const { index, listPath } = splitStepPath(stepPath);
  if (index === 0) return { available: false, reason: FIRST_STEP_TEXT };
  if (family !== "right") {
    return {
      available: false,
      reason: `Main line is not available for ${describeSlotOp(step.op).label}: its other side is the loop step.`,
    };
  }
  if (step.pipe === undefined) {
    return {
      available: false,
      reason: "This step takes no data from above, so there is no main line to change.",
    };
  }
  const otherName = step.pipe === "left" ? "right" : "left";
  const other = step[otherName];
  if (!hasEnabledStep(other)) {
    return {
      available: false,
      reason: `Main line needs a step on the ${otherName} side. Add a table there first.`,
    };
  }
  const list = getList(recipe, listPath);
  const moving = [...list.slice(0, index), ...(other?.steps ?? [])];
  const intoLane = (steps: readonly Step[]) =>
    steps.some((s) => s.kind === "register" || containsReturn(s));
  if (intoLane(list.slice(0, index)) || intoLane(other?.steps ?? []) || moving.length === 0) {
    return {
      available: false,
      reason: `A Return or a Register on either side would change meaning if it moved, so the main line can't be redrawn here.`,
    };
  }
  return { available: true };
}

/**
 * Main line (section 3.2): the other slot's lane becomes the list, and the steps above the step move into
 * that slot, which keeps its name; `pipe` flips. The query does not change. An involution.
 */
export function mainLine(recipe: Recipe, stepPath: StepPath, env: SlotEnv = {}): EditResult {
  const avail = mainLineAvailability(recipe, stepPath, env);
  if (!avail.available) return refuse(recipe, avail.reason);
  const found = slotStepAt(recipe, stepPath, env) as { step: OpStep };
  const step = found.step;
  const { index, listPath } = splitStepPath(stepPath);
  const list = getList(recipe, listPath);
  const pipeSlot = step.pipe as "left" | "right";
  const otherName: SlotName = pipeSlot === "left" ? "right" : "left";
  const other = step[otherName] as SlotLane;
  const next = withSlots(step, {
    pipe: otherName as SlotPipe,
    [pipeSlot]: { ...(step[pipeSlot] ?? {}), steps: list.slice(0, index) },
  });
  const steps = [...other.steps, next, ...list.slice(index + 1)];
  const result = normaliseRecipe(setAt(recipe, listPath, steps), env.slotOf);
  const name = laneName(other);
  // RELIX-LANES 3.2: the result stays the same only if the moved steps begin with their own source.
  const firstEnabled = list
    .slice(0, index)
    .find((s) => s.kind !== "comment" && s.disabled !== true);
  const sourceFirst = firstEnabled !== undefined && isSource(firstEnabled, env);
  const announcement = sourceFirst
    ? `Redrew the pipeline with ${name} as the main line. The result is unchanged; the steps that were above are now the ${pipeSlot} side.`
    : `Redrew the pipeline with ${name} as the main line. The steps that were above now read the ${name} data, so the result may change.`;
  return done(result, announcement, childPath(listPath, other.steps.length));
}

// ---- filling a slot --------------------------------------------------------------------------

/** Put `table` (a source step) into the slot, following the table rows of section 4.2. */
export function fillSlot(
  recipe: Recipe,
  stepPath: StepPath,
  slot: SlotName,
  table: Step,
  env: SlotEnv = {},
): EditResult {
  const found = slotStepAt(recipe, stepPath, env);
  if (found === undefined) return refuse(recipe, "This step has no slots.");
  const { step, family } = found;
  const slots = SLOT_FAMILIES[family].slots as readonly SlotName[];
  if (!slots.includes(slot)) return refuse(recipe, `This step has no ${slot} side.`);
  const label = describeSlotOp(step.op).label;
  const name = laneName({ steps: [table] });
  const other = otherSlot(family, slot);
  if (step.pipe === slot) {
    const canMove = (SLOT_FAMILIES[family].pipeable as readonly string[]).includes(other);
    if (!canMove || !isEmptyLane(step[other])) return refuse(recipe, piped.table(slot, other));
    const next = withSlots(step, { pipe: other as SlotPipe, [slot]: { steps: [table] } });
    return done(
      normaliseRecipe(setAt(recipe, stepPath, next), env.slotOf),
      `Put ${name} on the ${slot} side of ${label}. The data above now feeds the ${other} side.`,
      stepPath,
    );
  }
  const lane = step[slot] ?? EMPTY_LANE;
  const first = lane.steps[0];
  const steps =
    first !== undefined && isSource(first, env)
      ? [table, ...lane.steps.slice(1)]
      : [table, ...lane.steps];
  const next = { ...step, [slot]: { ...lane, steps } } as OpStep;
  return done(
    normaliseRecipe(setAt(recipe, stepPath, next), env.slotOf),
    `Put ${name} on the ${slot} side of ${label}.`,
    stepPath,
  );
}

// ---- gaps: tables and operations --------------------------------------------------------------

/** The step that "join it in" inserts when the caller names no other: a theta join. */
export const DEFAULT_JOIN: OpStep = { kind: "op", op: "relix:theta-join" };

/**
 * Join it in (section 4.2): insert a join at `gap` with the data above on the left and `table` on the
 * right. The gap must be below the first step.
 */
export function joinIn(
  recipe: Recipe,
  listPath: ListPath,
  gap: number,
  table: Step,
  env: SlotEnv = {},
  join: OpStep = DEFAULT_JOIN,
): EditResult {
  const problem = listProblem(recipe, listPath, "table");
  if (problem !== null) return refuse(recipe, problem);
  const list = getList(recipe, listPath);
  const at = Math.max(0, Math.min(gap, list.length));
  if (at === 0) return refuse(recipe, "There is nothing above this point to join with.");
  const step = withSlots(join, { pipe: "left", right: { steps: [table] } });
  if (!canPlace(step, listPath)) return refuse(recipe, BAD_POSITION_TEXT);
  const label = describeSlotOp(join.op).label;
  return done(
    insertStep(recipe, listPath, at, step, env.slotOf),
    `Joined ${laneName({ steps: [table] })} in with ${label}: the data above is on the left and ${laneName({ steps: [table] })} on the right. Use Swap sides to change that.`,
    childPath(listPath, at),
  );
}

/**
 * A table dropped on a gap (section 4.2): at the top of a lane it becomes (or replaces) the lane's source;
 * below the first step it is joined in.
 */
export function dropTable(
  recipe: Recipe,
  listPath: ListPath,
  gap: number,
  table: Step,
  env: SlotEnv = {},
  join: OpStep = DEFAULT_JOIN,
): EditResult {
  const list = getList(recipe, listPath);
  const at = Math.max(0, Math.min(gap, list.length));
  if (at > 0) return joinIn(recipe, listPath, at, table, env, join);
  const problem = listProblem(recipe, listPath, "table");
  if (problem !== null) return refuse(recipe, problem);
  const first = list[0];
  const name = laneName({ steps: [table] });
  if (first !== undefined && isSource(first, env)) {
    return done(
      normaliseRecipe(setAt(recipe, `${listPath}/0`, table), env.slotOf),
      `Replaced the source with ${name}.`,
      `${listPath}/0`,
    );
  }
  return done(
    insertStep(recipe, listPath, 0, table, env.slotOf),
    `Added ${name} as the source of this lane.`,
    `${listPath}/0`,
  );
}

/** Insert an operation at a gap (section 4.2, first row). A binary op gets its slots and, below the first step, the pipe. */
export function insertOp(
  recipe: Recipe,
  listPath: ListPath,
  gap: number,
  step: Step,
  env: SlotEnv = {},
): EditResult {
  const problem = listProblem(recipe, listPath, "op");
  if (problem !== null) return refuse(recipe, problem);
  if (!canPlace(step, listPath)) return refuse(recipe, BAD_POSITION_TEXT);
  const list = getList(recipe, listPath);
  const at = Math.max(0, Math.min(gap, list.length));
  return done(
    insertStep(recipe, listPath, at, completeSlotStep(step, env), env.slotOf),
    "Added the operation.",
    childPath(listPath, at),
  );
}

/** An operation dropped on a slot (section 4.2): refused for the piped slot, else added at the end of its lane. */
export function dropOpOnSlot(
  recipe: Recipe,
  stepPath: StepPath,
  slot: SlotName,
  step: Step,
  env: SlotEnv = {},
): EditResult {
  const listPath = `${stepPath}/${slot}/steps`;
  const list = getList(recipe, listPath);
  return insertOp(recipe, listPath, list.length, step, env);
}

/** A table dropped on a slot (section 4.2): `fillSlot`. */
export function dropTableOnSlot(
  recipe: Recipe,
  stepPath: StepPath,
  slot: SlotName,
  table: Step,
  env: SlotEnv = {},
): EditResult {
  return fillSlot(recipe, stepPath, slot, table, env);
}

/** The pipe chip or a Tree socket dropped on a slot (section 4.2): on the other slot of its own step it swaps sides. */
export function dropPipe(
  recipe: Recipe,
  stepPath: StepPath,
  targetSlot: SlotName,
  env: SlotEnv = {},
): EditResult {
  const found = slotStepAt(recipe, stepPath, env);
  if (found === undefined || found.step.pipe === undefined) {
    return refuse(recipe, "This step takes no data from above.");
  }
  if (found.step.pipe === targetSlot)
    return refuse(recipe, "The data above already feeds that side.");
  if (found.family !== "right") {
    return refuse(recipe, "The data above can only feed the base of this step.");
  }
  return swap(recipe, stepPath, env);
}

/**
 * A step dropped on a gap, slots included (section 4.2, last row): `moveStep`, with the refusals made
 * visible. A step may not go into its own slot, and a lane that holds no list (the piped slot) takes nothing.
 */
export function moveStepChecked(
  recipe: Recipe,
  from: StepPath,
  toList: ListPath,
  gap: number,
  env: SlotEnv = {},
): EditResult {
  if (isWithin(toList, from)) {
    const rest = parsePath(toList).slice(parsePath(from).length)[0];
    const own = rest === "left" || rest === "right" || rest === "base" || rest === "step";
    return refuse(recipe, own ? OWN_SLOT_TEXT : "A step can't be moved into itself.");
  }
  const step = getStep(recipe, from);
  if (step === undefined) throw new RangeError(`no step at ${from}`);
  const problem = listProblem(recipe, toList, "op");
  if (problem !== null) return refuse(recipe, problem);
  if (!canPlace(step, toList)) return refuse(recipe, BAD_POSITION_TEXT);
  return done(moveStep(recipe, from, toList, gap, env.slotOf), "Moved the step.");
}

/** The announcement for a move into a lane: "Step 1 of 2 in the right side of Join" (section 7). */
export function moveAnnouncement(recipe: Recipe, path: StepPath): string {
  const { listPath, index } = splitStepPath(path);
  const count = getList(recipe, listPath).length;
  const where = slotOfList(listPath);
  const base = `Step ${index + 1} of ${count}`;
  if (where === null) return base;
  const owner = getStep(recipe, where.step);
  const label =
    owner !== undefined && owner.kind === "op" ? describeSlotOp(owner.op).label : "the step";
  return `${base} in the ${where.slot} side of ${label}`;
}
