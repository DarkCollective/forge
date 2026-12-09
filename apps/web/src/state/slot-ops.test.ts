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
import type { Recipe, Step } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { moveTarget } from "../recipe/move.js";
import { ownerOfList, pathAfterMove, stepNumber } from "../recipe/paths.js";
import { DEFAULT_LAYOUT } from "./layout.js";
import { createActions, createAppStore } from "./actions.js";
import {
  childLists,
  countSteps,
  getList,
  getStep,
  insertStep,
  isWithin,
  moveStep,
  normaliseRecipe,
  registerNames,
  removeStep,
} from "./recipe-ops.js";
import {
  FIRST_STEP_TEXT,
  OWN_SLOT_TEXT,
  dropOpOnSlot,
  dropPipe,
  dropTable,
  dropTableOnSlot,
  fillSlot,
  insertOp,
  joinIn,
  mainLine,
  mainLineAvailability,
  moveAnnouncement,
  moveStepChecked,
  operatorChangeText,
  piped,
  swap,
} from "./slot-ops.js";
import type { SlotEnv } from "./slot-ops.js";

const BINARY = new Set([
  "relix:theta-join",
  "relix:left-join",
  "relix:anti-join",
  "relix:difference",
  "relix:union",
]);
const env: SlotEnv = {
  slotOf: (op) =>
    BINARY.has(op) ? "right" : op === "relix:fix" || op === "relix:iterate" ? "step" : undefined,
};

const op = (name: string, params?: Record<string, string>): Step =>
  params === undefined ? { kind: "op", op: name } : ({ kind: "op", op: name, params } as Step);
const table = (tab: string): Step => op("relix:input", { tab });
const rec = (steps: Step[]): Recipe => ({ forge: 1, steps }) as Recipe;
const joinStep = (extra: Record<string, unknown>, name = "relix:theta-join"): Step =>
  ({ kind: "op", op: name, params: { on: "customer_id = id" }, ...extra }) as Step;

const nz = [table("customers.csv"), op("relix:select", { cond: "country = 'NZ'" })];
/** The recipe of RELIX-LANES.md section 3.2, "before". */
function orders(name = "relix:theta-join"): Recipe {
  return rec([
    op("input:tab", { tab: "orders.b64" }),
    op("base64:decode"),
    op("csv:parse"),
    op("relix:select", { cond: "status = 'paid'" }),
    joinStep({ pipe: "left", right: { steps: nz } }, name),
    op("relix:group"),
    op("relix:sort"),
  ]);
}
const lane = (steps: Step[]) => ({ steps });
const text = (r: { announcement: string }) => r.announcement;

describe("childLists, paths and isWithin on slots", () => {
  it("lists only the slots that hold a lane, with their paths", () => {
    const r = orders();
    const join = getStep(r, "/steps/4") as Step;
    const lists = childLists(join, "/steps/4");
    expect(lists.map((l) => [l.key, l.path, l.steps.length])).toEqual([
      ["right", "/steps/4/right/steps", 2],
    ]);
    expect(getList(r, "/steps/4/right/steps")).toHaveLength(2);
    expect(countSteps(r.steps)).toBe(9);
  });
  it("lists both lanes of a step without a pipe, and base/step of a fix", () => {
    const both = joinStep({ left: lane([]), right: lane([]) });
    expect(childLists(both, "/steps/0").map((l) => l.path)).toEqual([
      "/steps/0/left/steps",
      "/steps/0/right/steps",
    ]);
    const fix = { kind: "op", op: "relix:fix", pipe: "base", step: lane([]) } as Step;
    expect(childLists(fix, "/steps/1").map((l) => l.path)).toEqual(["/steps/1/step/steps"]);
  });
  it("a slot path is within its own step, so a step cannot enter its own slot", () => {
    expect(isWithin("/steps/4/right/steps", "/steps/4")).toBe(true);
    expect(isWithin("/steps/4/right/steps/1", "/steps/4/right/steps/1")).toBe(true);
    expect(isWithin("/steps/5", "/steps/4")).toBe(false);
  });
  it("ownerOfList and stepNumber understand a slot lane", () => {
    expect(ownerOfList("/steps/4/right/steps")).toBe("/steps/4");
    expect(ownerOfList("/steps/4/steps")).toBe("/steps/4");
    expect(ownerOfList("/steps")).toBeNull();
    expect(stepNumber("/steps/4/right/steps/1")).toBe("5.2");
  });
  it("registers inside a slot lane are found", () => {
    const r = rec([
      op("a:a"),
      joinStep({ pipe: "left", right: lane([{ kind: "register", name: "t", steps: [] } as Step]) }),
    ]);
    expect(registerNames(r).has("t")).toBe(true);
  });
});

