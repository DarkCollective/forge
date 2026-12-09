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
// RL3: the pure parts of the lanes rendering (types through the lanes, the traffic light, table steps, texts) and the
// gesture sequences of RELIX-LANES.md section 11.2 driven through the store the way the pane drives them.
import type { CatalogueOp } from "@forge/ops";
import type { OpStep, Recipe, Step } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { createActions, createAppStore } from "../state/actions.js";
import { canDropOn, canDropOnSlot } from "../state/dnd.js";
import type { DragPayload } from "../state/dnd.js";
import { DEFAULT_LAYOUT } from "../state/layout.js";
import { getList, getStep, moveStep } from "../state/recipe-ops.js";
import { moveTarget } from "./move.js";
import { pathAfterMove } from "./paths.js";
import {
  conversionsOf,
  dataAboveAt,
  hasSlotOps,
  isRelationTab,
  isSourceStep,
  laneEndMessage,
  laneEndType,
  orderNote,
  pipedSlotMessage,
  slotFamilyOfOp,
  slotNeed,
  slotRegionLabel,
  slotTitle,
  slotViews,
  tableStep,
  typeBadge,
  typeFrom,
} from "./slots.js";

const ext = (kind: string) => ({ input: "ext", inputKind: kind, output: "ext", outputKind: kind });
const catOp = (qname: string, extra: Record<string, unknown>): CatalogueOp =>
  ({
    qname,
    name: qname.slice(qname.indexOf(":") + 1),
    vocab: qname.slice(0, qname.indexOf(":")),
    aliases: [],
    input: "any",
    output: "any",
    ...extra,
  }) as unknown as CatalogueOp;

const OPS: readonly CatalogueOp[] = [
  catOp("input:tab", { input: "any", output: "bytes" }),
  catOp("relix:input", { input: "any", output: "ext", outputKind: "relation" }),
  catOp("base64:decode", { input: "bytes", output: "bytes" }),
  catOp("csv:parse", { input: "bytes", output: "ext", outputKind: "table" }),
  catOp("relix:select", ext("relation")),
  catOp("relix:theta-join", { ...ext("relation"), slot: "right" }),
  catOp("relix:left-join", { ...ext("relation"), slot: "right" }),
  catOp("relix:fix", { ...ext("relation"), slot: "step" }),
];
const opOf = (q: string): CatalogueOp | undefined => OPS.find((o) => o.qname === q);
const CONVERSIONS = conversionsOf([
  { from: "table", to: "relation" },
  { from: "relation", to: "table" },
]);

const op = (name: string, params?: Record<string, unknown>): Step =>
  params === undefined ? { kind: "op", op: name } : ({ kind: "op", op: name, params } as Step);
const rec = (steps: Step[]): Recipe => ({ forge: 1, steps }) as Recipe;
const join = (extra: Record<string, unknown>, name = "relix:theta-join"): Step =>
  ({ kind: "op", op: name, params: { on: "customer_id = id" }, ...extra }) as Step;

/** orders.b64 -> decode -> parse -> select -> join(right: customers.csv, select) -> group */
function orders(): Recipe {
  return rec([
    op("input:tab", { tab: "orders.b64" }),
    op("base64:decode"),
    op("csv:parse"),
    op("relix:select", { cond: "status = 'paid'" }),
    join({
      pipe: "left",
      right: { steps: [op("relix:input", { tab: "customers.csv" }), op("relix:select")] },
    }),
    op("relix:group"),
  ]);
}

describe("slot ops in the catalogue", () => {
  it("reads the family from the catalogue's slot parameter", () => {
    expect(slotFamilyOfOp(opOf("relix:theta-join"))).toBe("right");
    expect(slotFamilyOfOp(opOf("relix:fix"))).toBe("step");
    expect(slotFamilyOfOp(opOf("relix:select"))).toBeUndefined();
    expect(slotFamilyOfOp(undefined)).toBeUndefined();
  });
  it("offers tables only when the catalogue has a slot op", () => {
    expect(hasSlotOps(OPS)).toBe(true);
    expect(hasSlotOps(OPS.filter((o) => o.slot === undefined))).toBe(false);
    expect(hasSlotOps(null)).toBe(false);
  });
});

