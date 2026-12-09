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
// RL4: the Tree's plan and layout, tested without a DOM (RELIX-LANES.md section 11.2).
import type { Recipe, Step } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { createActions, createAppStore } from "../../state/actions.js";
import { DEFAULT_LAYOUT } from "../../state/layout.js";
import type { SlotOf } from "../../state/slot-normal.js";
import {
  COL_W,
  LINE_H,
  NODE_H,
  NODE_W,
  PAD,
  ROW_H,
  buildPlan,
  layoutPlan,
  layoutRecipe,
  placeholderId,
} from "./layout.js";
import type { TreeLayout, TreeNode } from "./layout.js";

const SLOTS: Record<string, "right" | "step"> = {
  "relix:theta-join": "right",
  "relix:left-join": "right",
  "relix:fix": "step",
};
const slotOf: SlotOf = (op) => SLOTS[op];

const op = (name: string, params?: Record<string, unknown>): Step =>
  params === undefined ? { kind: "op", op: name } : ({ kind: "op", op: name, params } as Step);
const rec = (steps: Step[]): Recipe => ({ forge: 1, steps }) as Recipe;
const join = (extra: Record<string, unknown>, name = "relix:theta-join"): Step =>
  ({ kind: "op", op: name, params: { on: "customer_id = id" }, ...extra }) as Step;

/** orders.b64 -> decode -> parse -> select -> join(right: customers.csv -> select) -> group -> sort */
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
    op("relix:sort"),
  ]);
}

const byId = (l: TreeLayout, id: string): TreeNode => {
  const n = l.nodes.find((x) => x.id === id);
  if (n === undefined) throw new Error(`no node ${id}`);
  return n;
};
const ids = (l: TreeLayout): string[] => l.nodes.map((n) => n.id);

describe("an empty pipeline", () => {
  it("has no root and no nodes", () => {
    const plan = buildPlan(rec([]), slotOf);
    expect(plan.root).toBeNull();
    const l = layoutPlan(plan);
    expect(l.nodes).toEqual([]);
    expect(l.edges).toEqual([]);
    expect(l.width).toBe(0);
  });
});

describe("a linear pipeline", () => {
  const recipe = rec([op("input:tab"), op("base64:decode"), op("csv:parse")]);
  const l = layoutRecipe(recipe, slotOf);

  it("is one line of nodes, the result first in tree order", () => {
    expect(ids(l)).toEqual(["/steps/2", "/steps/1", "/steps/0"]);
    expect(l.nodes.map((n) => n.level)).toEqual([1, 2, 3]);
    expect(new Set(l.nodes.map((n) => n.col)).size).toBe(1);
  });

  it("puts the source at the top and the result at the bottom, data flowing down", () => {
    expect(l.nodes.map((n) => n.row)).toEqual([2, 1, 0]);
    expect(byId(l, "/steps/0").y).toBe(PAD);
    expect(byId(l, "/steps/2").y).toBe(PAD + 2 * ROW_H);
    for (const e of l.edges) expect(e.main).toBe(true);
    expect(l.edges.map((e) => `${e.from}>${e.to}`)).toEqual([
      "/steps/1>/steps/2",
      "/steps/0>/steps/1",
    ]);
  });

  it("draws each connector straight down from the bottom of a node to the top of the next", () => {
    const e = l.edges[0];
    const from = byId(l, "/steps/1");
    const to = byId(l, "/steps/2");
    expect(e?.d).toBe(`M ${from.x + NODE_W / 2} ${from.y + NODE_H} V ${to.y}`);
  });

  it("sizes the canvas from the nodes", () => {
    expect(l.width).toBe(PAD * 2 + NODE_W);
    expect(l.height).toBe(PAD * 2 + 2 * ROW_H + NODE_H);
  });

  it("is a pure function: the same pipeline gives an equal layout", () => {
    expect(layoutRecipe(recipe, slotOf)).toEqual(l);
  });

  it("makes room for the columns line: the node is taller by that line and the gap between nodes is unchanged", () => {
    expect(LINE_H).toBeGreaterThan(0);
    expect(NODE_H).toBe(144 + LINE_H);
    // the connector between two nodes is as long as it was without the line
    const to = byId(l, "/steps/2");
    const from = byId(l, "/steps/1");
    expect(to.y - (from.y + NODE_H)).toBe(40);
    expect(ROW_H - NODE_H).toBe(40);
  });
});