describe("normal form (section 2.3)", () => {
  it("rule 1: a first step loses its pipe and the piped slot becomes an empty lane", () => {
    const r = normaliseRecipe(rec([joinStep({ pipe: "left", right: lane(nz) })]));
    expect(r.steps[0]).toEqual(joinStep({ left: lane([]), right: lane(nz) }));
  });
  it("rule 2: after the first step the first empty slot takes the pipe, left before right", () => {
    const a = normaliseRecipe(rec([op("a:a"), joinStep({ left: lane([]), right: lane([]) })]));
    expect((a.steps[1] as { pipe?: string }).pipe).toBe("left");
    const b = normaliseRecipe(rec([op("a:a"), joinStep({ left: lane(nz), right: lane([]) })]));
    expect(b.steps[1]).toEqual(joinStep({ pipe: "right", left: lane(nz) }));
  });
  it("rule 2: with both lanes full the step stays unpiped", () => {
    const r = rec([op("a:a"), joinStep({ left: lane(nz), right: lane(nz) })]);
    expect(normaliseRecipe(r)).toBe(r);
  });
  it("rule 2 for a base-and-step step puts the pipe on base only", () => {
    const r = normaliseRecipe(
      rec([op("a:a"), { kind: "op", op: "relix:fix", base: lane([]), step: lane([]) } as Step]),
    );
    expect(r.steps[1]).toEqual({ kind: "op", op: "relix:fix", pipe: "base", step: lane([]) });
    const full = rec([
      op("a:a"),
      { kind: "op", op: "relix:fix", base: lane(nz), step: lane([]) } as Step,
    ]);
    expect(normaliseRecipe(full)).toBe(full);
  });
  it("rules 3 and 4: the piped slot is absent and the other exists", () => {
    const r = normaliseRecipe(rec([op("a:a"), joinStep({ pipe: "left", left: lane(nz) })]));
    expect(r.steps[1]).toEqual(joinStep({ pipe: "left", right: lane([]) }));
  });
  it("recurses into slot lanes", () => {
    const inner = joinStep({ pipe: "left", right: lane([]) });
    const r = normaliseRecipe(rec([op("a:a"), joinStep({ pipe: "left", right: lane([inner]) })]));
    const got = getStep(r, "/steps/1/right/steps/0") as unknown as Record<string, unknown>;
    expect(got.pipe).toBeUndefined();
    expect(got.left).toEqual(lane([]));
  });
  it("leaves a pipeline without slots as the same object, so linear editing is unchanged", () => {
    const r = rec([
      op("a:a"),
      {
        kind: "fork",
        split: { value: "\n", enc: "utf8" },
        join: { value: "\n", enc: "utf8" },
        steps: [op("b:b")],
      } as Step,
    ]);
    expect(normaliseRecipe(r)).toBe(r);
    expect(
      insertStep(r, "/steps", 1, op("c:c")).steps.map((s) => (s as { op?: string }).op),
    ).toEqual(["a:a", "c:c", undefined]);
  });
  it("is applied after insert, remove and move", () => {
    const r = orders();
    // removing the steps above the join one by one: when the join becomes first its pipe goes
    let cur = r;
    for (let i = 0; i < 4; i += 1) cur = removeStep(cur, "/steps/0", env.slotOf);
    expect(cur.steps[0]).toEqual(joinStep({ left: lane([]), right: lane(nz) }));
    // moving the join to the top does the same
    const moved = moveStep(r, "/steps/4", "/steps", 0, env.slotOf);
    expect(moved.steps[0]).toEqual(joinStep({ left: lane([]), right: lane(nz) }));
    // inserting a step before a join whose lanes are both full leaves it unpiped
    const full = rec([joinStep({ left: lane(nz), right: lane(nz) })]);
    expect(insertStep(full, "/steps", 0, op("a:a"), env.slotOf).steps[1]).toEqual(full.steps[0]);
  });
});

