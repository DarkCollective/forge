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
// The normal form of slot steps (RELIX-LANES.md section 2.3), as pure functions over step objects.
// This module imports nothing from `recipe-ops`, which applies it after every edit.
import { SLOT_FAMILIES, SLOT_NAMES } from "@forge/recipe";
import type { OpStep, SlotLane, SlotName, SlotPipe, Step } from "@forge/recipe";

export type SlotFamilyKey = "right" | "step";

/** Which slot family an op belongs to, by its catalogue slot parameter (`"right"` or `"step"`). */
export type SlotOf = (op: string) => SlotFamilyKey | undefined;

/** The family named by the slot keys a step already carries; undefined when it has none or mixes both. */
export function familyOfKeys(step: OpStep): SlotFamilyKey | undefined {
  const binary =
    step.left !== undefined ||
    step.right !== undefined ||
    step.pipe === "left" ||
    step.pipe === "right";
  const loop = step.base !== undefined || step.step !== undefined || step.pipe === "base";
  if (binary === loop) return undefined;
  return binary ? "right" : "step";
}

/** The slot family of an op step, from the catalogue when it knows the op, else from the keys. */
export function familyOf(step: Step, slotOf?: SlotOf): SlotFamilyKey | undefined {
  if (step.kind !== "op") return undefined;
  const keyed = familyOfKeys(step);
  const known = slotOf?.(step.op);
  if (known === undefined) return keyed;
  // A step that uses the other family's keys is invalid; leave it for the validator.
  const hasKeys = SLOT_NAMES.some((n) => step[n] !== undefined) || step.pipe !== undefined;
  return hasKeys && keyed !== known ? undefined : known;
}

export const EMPTY_LANE: SlotLane = Object.freeze({ steps: Object.freeze([]) as readonly Step[] });

export function isEmptyLane(lane: SlotLane | undefined): boolean {
  return lane === undefined || lane.steps.length === 0;
}

/** The normal form of one slot step at position `index` of its list (rules 1 to 4); the same object when it already is. */
export function normaliseSlotStep(step: OpStep, index: number, family: SlotFamilyKey): OpStep {
  const [first, second] = SLOT_FAMILIES[family].slots;
  const pipeable = SLOT_FAMILIES[family].pipeable;
  let pipe: SlotPipe | undefined = step.pipe;
  const lanes: Record<SlotName, SlotLane | undefined> = {
    left: step.left,
    right: step.right,
    base: step.base,
    step: step.step,
  };
  if (index === 0) {
    pipe = undefined; // rule 1: the piped slot becomes a lane below
  } else if (pipe === undefined) {
    // rule 2: the first empty pipeable slot takes the pipe
    pipe = pipeable.find((s) => isEmptyLane(lanes[s]));
  }
  for (const slot of [first, second]) {
    if (slot === pipe)
      lanes[slot] = undefined; // rule 3
    else lanes[slot] = lanes[slot] ?? EMPTY_LANE; // rule 4
  }
  const same = pipe === step.pipe && lanes[first] === step[first] && lanes[second] === step[second];
  if (same) return step;
  const next: Record<string, unknown> = { ...step };
  delete next.pipe;
  for (const n of SLOT_NAMES) delete next[n];
  if (pipe !== undefined) next.pipe = pipe;
  for (const slot of [first, second]) if (lanes[slot] !== undefined) next[slot] = lanes[slot];
  return next as unknown as OpStep;
}

/**
 * Normalise a list and, recursively, every list below it (slot lanes and the child lists of other
 * containers). Returns the same array when nothing changes, so a recipe without slots is untouched.
 */
export function normaliseSteps(steps: readonly Step[], slotOf?: SlotOf): readonly Step[] {
  let changed = false;
  const out = steps.map((step, i) => {
    const next = normaliseStep(step, i, slotOf);
    if (next !== step) changed = true;
    return next;
  });
  return changed ? out : steps;
}

function normaliseStep(step: Step, index: number, slotOf?: SlotOf): Step {
  let cur: Step = step;
  const family = familyOf(cur, slotOf);
  if (family !== undefined && cur.kind === "op") cur = normaliseSlotStep(cur, index, family);
  switch (cur.kind) {
    case "op": {
      let next: OpStep = cur;
      for (const n of SLOT_NAMES) {
        const lane = cur[n];
        if (lane === undefined) continue;
        const steps = normaliseSteps(lane.steps, slotOf);
        if (steps !== lane.steps) next = { ...next, [n]: { ...lane, steps } };
      }
      return next;
    }
    case "fork":
    case "subsection":
    case "repeat":
    case "register": {
      const steps = normaliseSteps(cur.steps, slotOf);
      return steps === cur.steps ? cur : { ...cur, steps };
    }
    case "if": {
      const then = normaliseSteps(cur.then, slotOf);
      const other = cur.else === undefined ? undefined : normaliseSteps(cur.else, slotOf);
      return then === cur.then && other === cur.else
        ? cur
        : ({ ...cur, then, ...(other === undefined ? {} : { else: other }) } as Step);
    }
    default:
      return cur;
  }
}