describe("a pipeline with a join", () => {
  const recipe = orders();
  const plan = buildPlan(recipe, slotOf);
  const l = layoutPlan(plan);

  it("roots the plan at the last step", () => {
    expect(plan.root).toBe("/steps/6");
    expect(l.nodes[0]?.id).toBe("/steps/6");
  });

  it("gives the join two children, one per slot, in display order", () => {
    const j = byId(l, "/steps/4");
    expect(j.children).toEqual(["/steps/3", "/steps/4/right/steps/1"]);
    expect(j.node.pipe).toBe("left");
    expect(j.node.family).toBe("right");
    expect(plan.nodes.get("/steps/4")?.children.map((c) => c.slot)).toEqual(["left", "right"]);
  });

  it("walks the slot lane up from its last step to its source", () => {
    expect(byId(l, "/steps/4/right/steps/1").children).toEqual(["/steps/4/right/steps/0"]);
    expect(byId(l, "/steps/4/right/steps/0").children).toEqual([]);
  });

  it("lists nodes root first, each node's children in display order, depth first", () => {
    expect(ids(l)).toEqual([
      "/steps/6",
      "/steps/5",
      "/steps/4",
      "/steps/3",
      "/steps/2",
      "/steps/1",
      "/steps/0",
      "/steps/4/right/steps/1",
      "/steps/4/right/steps/0",
    ]);
  });

  it("numbers levels, positions and set sizes for the tree role", () => {
    const j = byId(l, "/steps/4");
    expect(j.level).toBe(3);
    expect(byId(l, "/steps/3")).toMatchObject({ level: 4, posInSet: 1, setSize: 2 });
    expect(byId(l, "/steps/4/right/steps/1")).toMatchObject({ level: 4, posInSet: 2, setSize: 2 });
    expect(l.nodes[0]).toMatchObject({ level: 1, posInSet: 1, setSize: 1, parent: null });
    expect(byId(l, "/steps/4").parent).toBe("/steps/5");
  });

  it("keeps the main line in one column and the slot lane beside it", () => {
    const main = [
      "/steps/6",
      "/steps/5",
      "/steps/4",
      "/steps/3",
      "/steps/2",
      "/steps/1",
      "/steps/0",
    ];
    expect(new Set(main.map((id) => byId(l, id).col)).size).toBe(1);
    expect(byId(l, "/steps/4/right/steps/1").col).toBe(byId(l, "/steps/0").col + 1);
    expect(byId(l, "/steps/4/right/steps/1").x - byId(l, "/steps/0").x).toBe(COL_W);
  });

  it("puts every source in the top row, and the slot lane's source level with the main line's", () => {
    expect(byId(l, "/steps/0").row).toBe(0);
    expect(byId(l, "/steps/4/right/steps/0").row).toBe(0);
    expect(byId(l, "/steps/4/right/steps/1").row).toBe(1);
    // the join sits above the longer side: its row is one more than the step above it
    expect(byId(l, "/steps/4").row).toBe(byId(l, "/steps/3").row + 1);
  });

  it("never puts two nodes in one cell", () => {
    const cells = l.nodes.map((n) => `${n.col},${n.row}`);
    expect(new Set(cells).size).toBe(cells.length);
  });

  it("draws the main line thick and the slot lane thin", () => {
    const edge = (from: string, to: string) => l.edges.find((e) => e.from === from && e.to === to);
    expect(edge("/steps/3", "/steps/4")?.main).toBe(true);
    expect(edge("/steps/4", "/steps/5")?.main).toBe(true);
    expect(edge("/steps/4/right/steps/1", "/steps/4")?.main).toBe(false);
    expect(edge("/steps/4/right/steps/0", "/steps/4/right/steps/1")?.main).toBe(false);
  });

  it("enters a binary node at the socket of its slot: left at a quarter, right at three quarters", () => {
    const j = byId(l, "/steps/4");
    const left = l.edges.find((e) => e.to === "/steps/4" && e.slot === "left");
    const right = l.edges.find((e) => e.to === "/steps/4" && e.slot === "right");
    expect(left?.d.endsWith(`H ${j.x + NODE_W / 2 - NODE_W / 4} V ${j.y}`)).toBe(true);
    expect(right?.d.endsWith(`H ${j.x + NODE_W / 2 + NODE_W / 4} V ${j.y}`)).toBe(true);
  });

  it("keeps the sources in a node-wide column step", () => {
    expect(l.width).toBe(PAD * 2 + COL_W + NODE_W);
  });
});

describe("swap and main line change the picture", () => {
  const swapped = (): Recipe => {
    const store = createAppStore({ layout: DEFAULT_LAYOUT, theme: "light" });
    const actions = createActions(store, false);
    actions.setRecipe(orders());
    expect(actions.swapSides("/steps/4").ok).toBe(true);
    return store.get().recipe;
  };

  it("after Swap the piped side is the right one and the node children trade places", () => {
    const l = layoutRecipe(swapped(), slotOf);
    const j = byId(l, "/steps/4");
    expect(j.node.pipe).toBe("right");
    expect(j.children).toEqual(["/steps/4/left/steps/1", "/steps/3"]);
    // the main line still runs down one column, now to the right of the lane
    const main = byId(l, "/steps/3");
    expect(byId(l, "/steps/4").col).toBe(main.col);
    expect(byId(l, "/steps/4/left/steps/1").col).toBeLessThan(main.col);
  });
});