describe("section 4.2, row by row", () => {
  it("row 1: an op on a gap; a binary op below the first step takes the pipe on the left, at the top it has none", () => {
    const base = rec([op("a:a"), op("b:b")]);
    const mid = insertOp(base, "/steps", 1, op("relix:theta-join"), env);
    expect(mid.ok).toBe(true);
    expect(mid.path).toBe("/steps/1");
    expect(getStep(mid.recipe, "/steps/1")).toEqual({
      kind: "op",
      op: "relix:theta-join",
      pipe: "left",
      right: lane([]),
    });
    const top = insertOp(base, "/steps", 0, op("relix:theta-join"), env);
    expect(getStep(top.recipe, "/steps/0")).toEqual({
      kind: "op",
      op: "relix:theta-join",
      left: lane([]),
      right: lane([]),
    });
    // a plain op is inserted as it is, and into a slot lane too
    const plain = insertOp(orders(), "/steps/4/right/steps", 1, op("relix:project"), env);
    expect(
      getList(plain.recipe, "/steps/4/right/steps").map((s) => (s as { op: string }).op),
    ).toEqual(["relix:input", "relix:project", "relix:select"]);
  });
  it("row 2: an op on a slot that holds a lane is added at the end of the lane", () => {
    const r = dropOpOnSlot(orders(), "/steps/4", "right", op("relix:project"), env);
    expect(r.ok).toBe(true);
    expect(getList(r.recipe, "/steps/4/right/steps").at(-1)).toEqual(op("relix:project"));
    expect(r.path).toBe("/steps/4/right/steps/2");
  });
  it("row 3: an op on the piped slot is refused with the text of the table", () => {
    const r = dropOpOnSlot(orders(), "/steps/4", "left", op("relix:project"), env);
    expect(r.ok).toBe(false);
    expect(text(r)).toBe(
      "The left side takes the data above. Drop the operation on the main line instead.",
    );
    expect(text(r)).toBe(piped.op("left"));
  });
  it("row 4: a table on the gap at the top of a lane becomes the source, or replaces the source", () => {
    const empty = rec([op("a:a")]);
    const first = dropTable(empty, "/steps", 0, table("t.csv"), env);
    expect(getList(first.recipe, "/steps").map((s) => (s as { op: string }).op)).toEqual([
      "relix:input",
      "a:a",
    ]);
    const again = dropTable(first.recipe, "/steps", 0, table("u.csv"), env);
    expect(getList(again.recipe, "/steps")).toEqual([table("u.csv"), op("a:a")]);
    // the same inside a slot lane, where the source is replaced and the rest kept
    const inLane = dropTable(orders(), "/steps/4/right/steps", 0, table("vip.csv"), env);
    expect(getList(inLane.recipe, "/steps/4/right/steps")).toEqual([table("vip.csv"), nz[1]]);
  });
  it("row 5: a table on a gap between steps joins it in, data on the left and table on the right", () => {
    const r = joinIn(rec([op("a:a"), op("b:b")]), "/steps", 1, table("c.csv"), env);
    expect(r.ok).toBe(true);
    expect(getStep(r.recipe, "/steps/1")).toEqual({
      kind: "op",
      op: "relix:theta-join",
      pipe: "left",
      right: lane([table("c.csv")]),
    });
    expect(text(r)).toContain("Swap sides");
    const viaDrop = dropTable(rec([op("a:a"), op("b:b")]), "/steps", 2, table("c.csv"), env);
    expect(getStep(viaDrop.recipe, "/steps/2")).toEqual(getStep(r.recipe, "/steps/1"));
    // inside a lane too
    const nested = dropTable(orders(), "/steps/4/right/steps", 1, table("v.csv"), env);
    expect(getStep(nested.recipe, "/steps/4/right/steps/1")).toMatchObject({
      pipe: "left",
      right: lane([table("v.csv")]),
    });
    // nothing above the top of a lane to join with
    expect(joinIn(rec([op("a:a")]), "/steps", 0, table("c.csv"), env).ok).toBe(false);
  });
  it("row 6: a table on an empty slot fills it; on the piped slot with an empty other side the pipe moves first", () => {
    const emptyRight = rec([op("a:a"), joinStep({ pipe: "left", right: lane([]) })]);
    const a = fillSlot(emptyRight, "/steps/1", "right", table("c.csv"), env);
    expect(getStep(a.recipe, "/steps/1")).toEqual(
      joinStep({ pipe: "left", right: lane([table("c.csv")]) }),
    );
    const b = fillSlot(emptyRight, "/steps/1", "left", table("c.csv"), env);
    expect(b.ok).toBe(true);
    expect(getStep(b.recipe, "/steps/1")).toEqual(
      joinStep({ pipe: "right", left: lane([table("c.csv")]) }),
    );
    const viaSlot = dropTableOnSlot(emptyRight, "/steps/1", "left", table("c.csv"), env);
    expect(viaSlot.recipe).toEqual(b.recipe);
  });
  it("row 7: a table on the piped slot while the other side is full is refused", () => {
    const r = fillSlot(orders(), "/steps/4", "left", table("c.csv"), env);
    expect(r.ok).toBe(false);
    expect(text(r)).toBe(
      "The left side takes the data above. Drop the table on the right side, or swap sides first.",
    );
  });
  it("row 8: a table on a slot that holds a lane replaces its source, or goes to its start", () => {
    const repl = fillSlot(orders(), "/steps/4", "right", table("vip.csv"), env);
    expect(getList(repl.recipe, "/steps/4/right/steps")).toEqual([table("vip.csv"), nz[1]]);
    const noSource = rec([op("a:a"), joinStep({ pipe: "left", right: lane([op("csv:parse")]) })]);
    const start = fillSlot(noSource, "/steps/1", "right", table("vip.csv"), env);
    expect(getList(start.recipe, "/steps/1/right/steps")).toEqual([
      table("vip.csv"),
      op("csv:parse"),
    ]);
  });
  it("row 9: the pipe chip dropped on the other slot swaps sides; on its own slot it does nothing", () => {
    const r = dropPipe(orders(), "/steps/4", "right", env);
    expect(r.ok).toBe(true);
    expect(r.recipe).toEqual(swap(orders(), "/steps/4", env).recipe);
    expect(dropPipe(orders(), "/steps/4", "left", env).ok).toBe(false);
    // a base-and-step step's data above can only feed the base
    const fix = rec([
      op("a:a"),
      { kind: "op", op: "relix:fix", pipe: "base", step: lane([]) } as Step,
    ]);
    expect(dropPipe(fix, "/steps/1", "step", env).ok).toBe(false);
  });
  it("row 10: a step card dropped on a gap in another lane, slots included, moves; into its own slot is refused", () => {
    const r = rec([op("a:a"), op("b:b"), joinStep({ pipe: "left", right: lane(nz) })]);
    // into the right slot of the join, at its start
    const m = moveStepChecked(r, "/steps/0", "/steps/2/right/steps", 0, env);
    expect(m.ok).toBe(true);
    expect(getList(m.recipe, "/steps/1/right/steps")[0]).toEqual(op("a:a"));
    expect(pathAfterMove("/steps/0", "/steps/2/right/steps", 0)).toBe("/steps/1/right/steps/0");
    // out of a slot, to the main line
    const out = moveStepChecked(r, "/steps/2/right/steps/1", "/steps", 0, env);
    expect(out.recipe.steps[0]).toEqual(nz[1]);
    // the join into its own slot
    const own = moveStepChecked(r, "/steps/2", "/steps/2/right/steps", 1, env);
    expect(own.ok).toBe(false);
    expect(text(own)).toBe(OWN_SLOT_TEXT);
    expect(own.recipe).toBe(r);
    expect(text(own)).toBe("A step can't be moved into its own slot.");
    // the piped slot holds no lane, so nothing can be moved there
    expect(moveStepChecked(r, "/steps/0", "/steps/2/left/steps", 0, env).ok).toBe(false);
    // a Return never goes into a slot lane
    const withReturn = rec([
      { kind: "return" } as Step,
      joinStep({ pipe: "left", right: lane([]) }),
    ]);
    expect(moveStepChecked(withReturn, "/steps/0", "/steps/1/right/steps", 0, env).ok).toBe(false);
    expect(moveStep(withReturn, "/steps/0", "/steps/1/right/steps", 0)).toBe(withReturn);
  });
  it("inserts and removes inside slot lanes with insertStep and removeStep", () => {
    const r = insertStep(orders(), "/steps/4/right/steps", 1, op("x:x"));
    expect(getList(r, "/steps/4/right/steps")).toHaveLength(3);
    expect(getList(removeStep(r, "/steps/4/right/steps/1"), "/steps/4/right/steps")).toEqual(nz);
    expect(() => insertStep(orders(), "/steps/4/left/steps", 0, op("x:x"))).toThrow(RangeError);
  });
});