describe("tables", () => {
  it("a tab in a relation format becomes relix:input, any other tab input:tab", () => {
    for (const n of ["a.csv", "A.TSV", "x.json", "x.ndjson", "x.jsonl"]) {
      expect(isRelationTab(n), n).toBe(true);
      expect(tableStep(n, OPS)).toMatchObject({ op: "relix:input", params: { tab: n } });
    }
    expect(isRelationTab("orders.b64")).toBe(false);
    expect(tableStep("orders.b64", OPS)).toMatchObject({
      op: "input:tab",
      params: { tab: "orders.b64" },
    });
  });
  it("uses the other source op when the catalogue lacks the one that was meant", () => {
    const noRelix = OPS.filter((o) => o.qname !== "relix:input");
    expect(tableStep("a.csv", noRelix).op).toBe("input:tab");
    const noTab = OPS.filter((o) => o.qname !== "input:tab");
    expect(tableStep("a.b64", noTab).op).toBe("relix:input");
    expect(tableStep("a.csv", null).op).toBe("relix:input");
  });
  it("a source step is a named-input op", () => {
    expect(isSourceStep(tableStep("a.csv", OPS))).toBe(true);
    expect(isSourceStep(op("csv:parse"))).toBe(false);
    expect(isSourceStep({ kind: "return" })).toBe(false);
  });
});

describe("types through the lanes", () => {
  const r = orders();
  it("the main line starts with bytes and follows the declared outputs", () => {
    expect(dataAboveAt(r, "/steps/0", OPS)).toBe("bytes");
    expect(dataAboveAt(r, "/steps/2", OPS)).toBe("bytes");
    expect(dataAboveAt(r, "/steps/3", OPS)).toBe("ext{table}");
    expect(dataAboveAt(r, "/steps/5", OPS)).toBe("ext{relation}");
  });
  it("a slot lane runs on a copy of the data that enters its slot step", () => {
    // the join sits at /steps/4: the data entering it is the table the Select above leaves
    expect(dataAboveAt(r, "/steps/4/right/steps/0", OPS)).toBe(dataAboveAt(r, "/steps/4", OPS));
    expect(dataAboveAt(r, "/steps/4/right/steps/1", OPS)).toBe("ext{relation}");
  });
  it("other containers are not followed", () => {
    const f = rec([
      op("base64:decode"),
      {
        kind: "fork",
        split: { value: "\n", enc: "utf8" },
        join: { value: "\n", enc: "utf8" },
        steps: [op("csv:parse")],
      } as Step,
    ]);
    expect(dataAboveAt(f, "/steps/1/steps/0", OPS)).toBeNull();
  });
  it("a lane inside a lane follows the chain of entering data", () => {
    const inner = join({ pipe: "left", right: { steps: [op("relix:input", { tab: "c.csv" })] } });
    const outer = rec([
      op("csv:parse"),
      join({ pipe: "left", right: { steps: [op("relix:input", { tab: "a.csv" }), inner] } }),
    ]);
    // inside the outer right lane, below the source, the data is the relation the source leaves
    expect(dataAboveAt(outer, "/steps/1/right/steps/1", OPS)).toBe("ext{relation}");
    expect(dataAboveAt(outer, "/steps/1/right/steps/1/right/steps/0", OPS)).toBe("ext{relation}");
  });
  it("typeFrom skips disabled steps and starts from the entering type", () => {
    const steps: Step[] = [{ ...op("csv:parse"), disabled: true } as Step, op("relix:select")];
    expect(typeFrom(steps, 1, OPS, "bytes")).toBe("bytes");
    expect(typeFrom(steps, 0, OPS, "str")).toBe("str");
    expect(typeFrom([op("zzz:unknown")], 1, OPS, "bytes")).toBe("unknown");
  });
  it("laneEndType is the type the lane ends in, unknown when empty", () => {
    expect(laneEndType([], OPS, "bytes")).toBe("unknown");
    expect(laneEndType([op("base64:decode")], OPS, "bytes")).toBe("bytes");
    expect(laneEndType([op("csv:parse")], OPS, "bytes")).toBe("ext{table}");
    expect(laneEndType([{ ...op("csv:parse"), disabled: true } as Step], OPS, "bytes")).toBe(
      "unknown",
    );
  });
});

