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
// RL4: the words of the Tree view, and the shared undo of its actions (no DOM).
import type { Recipe, Step } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { createActions, createAppStore } from "../../state/actions.js";
import { DEFAULT_LAYOUT } from "../../state/layout.js";
import type { SlotOf } from "../../state/slot-normal.js";
import { layoutRecipe, placeholderId } from "./layout.js";
import {
  detailText,
  nodeName,
  openText,
  placeholderText,
  rowsText,
  schemaText,
  socketLabel,
} from "./text.js";

const slotOf: SlotOf = (op) => (op === "relix:theta-join" ? "right" : undefined);
const op = (name: string, params?: Record<string, unknown>): Step =>
  params === undefined ? { kind: "op", op: name } : ({ kind: "op", op: name, params } as Step);
const rec = (steps: Step[]): Recipe => ({ forge: 1, steps }) as Recipe;
const join = (extra: Record<string, unknown>): Step =>
  ({ kind: "op", op: "relix:theta-join", params: { on: "a = b" }, ...extra }) as Step;
const facts = (title: string, more: Record<string, unknown> = {}) => ({
  title,
  badge: null,
  ...more,
});

describe("the detail line", () => {
  it("says the schema as a column count, with a plus when it was cut", () => {
    expect(schemaText(facts("x", { columns: 4 }))).toBe("4 columns");
    expect(schemaText(facts("x", { columns: 1 }))).toBe("1 column");
    expect(schemaText(facts("x", { columns: 0 }))).toBe("0 columns");
    expect(schemaText(facts("x", { columns: 64, columnsCut: true }))).toBe("64+ columns");
    expect(schemaText(facts("x"))).toBeNull();
  });

  it("has a row count only once it was asked for (R8), and says it in the node's name", () => {
    expect(rowsText(facts("x"))).toBeNull();
    expect(rowsText(facts("x", { rows: null }))).toBeNull();
    expect(rowsText(facts("x", { rows: 1 }))).toBe("1 row");
    expect(rowsText(facts("x", { rows: 1204 }))).toBe("1,204 rows");
  });

  it("joins what is known with a middle dot", () => {
    expect(detailText(facts("x"))).toBe("");
    expect(detailText(facts("x", { badge: "table", columns: 4 }))).toBe("table · 4 columns");
    expect(detailText(facts("x", { badge: "relation · lazy", columns: 2, rows: 10 }))).toBe(
      "relation · lazy · 2 columns",
    );
  });
});

describe("the name of a node", () => {
  const l = layoutRecipe(
    rec([op("input:tab"), op("csv:parse"), join({ pipe: "left", right: { steps: [] } })]),
    slotOf,
  );
  const node = (id: string) => l.nodes.find((n) => n.id === id) as (typeof l.nodes)[number];

  it("names a binary node by its step, its inputs and the side that takes the data above", () => {
    expect(nodeName(node("/steps/2"), facts("Join"))).toBe(
      "Step 3, Join, 2 inputs, takes the data above on the left",
    );
  });

  it("names a unary node and a source", () => {
    expect(nodeName(node("/steps/1"), facts("Parse CSV"))).toBe("Step 2, Parse CSV, 1 input");
    expect(nodeName(node("/steps/0"), facts("Input"))).toBe("Step 1, Input");
  });

  it("adds the type, the schema and the disabled state", () => {
    expect(
      nodeName(
        node("/steps/1"),
        facts("Parse CSV", { badge: "table", columns: 3, disabled: true }),
      ),
    ).toBe("Step 2, Parse CSV, 1 input, table · 3 columns, disabled");
  });

  it("names a placeholder by the empty side and its step", () => {
    expect(nodeName(node(placeholderId("/steps/2", "right")), facts("Join"))).toBe(
      "right side of step 3, Join, is empty. Choose a table in Lanes.",
    );
    expect(placeholderText("right")).toBe("Right side is empty. Choose a table in Lanes.");
  });

  it("says when a node is closed and how many steps it hides", () => {
    const closed = layoutRecipe(
      rec([op("input:tab"), op("csv:parse")]),
      slotOf,
      new Set(["/steps/1"]),
    );
    expect(nodeName(closed.nodes[0] as (typeof closed.nodes)[number], facts("Parse CSV"))).toBe(
      "Step 2, Parse CSV, 1 input, closed, 1 step hidden",
    );
  });

  it("says how many steps a container holds", () => {
    const fork = { kind: "fork", steps: [op("a"), op("b")] } as unknown as Step;
    const t = layoutRecipe(rec([fork]), slotOf).nodes[0] as (typeof l.nodes)[number];
    expect(nodeName(t, facts("Fork"))).toBe("Step 1, Fork, 2 steps inside, shown in Lanes");
  });

  it("labels a socket with its side, what it holds and what pressing does", () => {
    expect(socketLabel("left", true, "holds x")).toBe(
      "left side, takes the data above. Swap sides.",
    );
    expect(socketLabel("right", false, "holds customers.csv")).toBe(
      "right side, holds customers.csv. Swap sides.",
    );
  });

  it("says what Enter did", () => {
    expect(openText("/steps/1", "Parse CSV")).toBe("Showing step 2, Parse CSV, in Lanes.");
    expect(openText("/steps/4/right/steps/0", "Input")).toBe("Showing step 5.1, Input, in Lanes.");
  });
});