describe("swap sides (section 3)", () => {
  it("gives the layout of section 3.2 and is an involution", () => {
    const before = orders();
    const after = swap(before, "/steps/4", env);
    expect(after.ok).toBe(true);
    expect(getStep(after.recipe, "/steps/4")).toEqual(joinStep({ pipe: "right", left: lane(nz) }));
    expect(after.recipe.steps).toHaveLength(7);
    expect(swap(after.recipe, "/steps/4", env).recipe).toEqual(before);
  });
  it("trades the lanes of a step with no pipe, and back", () => {
    const a = [table("a.csv")];
    const b = [table("b.csv")];
    const r = rec([joinStep({ left: lane(a), right: lane(b) })]);
    const s = swap(r, "/steps/0", env).recipe;
    expect(getStep(s, "/steps/0")).toEqual(joinStep({ left: lane(b), right: lane(a) }));
    expect(swap(s, "/steps/0", env).recipe).toEqual(r);
  });
  it("works for a step inside a slot lane", () => {
    const inner = joinStep({ pipe: "left", right: lane([table("z.csv")]) });
    const r = rec([op("a:a"), joinStep({ pipe: "left", right: lane([table("y.csv"), inner]) })]);
    const s = swap(r, "/steps/1/right/steps/1", env);
    expect(getStep(s.recipe, "/steps/1/right/steps/1")).toEqual(
      joinStep({ pipe: "right", left: lane([table("z.csv")]) }),
    );
  });
  it("announces what it did for each operator (section 3.1)", () => {
    expect(text(swap(orders(), "/steps/4", env))).toBe(
      "Swapped the sides of Join. It returns the same rows, and the columns of customers.csv now come first.",
    );
    expect(text(swap(orders("relix:left-join"), "/steps/4", env))).toBe(
      "Swapped sides. Left join now keeps every row of customers.csv.",
    );
    expect(text(swap(orders("relix:anti-join"), "/steps/4", env))).toBe(
      "Swapped sides. Anti join now returns rows of customers.csv that have no match.",
    );
    expect(text(swap(orders("relix:difference"), "/steps/4", env))).toBe(
      "Swapped sides. Minus now takes the data above away from customers.csv.",
    );
    // swapping back names the data above on the left
    const back = swap(swap(orders("relix:left-join"), "/steps/4", env).recipe, "/steps/4", env);
    expect(text(back)).toBe("Swapped sides. Left join now keeps every row of the data above.");
    expect(text(swap(orders("relix:union"), "/steps/4", env))).toContain("same rows");
  });
  it("is refused for a base-and-step step, and for a step with no slots", () => {
    const fix = rec([
      op("a:a"),
      { kind: "op", op: "relix:fix", pipe: "base", step: lane([]) } as Step,
    ]);
    expect(swap(fix, "/steps/1", env).ok).toBe(false);
    expect(swap(rec([op("a:a")]), "/steps/0", env).ok).toBe(false);
  });
  it("changing the operator announces that order matters when it does", () => {
    expect(operatorChangeText("relix:theta-join", "relix:left-join")).toBe(
      "Changed Join to Left join. Order matters for this operator, so check which side is which.",
    );
    expect(operatorChangeText("relix:left-join", "relix:theta-join")).toBe(
      "Changed Left join to Join.",
    );
  });
});