describe("the traffic light on slots", () => {
  const need = slotNeed(opOf("relix:theta-join"));
  it("the need is the op's data input", () => {
    expect(need).toEqual({ type: "ext", kind: "relation" });
    expect(slotNeed(undefined)).toEqual({ type: "any" });
  });
  it("bytes above a slot that takes the data above: red, and the repair is named", () => {
    const m = pipedSlotMessage(need, "bytes", CONVERSIONS);
    expect(m).toEqual({
      level: "no",
      text: "The data above is bytes. Add a parse step above this step.",
    });
  });
  it("a table above a relation slot fits through the lift, and a relation above a table slot converts", () => {
    expect(pipedSlotMessage(need, "ext{table}", CONVERSIONS)).toBeNull();
    const tableNeed = { type: "ext", kind: "table" } as const;
    const m = pipedSlotMessage(tableNeed, "ext{relation}", CONVERSIONS);
    expect(m?.level).toBe("converts");
    expect(m?.text).toContain("runs the query first");
  });
  it("another kind is red with the reason", () => {
    const m = pipedSlotMessage(need, "ext{graph}");
    expect(m?.level).toBe("no");
    expect(m?.text).toContain("needs a relation");
  });
  it("a lane that ends in bytes: red; in a table or relation: nothing; unknown: nothing", () => {
    expect(laneEndMessage("bytes", need, CONVERSIONS)).toEqual({
      level: "no",
      text: "This side ends as bytes. Add a parse step to it.",
    });
    expect(laneEndMessage("ext{table}", need, CONVERSIONS)).toBeNull();
    expect(laneEndMessage("ext{relation}", need, CONVERSIONS)).toBeNull();
    expect(laneEndMessage("unknown", need, CONVERSIONS)).toBeNull();
    expect(laneEndMessage("ext{graph}", need)?.level).toBe("no");
  });
  it("conversions into a relation are lifts", () => {
    expect(CONVERSIONS).toEqual([
      { from: "table", to: "relation", lift: true },
      { from: "relation", to: "table", lift: false, hint: "runs the query first" },
    ]);
    expect(conversionsOf(undefined)).toEqual([]);
  });
});

describe("badges and texts", () => {
  it("names the type a step leaves", () => {
    expect(typeBadge("bytes")).toBe("bytes");
    expect(typeBadge("str")).toBe("str");
    expect(typeBadge("ext{table}")).toBe("table");
    expect(typeBadge("ext{relation}")).toBe("relation · lazy");
    expect(typeBadge("unknown")).toBeNull();
    expect(typeBadge("ext")).toBeNull();
  });
  it("prefers what the run reported", () => {
    expect(typeBadge("unknown", { tag: "ext", kind: "table" })).toBe("table");
    expect(typeBadge("ext{table}", { tag: "ext", kind: "relation" })).toBe("relation · lazy");
    expect(typeBadge("unknown", { tag: "bytes" })).toBe("bytes");
    expect(typeBadge("bytes", { tag: "other" })).toBe("bytes");
  });
  it("says whether the order of the sides matters", () => {
    expect(orderNote("commutative")).toBe("same rows either way round");
    for (const o of ["left-join", "anti-join", "minus", "other"] as const) {
      expect(orderNote(o)).toBe("order matters");
    }
  });
  it("names a slot for a screen reader", () => {
    expect(slotTitle("left")).toBe("left side");
    expect(slotTitle("step")).toBe("loop step");
    expect(slotRegionLabel("5", "relix:theta-join", "left", true, false)).toBe(
      "Step 5, Join, left side, takes the data above",
    );
    expect(slotRegionLabel("5", "relix:theta-join", "right", false, true)).toBe(
      "Step 5, Join, right side, empty, choose a table",
    );
    expect(slotRegionLabel("5", "relix:theta-join", "right", false, false)).toBe(
      "Step 5, Join, right side",
    );
  });
  it("lists the slots of a step in display order", () => {
    const step = getStep(orders(), "/steps/4") as OpStep;
    const views = slotViews(step, "/steps/4", "right");
    expect(views.map((v) => [v.slot, v.piped, v.lanePath, v.steps.length])).toEqual([
      ["left", true, "/steps/4/left/steps", 0],
      ["right", false, "/steps/4/right/steps", 2],
    ]);
    const fix = { kind: "op", op: "relix:fix", pipe: "base", step: { steps: [] } } as OpStep;
    expect(slotViews(fix, "/steps/1", "step").map((v) => [v.slot, v.piped])).toEqual([
      ["base", true],
      ["step", false],
    ]);
  });
});