describe("the Tree's actions are the Lanes' actions, so undo is shared", () => {
  function setup() {
    const store = createAppStore({ layout: DEFAULT_LAYOUT, theme: "light" });
    const actions = createActions(store, false);
    actions.setRecipe(
      rec([
        op("relix:input", { tab: "a" }),
        join({ pipe: "left", right: { steps: [op("relix:input", { tab: "b" })] } }),
      ]),
    );
    return { store, actions };
  }

  it("Swap sides from a node is one history entry, and undo draws the old plan", () => {
    const { store, actions } = setup();
    const before = layoutRecipe(store.get().recipe, slotOf);
    const past = store.get().history.past.length;
    expect(actions.swapSides("/steps/1").ok).toBe(true);
    expect(store.get().history.past.length).toBe(past + 1);
    const after = layoutRecipe(store.get().recipe, slotOf);
    expect(after.nodes.find((n) => n.id === "/steps/1")?.children).toEqual([
      "/steps/1/left/steps/0",
      "/steps/0",
    ]);
    actions.undo();
    expect(layoutRecipe(store.get().recipe, slotOf)).toEqual(before);
  });

  it("Main line from a node is one history entry too", () => {
    const { store, actions } = setup();
    const past = store.get().history.past.length;
    const r = actions.makeMainLine("/steps/1");
    expect(r.ok).toBe(true);
    expect(store.get().history.past.length).toBe(past + 1);
    actions.undo();
    expect(store.get().history.past.length).toBe(past);
  });
});

describe("the view setting", () => {
  it("defaults to Lanes and is switched by setRecipeView", () => {
    const store = createAppStore({ layout: DEFAULT_LAYOUT, theme: "light" });
    const actions = createActions(store, false);
    expect(store.get().ui.recipeView).toBe("lanes");
    actions.setRecipeView("tree");
    expect(store.get().ui.recipeView).toBe("tree");
    const ui = store.get().ui;
    actions.setRecipeView("tree");
    expect(store.get().ui).toBe(ui);
  });

  it("keeps the selected step across the switch", () => {
    const store = createAppStore({ layout: DEFAULT_LAYOUT, theme: "light" });
    const actions = createActions(store, false);
    actions.selectStep("/steps/2");
    actions.setRecipeView("tree");
    actions.setRecipeView("lanes");
    expect(store.get().ui.selectedPath).toBe("/steps/2");
  });
});

describe("the count in the name of a node", () => {
  it("is said after the type and the schema, once it is known", () => {
    const t = layoutRecipe(rec([op("relix:input", { tab: "a" })]), slotOf).nodes[0] as never;
    expect(
      nodeName(t, facts("Input", { badge: "relation \u00b7 lazy", columns: 3, rows: 1204 })),
    ).toBe("Step 1, Input, relation \u00b7 lazy \u00b7 3 columns, 1,204 rows");
  });
});