describe("main line (section 3.2)", () => {
  it("gives the layout of section 3.2: the join moves to index 2 and the orders steps sit in the left slot", () => {
    const r = mainLine(orders(), "/steps/4", env);
    expect(r.ok).toBe(true);
    expect(r.path).toBe("/steps/2");
    expect(r.recipe.steps.slice(0, 2)).toEqual(nz);
    expect(getStep(r.recipe, "/steps/2")).toEqual(
      joinStep({ pipe: "right", left: lane(orders().steps.slice(0, 4)) }),
    );
    expect(r.recipe.steps.slice(3)).toEqual(orders().steps.slice(5));
    expect(getStep(r.recipe, "/steps/2/left/steps/0")).toEqual(
      op("input:tab", { tab: "orders.b64" }),
    );
    expect(text(r)).toBe(
      "Redrew the pipeline with customers.csv as the main line. The result is unchanged; the steps that were above are now the left side.",
    );
  });
  it("keeps the result-unchanged text when the moved steps begin with a Relix source", () => {
    const r = rec([table("orders.csv"), joinStep({ pipe: "left", right: lane(nz) })]);
    const m = mainLine(r, "/steps/1", env);
    expect(m.ok).toBe(true);
    expect(text(m)).toBe(
      "Redrew the pipeline with customers.csv as the main line. The result is unchanged; the steps that were above are now the left side.",
    );
  });
  it("announces that the result may change when the moved steps do not begin with a source", () => {
    const r = rec([
      op("relix:select", { cond: "status = 'paid'" }),
      joinStep({ pipe: "left", right: lane(nz) }),
    ]);
    const m = mainLine(r, "/steps/1", env);
    expect(m.ok).toBe(true);
    expect(text(m)).toBe(
      "Redrew the pipeline with customers.csv as the main line. The steps that were above now read the customers.csv data, so the result may change.",
    );
  });
  it("judges the first enabled moved step, so a disabled source above a non-source is not a source", () => {
    const disabledSource = { ...op("input:tab", { tab: "orders.b64" }), disabled: true } as Step;
    const r = rec([
      disabledSource,
      op("relix:select", { cond: "a = 1" }),
      joinStep({ pipe: "left", right: lane(nz) }),
    ]);
    const m = mainLine(r, "/steps/2", env);
    expect(m.ok).toBe(true);
    expect(text(m)).toBe(
      "Redrew the pipeline with customers.csv as the main line. The steps that were above now read the customers.csv data, so the result may change.",
    );
  });
  it("is an involution", () => {
    const once = mainLine(orders(), "/steps/4", env).recipe;
    expect(mainLine(once, "/steps/2", env).recipe).toEqual(orders());
    // and the same with the pipe on the right
    const rightPiped = swap(orders(), "/steps/4", env).recipe;
    const m = mainLine(rightPiped, "/steps/4", env);
    expect(getStep(m.recipe, "/steps/2")).toMatchObject({
      pipe: "left",
      right: lane(orders().steps.slice(0, 4)),
    });
    expect(mainLine(m.recipe, "/steps/2", env).recipe).toEqual(rightPiped);
  });
  it("keeps the query: main line then swap is the same two lanes in the other layout", () => {
    const ms = swap(mainLine(orders(), "/steps/4", env).recipe, "/steps/2", env).recipe;
    expect(getStep(ms, "/steps/2")).toMatchObject({
      pipe: "left",
      right: lane(orders().steps.slice(0, 4)),
    });
  });
  it("on a first step says there is no main line to change", () => {
    const r = rec([joinStep({ left: lane(nz), right: lane(nz) })]);
    const m = mainLine(r, "/steps/0", env);
    expect(m.ok).toBe(false);
    expect(m.recipe).toBe(r);
    expect(text(m)).toBe(FIRST_STEP_TEXT);
  });
  it("is disabled, with a reason, when the other lane has no enabled step", () => {
    const empty = rec([op("a:a"), joinStep({ pipe: "left", right: lane([]) })]);
    const a = mainLineAvailability(empty, "/steps/1", env);
    expect(a).toEqual({
      available: false,
      reason: "Main line needs a step on the right side. Add a table there first.",
    });
    const off = rec([
      op("a:a"),
      joinStep({ pipe: "left", right: lane([{ ...table("c.csv"), disabled: true } as Step]) }),
    ]);
    expect(mainLine(off, "/steps/1", env).ok).toBe(false);
    expect(mainLineAvailability(orders(), "/steps/4", env)).toEqual({ available: true });
  });
  it("is refused for an unpiped step, a base-and-step step and a Register above", () => {
    const both = rec([op("a:a"), joinStep({ left: lane(nz), right: lane(nz) })]);
    expect(mainLine(both, "/steps/1", env).ok).toBe(false);
    const fix = rec([
      op("a:a"),
      { kind: "op", op: "relix:fix", pipe: "base", step: lane(nz) } as Step,
    ]);
    expect(mainLine(fix, "/steps/1", env).ok).toBe(false);
    const reg = rec([
      { kind: "register", name: "r", steps: [] } as Step,
      joinStep({ pipe: "left", right: lane(nz) }),
    ]);
    expect(mainLine(reg, "/steps/1", env).ok).toBe(false);
  });
  it("works inside a slot lane, renumbering only that lane", () => {
    const inner = joinStep({ pipe: "left", right: lane([table("z.csv")]) });
    const r = rec([
      op("a:a"),
      joinStep({ pipe: "left", right: lane([table("y.csv"), op("b:b"), inner]) }),
    ]);
    const m = mainLine(r, "/steps/1/right/steps/2", env);
    expect(m.ok).toBe(true);
    expect(getList(m.recipe, "/steps/1/right/steps")[0]).toEqual(table("z.csv"));
    expect(m.path).toBe("/steps/1/right/steps/1");
  });
});