describe("drag payloads", () => {
  const r = orders();
  const table: DragPayload = { type: "table", step: tableStep("v.csv", OPS), label: "v.csv" };
  it("a table is taken by any lane; the pipe chip by none", () => {
    expect(canDropOn(r, table, "/steps")).toBe(true);
    expect(canDropOn(r, table, "/steps/4/right/steps")).toBe(true);
    expect(canDropOn(r, { type: "pipe", path: "/steps/4" }, "/steps")).toBe(false);
  });
  it("a slot box takes an op, a table and a step, so that a refusal can be announced", () => {
    for (const p of [
      { type: "op", op: "x:x" },
      table,
      { type: "step", path: "/steps/0" },
    ] as const) {
      expect(canDropOnSlot(r, p, "/steps/4", "left")).toBe(true);
      expect(canDropOnSlot(r, p, "/steps/4", "right")).toBe(true);
    }
  });
  it("the pipe chip is taken by the other slot of its own step only", () => {
    const chip: DragPayload = { type: "pipe", path: "/steps/4" };
    expect(canDropOnSlot(r, chip, "/steps/4", "right")).toBe(true);
    expect(canDropOnSlot(r, chip, "/steps/4", "left")).toBe(false);
    expect(canDropOnSlot(r, { type: "pipe", path: "/steps/3" }, "/steps/4", "right")).toBe(false);
    expect(canDropOnSlot(r, chip, "/steps/0", "right")).toBe(false);
    expect(canDropOnSlot(r, chip, "/steps/9", "right")).toBe(false);
  });
});