describe("empty slots", () => {
  it("shows a placeholder node for each empty slot", () => {
    const l = layoutRecipe(
      rec([op("input:tab"), join({ pipe: "left", right: { steps: [] } })]),
      slotOf,
    );
    const id = placeholderId("/steps/1", "right");
    const ph = byId(l, id);
    expect(ph.node.kind).toBe("placeholder");
    expect(ph.node.slot).toBe("right");
    expect(ph.node.path).toBe("/steps/1");
    expect(ph.row).toBe(0);
    expect(byId(l, "/steps/1").children).toEqual(["/steps/0", id]);
  });

  it("shows two placeholders for a join that is first in its lane", () => {
    const l = layoutRecipe(rec([join({ left: { steps: [] }, right: { steps: [] } })]), slotOf);
    expect(ids(l)).toEqual(["/steps/0", "/steps/0|left", "/steps/0|right"]);
    // both sides are lanes, so neither edge is the main line
    expect(l.edges.every((e) => !e.main)).toBe(true);
  });

  it("handles a loop operator by its base and step slots", () => {
    const fix = { kind: "op", op: "relix:fix", pipe: "base", step: { steps: [] } } as Step;
    const l = layoutRecipe(rec([op("input:tab"), fix]), slotOf);
    expect(byId(l, "/steps/1").node.family).toBe("step");
    expect(byId(l, "/steps/1").children).toEqual(["/steps/0", "/steps/1|step"]);
  });
});

describe("nested joins", () => {
  // a join whose right lane is itself a join
  const inner = join({ pipe: "left", right: { steps: [op("relix:input", { tab: "c" })] } });
  const recipe = rec([
    op("relix:input", { tab: "a" }),
    join({ pipe: "left", right: { steps: [op("relix:input", { tab: "b" }), inner] } }),
  ]);
  const l = layoutRecipe(recipe, slotOf);

  it("gives every leaf its own column and every node its own cell", () => {
    const leaves = l.nodes.filter((n) => n.children.length === 0);
    expect(leaves.map((n) => n.col).sort()).toEqual([0, 1, 2]);
    const cells = l.nodes.map((n) => `${n.col},${n.row}`);
    expect(new Set(cells).size).toBe(cells.length);
  });

  it("places a parent one row above its tallest child", () => {
    for (const n of l.nodes) {
      const rows = n.children.map((c) => byId(l, c).row);
      expect(n.row).toBe(rows.length === 0 ? 0 : 1 + Math.max(...rows));
    }
  });

  it("counts levels through slot lanes", () => {
    expect(byId(l, "/steps/1/right/steps/1/right/steps/0").level).toBe(3);
  });
});

describe("containers are one node", () => {
  it("shows a fork as a node that says how many steps it holds", () => {
    const fork = {
      kind: "fork",
      steps: [op("base64:encode"), op("hex:encode")],
    } as unknown as Step;
    const plan = buildPlan(rec([op("input:tab"), fork]), slotOf);
    expect(plan.nodes.get("/steps/1")?.inside).toBe(2);
    expect(plan.nodes.get("/steps/1")?.children.map((c) => c.id)).toEqual(["/steps/0"]);
    expect(plan.nodes.has("/steps/1/steps/0")).toBe(false);
  });
});

describe("closing a node", () => {
  const plan = buildPlan(orders(), slotOf);

  it("hides the nodes below it, says how many, and frees their columns", () => {
    const open = layoutPlan(plan);
    const closed = layoutPlan(plan, new Set(["/steps/4"]));
    const j = byId(closed, "/steps/4");
    expect(j.expandable).toBe(true);
    expect(j.expanded).toBe(false);
    expect(j.hidden).toBe(6);
    expect(j.children).toEqual([]);
    expect(ids(closed)).toEqual(["/steps/6", "/steps/5", "/steps/4"]);
    expect(closed.nodes.length).toBeLessThan(open.nodes.length);
    expect(closed.width).toBe(PAD * 2 + NODE_W);
  });

  it("leaves an open node's flags alone and a source with nothing to close", () => {
    const open = layoutPlan(plan);
    expect(byId(open, "/steps/4")).toMatchObject({ expandable: true, expanded: true, hidden: 0 });
    expect(byId(open, "/steps/0")).toMatchObject({ expandable: false, expanded: true });
  });
});