describe("base-and-step steps", () => {
  it("take a table into base or step lanes by the same rules", () => {
    const fix = rec([
      op("a:a"),
      {
        kind: "op",
        op: "relix:fix",
        pipe: "base",
        step: lane([op("relix:recur", { name: "x" })]),
      } as Step,
    ]);
    // base holds the pipe, the step side is not pipeable, so a table on base is refused
    expect(fillSlot(fix, "/steps/1", "base", table("c.csv"), env).ok).toBe(false);
    // a table at the start of the step lane replaces nothing (relix:recur is not a source)
    const s = fillSlot(fix, "/steps/1", "step", table("c.csv"), env);
    expect(getList(s.recipe, "/steps/1/step/steps")).toHaveLength(2);
    // an op dropped on the base slot, which holds the pipe, is refused
    expect(dropOpOnSlot(fix, "/steps/1", "base", op("x:x"), env).ok).toBe(false);
    expect(insertOp(fix, "/steps/1/step/steps", 1, op("x:x"), env).ok).toBe(true);
  });
  it("a fix inserted below the first step takes the pipe on base", () => {
    const r = insertOp(rec([op("a:a")]), "/steps", 1, op("relix:fix"), env);
    expect(getStep(r.recipe, "/steps/1")).toEqual({
      kind: "op",
      op: "relix:fix",
      pipe: "base",
      step: lane([]),
    });
  });
});