// The gestures of the RL3 row, each as the pane runs it: by the same store actions that the buttons, the selects, the
// chips and the drops call. Each states its keyboard route and its pointer route.
describe("the gestures", () => {
  const OPS_FOR_STORE = OPS;
  function setup(recipe: Recipe) {
    const store = createAppStore({ layout: { ...DEFAULT_LAYOUT }, theme: "system" });
    const actions = createActions(store, false);
    actions.setCatalogue({
      format: 1,
      version: "t",
      ops: OPS_FOR_STORE,
    } as unknown as Parameters<typeof actions.setCatalogue>[0]);
    actions.setRecipe(recipe);
    return { store, actions };
  }

  it("add: a binary op from the drawer (click or drop) has both sides as lanes below the first step", () => {
    const { store, actions } = setup(rec([op("csv:parse")]));
    const path = actions.addOp("relix:theta-join");
    expect(path).toBe("/steps/1");
    const step = getStep(store.get().recipe, path) as OpStep;
    expect(step.pipe).toBe("left");
    expect(step.right).toEqual({ steps: [] });
    const first = setup(rec([]));
    first.actions.addOp("relix:theta-join");
    const top = getStep(first.store.get().recipe, "/steps/0") as OpStep;
    expect(top.pipe).toBeUndefined();
    expect(top.left).toEqual({ steps: [] });
    expect(top.right).toEqual({ steps: [] });
  });

  it("join in: a table at the end of the main line (tables strip click, or a drag to a gap) joins it in", () => {
    const { store, actions } = setup(rec([op("csv:parse")]));
    const res = actions.dropTable("/steps", 1, tableStep("v.csv", OPS));
    expect(res.ok).toBe(true);
    expect(res.announcement).toContain("Use Swap sides");
    expect(getStep(store.get().recipe, "/steps/1")).toMatchObject({
      pipe: "left",
      right: { steps: [{ op: "relix:input", params: { tab: "v.csv" } }] },
    });
  });

  it("a table on an empty pipeline becomes its source", () => {
    const { store, actions } = setup(rec([]));
    expect(actions.dropTable("/steps", 0, tableStep("v.csv", OPS)).ok).toBe(true);
    expect(getList(store.get().recipe, "/steps")).toHaveLength(1);
  });

  it("fill: the empty-slot select (keyboard) and a table dropped on the slot (pointer) call fillSlot", () => {
    const { store, actions } = setup(rec([op("csv:parse"), join({ pipe: "left" })]));
    const res = actions.fillSlot("/steps/1", "right", tableStep("v.csv", OPS));
    expect(res.ok).toBe(true);
    expect(getStep(store.get().recipe, "/steps/1")).toMatchObject({
      right: { steps: [{ params: { tab: "v.csv" } }] },
    });
    // dropped on the slot that takes the data above, with the other side filled: refused with the reason
    const refused = actions.dropTableOnSlot("/steps/1", "left", tableStep("w.csv", OPS));
    expect(refused.ok).toBe(false);
    expect(store.get().ui.announcement.text).toContain("takes the data above");
  });

  it("swap: the chip (Enter, Space or a drag to the other slot) and the Swap sides button", () => {
    const { store, actions } = setup(orders());
    const before = store.get().recipe;
    expect(actions.swapSides("/steps/4").ok).toBe(true);
    expect(getStep(store.get().recipe, "/steps/4")).toMatchObject({ pipe: "right" });
    expect(store.get().ui.announcement.text).toContain("Swapped");
    actions.undo();
    expect(store.get().recipe).toBe(before);
    expect(actions.dropPipe("/steps/4", "right").ok).toBe(true);
    expect(getStep(store.get().recipe, "/steps/4")).toMatchObject({ pipe: "right" });
    expect(actions.dropPipe("/steps/4", "right").ok).toBe(false);
  });

  it("main line: the button, with the reason when it is not available, and undo", () => {
    const { store, actions } = setup(orders());
    const before = store.get().recipe;
    expect(actions.makeMainLine("/steps/4").ok).toBe(true);
    expect(store.get().ui.announcement.text).toContain("customers.csv as the main line");
    expect(getStep(store.get().recipe, "/steps/0")).toMatchObject({
      params: { tab: "customers.csv" },
    });
    actions.undo();
    expect(store.get().recipe).toBe(before);
    const first = setup(rec([join({})]));
    const refused = first.actions.makeMainLine("/steps/0");
    expect(refused.ok).toBe(false);
    expect(first.store.get().ui.announcement.text).toContain("first in its lane");
  });

  it("move into a slot: the keyboard lift (Right) and a drop on a gap or slot", () => {
    const r = rec([
      op("relix:select"),
      join({ pipe: "left", right: { steps: [] } }),
      op("csv:parse"),
    ]);
    // the step below the join moves up into its right lane, as its last child
    const target = moveTarget(r, "/steps/2", "in");
    expect(target).toEqual({ listPath: "/steps/1/right/steps", gap: 0 });
    const moved = moveStep(r, "/steps/2", target?.listPath as string, target?.gap as number);
    expect(getStep(moved, "/steps/1/right/steps/0")).toMatchObject({ op: "csv:parse" });
    expect(pathAfterMove("/steps/2", "/steps/1/right/steps", 0)).toBe("/steps/1/right/steps/0");
    // and out again with Left
    expect(moveTarget(moved, "/steps/1/right/steps/0", "out")).toEqual({
      listPath: "/steps",
      gap: 2,
    });
    // a drop on the slot box goes to the end of its lane
    const { store, actions } = setup(r);
    expect(actions.moveStepChecked("/steps/2", "/steps/1/right/steps", 0).ok).toBe(true);
    expect(getStep(store.get().recipe, "/steps/1/right/steps/0")).toMatchObject({
      op: "csv:parse",
    });
  });

  it("a step is refused its own slot, and the piped slot, with the reason", () => {
    const { store, actions } = setup(orders());
    expect(actions.moveStepChecked("/steps/4", "/steps/4/right/steps", 0).ok).toBe(false);
    expect(store.get().ui.announcement.text).toBe("A step can't be moved into its own slot.");
    expect(actions.moveStepChecked("/steps/0", "/steps/4/left/steps", 0).ok).toBe(false);
    expect(store.get().ui.announcement.text).toContain("takes the data above");
  });

  it("an operation dropped on the piped slot is refused; on the other slot it goes to the end of the lane", () => {
    const { store, actions } = setup(orders());
    expect(actions.dropOpOnSlot("/steps/4", "left", op("relix:select")).ok).toBe(false);
    expect(store.get().ui.announcement.text).toContain("Drop the operation on the main line");
    expect(actions.dropOpOnSlot("/steps/4", "right", op("relix:select")).ok).toBe(true);
    expect(getList(store.get().recipe, "/steps/4/right/steps")).toHaveLength(3);
  });

  it("the operator select changes the op and clears nothing else about the sides", () => {
    const { store, actions } = setup(orders());
    actions.patchStep("/steps/4", { op: "relix:left-join", params: undefined, hash: undefined });
    expect(getStep(store.get().recipe, "/steps/4")).toMatchObject({
      op: "relix:left-join",
      pipe: "left",
      right: { steps: [{ op: "relix:input" }, { op: "relix:select" }] },
    });
  });
});