describe("keyboard lift stops for slots (section 7)", () => {
  const r = rec([op("a:a"), joinStep({ pipe: "left", right: lane(nz) }), op("z:z")]);
  it("Right enters the non-piped slot lane as its last child; the piped slot has no stop", () => {
    expect(moveTarget(r, "/steps/2", "in")).toEqual({ listPath: "/steps/1/right/steps", gap: 2 });
  });
  it("Left leaves the slot lane to the list that holds the step", () => {
    expect(moveTarget(r, "/steps/1/right/steps/0", "out")).toEqual({ listPath: "/steps", gap: 2 });
  });
  it("Up and Down stay in the lane", () => {
    expect(moveTarget(r, "/steps/1/right/steps/0", "down")).toEqual({
      listPath: "/steps/1/right/steps",
      gap: 2,
    });
    expect(moveTarget(r, "/steps/1/right/steps/0", "up")).toBeNull();
  });
  it("a lifted step has no stop in its own slots", () => {
    expect(moveTarget(r, "/steps/1", "in")).toEqual(null);
  });
  it("announces the slot a step lands in", () => {
    expect(moveAnnouncement(r, "/steps/1/right/steps/0")).toBe(
      "Step 1 of 2 in the right side of Join",
    );
    expect(moveAnnouncement(r, "/steps/2")).toBe("Step 3 of 3");
  });
});

describe("undo restores the tree", () => {
  it("each slot action is one history entry", () => {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    actions.setRecipe(orders());
    const start = store.get().recipe;
    const steps: [string, () => unknown][] = [
      ["swap", () => actions.swapSides("/steps/4")],
      ["main line", () => actions.makeMainLine("/steps/4")],
      ["fill", () => actions.fillSlot("/steps/4", "right", table("v.csv"))],
      ["join in", () => actions.joinIn("/steps", 2, table("v.csv"))],
      ["drop table", () => actions.dropTable("/steps", 0, table("v.csv"))],
      ["drop op", () => actions.dropOp("/steps/4/right/steps", 1, op("x:x"))],
      ["op on slot", () => actions.dropOpOnSlot("/steps/4", "right", op("x:x"))],
      ["pipe", () => actions.dropPipe("/steps/4", "right")],
      ["move", () => actions.moveStepChecked("/steps/0", "/steps/4/right/steps", 0)],
    ];
    for (const [name, run] of steps) {
      const before = store.get().recipe;
      const pastBefore = store.get().history.past.length;
      run();
      expect(store.get().recipe, name).not.toBe(before);
      expect(store.get().history.past.length, name).toBe(pastBefore + 1);
      actions.undo();
      expect(store.get().recipe, name).toBe(before);
      expect(store.get().ui.announcement.text, name).not.toBe("");
    }
    expect(store.get().recipe).toBe(start);
  });
  it("a refused gesture changes nothing, adds no history and announces why", () => {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    actions.setRecipe(orders());
    const past = store.get().history.past.length;
    const r = actions.dropOpOnSlot("/steps/4", "left", op("x:x"));
    expect(r.ok).toBe(false);
    expect(store.get().history.past).toHaveLength(past);
    expect(store.get().ui.announcement.text).toBe(piped.op("left"));
  });
  it("addOp and removeStep keep the normal form", () => {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    actions.setRecipe(orders());
    actions.removeStep("/steps/0");
    expect(getStep(store.get().recipe, "/steps/3")).toMatchObject({ pipe: "left" });
  });
});
