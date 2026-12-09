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
// RL5: the drawer's Tables group (input tabs and saved relations with the right type), the Relix group, the
// fit filter at an insertion point inside a slot lane, and the key sequence that joins table rows to operation rows.
import type { CatalogueOp } from "@forge/ops";
import type { Recipe, Step } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import { conversionsOf } from "../recipe/slots.js";
import { fitLevel, needOf } from "./fit.js";
import { buildListModel, relixOps } from "./group.js";
import { rankSuggestions, suggestNext } from "./suggest.js";
import {
  filterTables,
  hoverTarget,
  insertionAt,
  insertionAtLane,
  isSavedRelation,
  rowSpace,
  tableEntries,
  tableSummary,
  toGlobalOp,
  whichRow,
} from "./tables.js";

const ext = (kind: string) => ({ input: "ext", inputKind: kind, output: "ext", outputKind: kind });
const catOp = (qname: string, extra: Record<string, unknown>): CatalogueOp =>
  ({
    qname,
    name: qname.slice(qname.indexOf(":") + 1),
    vocab: qname.slice(0, qname.indexOf(":")),
    category: "Fixture",
    aliases: [],
    input: "any",
    output: "any",
    ...extra,
  }) as unknown as CatalogueOp;

const OPS: readonly CatalogueOp[] = [
  catOp("input:tab", { input: "any", output: "bytes" }),
  catOp("relix:input", {
    input: "any",
    output: "ext",
    outputKind: "relation",
    category: "Relix: sources",
  }),
  catOp("base64:decode", { input: "bytes", output: "bytes", category: "Base64" }),
  catOp("csv:parse", { input: "bytes", output: "ext", outputKind: "table", category: "CSV" }),
  catOp("table:to-csv", { input: "ext", inputKind: "table", output: "bytes", category: "CSV" }),
  catOp("relix:select", { ...ext("relation"), category: "Relix: rows" }),
  catOp("relix:theta-join", { ...ext("relation"), slot: "right", category: "Relix: joins" }),
  catOp("user:customers", { input: "any", output: "ext", outputKind: "relation" }),
  catOp("user:shout", { input: "str", output: "str" }),
];
const CONVERSIONS = conversionsOf([
  { from: "table", to: "relation" },
  { from: "relation", to: "table" },
]);
const op = (name: string, params?: Record<string, unknown>): Step =>
  params === undefined ? { kind: "op", op: name } : ({ kind: "op", op: name, params } as Step);
const rec = (steps: Step[]): Recipe => ({ forge: 1, steps }) as Recipe;
const names = (list: readonly CatalogueOp[]): string[] => list.map((o) => o.qname);

describe("the tables the drawer offers", () => {
  const tabs = [{ name: "orders.csv" }, { name: "blob.b64" }, { name: "orders.csv" }];

  it("lists each input tab once, with the type its source leaves, and then the saved relations", () => {
    const list = tableEntries(tabs, OPS, rec([]));
    expect(list.map((t) => [t.id, t.kind, t.badge])).toEqual([
      ["tab:orders.csv", "tab", "relation · lazy"],
      ["tab:blob.b64", "tab", "bytes"],
      ["saved:user:customers", "saved", "relation"],
    ]);
    expect(list[0]?.step).toEqual({ kind: "op", op: "relix:input", params: { tab: "orders.csv" } });
    expect(list[1]?.step).toEqual({ kind: "op", op: "input:tab", params: { tab: "blob.b64" } });
    expect(list[2]?.step).toEqual({ kind: "op", op: "user:customers", params: {} });
  });

  it("offers none when the catalogue has no slot operator, so a linear drawer is as it was", () => {
    const linear = OPS.filter((o) => o.slot === undefined);
    expect(tableEntries(tabs, linear, rec([]))).toEqual([]);
    expect(tableEntries(tabs, null, rec([]))).toEqual([]);
  });

  it("says which tabs the pipeline reads by name", () => {
    const read = rec([op("relix:input", { tab: "orders.csv" })]);
    const list = tableEntries(tabs, OPS, read);
    expect(list.map((t) => t.used)).toEqual([true, false, false]);
    expect(tableSummary(list[0]!)).toBe("input tab, relation · lazy, read by this pipeline");
    expect(tableSummary(list[1]!)).toBe("input tab, bytes");
    expect(tableSummary(list[2]!)).toBe("saved relation, relation");
  });

  it("finds a saved relation by its effect: a user word that starts a lane with a relation", () => {
    expect(isSavedRelation(OPS.find((o) => o.qname === "user:customers")!)).toBe(true);
    expect(isSavedRelation(OPS.find((o) => o.qname === "user:shout")!)).toBe(false);
    // the same shape in another vocabulary is a source op, not a word the user saved
    expect(isSavedRelation(OPS.find((o) => o.qname === "relix:input")!)).toBe(false);
  });

  it("filters by name, ignoring case", () => {
    const list = tableEntries(tabs, OPS, rec([]));
    expect(filterTables(list, "").length).toBe(3);
    expect(filterTables(list, " ORDERS").map((t) => t.name)).toEqual(["orders.csv"]);
    expect(filterTables(list, "zzz")).toEqual([]);
  });
});

describe("the Relix group", () => {
  it("lists the relix operators by category and takes them out of the category groups", () => {
    const model = buildListModel(OPS, [], "");
    const ids = model.sections.map((s) => s.id);
    expect(ids).toEqual([
      "favourites",
      "user",
      "vocab:relix",
      "category:Base64",
      "category:CSV",
      "category:Fixture",
    ]);
    const group = model.sections.find((s) => s.kind === "vocab")!;
    expect(group.title).toBe("Relix");
    expect(group.collapsed).toBe(true);
    expect(names(group.ops)).toEqual(["relix:theta-join", "relix:select", "relix:input"]);
    // each operator is on screen once, not in its group and in a category
    const all = model.sections.flatMap((s) => names(s.ops)).filter((n) => n.startsWith("relix:"));
    expect(all.length).toBe(3);
    expect(model.total).toBe(OPS.length);
  });

  it("is absent without relix operators, and in a search, which lists every match as before", () => {
    const plain = OPS.filter((o) => o.vocab !== "relix");
    expect(relixOps(plain)).toEqual([]);
    expect(buildListModel(plain, [], "").sections.some((s) => s.kind === "vocab")).toBe(false);
    const found = buildListModel(OPS, [], "select");
    expect(found.sections.some((s) => s.kind === "vocab")).toBe(false);
    expect(names(found.visible)).toContain("relix:select");
  });

  it("follows the fit filter: a group with nothing that fits is not listed", () => {
    const model = buildListModel(OPS, [], "", new Map(), (o) => o.vocab !== "relix");
    expect(model.sections.some((s) => s.kind === "vocab")).toBe(false);
    expect(model.hidden).toBe(3);
  });

  it("opens when the user opens it, and its rows join the visible rows", () => {
    const model = buildListModel(OPS, [], "", new Map([["vocab:relix", true]]));
    const group = model.sections.find((s) => s.kind === "vocab")!;
    expect(group.collapsed).toBe(false);
    expect(model.visible.slice(group.start, group.start + 3).map((o) => o.qname)).toEqual(
      names(group.ops),
    );
  });
});

describe("Suggested next follows what the last step produces", () => {
  const relationFacts = { type: "ext{relation}", utf8: "unknown" } as const;
  const tableFacts = { type: "ext{table}", utf8: "unknown" } as const;
  const bytesFacts = { type: "bytes", utf8: "valid" } as const;

  it("an operator that returns a relation suggests the relation-using operators, and the run into a table amber", () => {
    const list = rankSuggestions(OPS, relationFacts, null, CONVERSIONS);
    // select and the join take it as it is; table:to-csv needs a run first (amber), so it comes last
    expect(names(list).indexOf("relix:select")).toBeLessThan(names(list).indexOf("table:to-csv"));
    expect(names(list).indexOf("relix:theta-join")).toBeLessThan(
      names(list).indexOf("table:to-csv"),
    );
    expect(names(list)).toContain("table:to-csv");
    expect(names(list).indexOf("table:to-csv")).toBeGreaterThan(
      names(list).indexOf("relix:select"),
    );
    expect(
      fitLevel(
        needOf(OPS.find((o) => o.qname === "table:to-csv")!),
        "ext{relation}",
        "unknown",
        CONVERSIONS,
      ),
    ).toBe("converts");
  });

  it("a table suggests its own words first, then the relational operators through the lift", () => {
    const list = names(rankSuggestions(OPS, tableFacts, null, CONVERSIONS));
    expect(list).toContain("table:to-csv");
    expect(list).toEqual(expect.arrayContaining(["relix:select", "relix:theta-join"]));
    expect(list.indexOf("relix:select")).toBeGreaterThan(list.indexOf("table:to-csv"));
    // without the conversions of the catalogue the relational operators are not offered, as before
    expect(names(rankSuggestions(OPS, tableFacts, null))).not.toContain("relix:select");
  });

  it("raw text suggests text operators and no relation operator, with the same mechanism", () => {
    const list = names(suggestNext(OPS, bytesFacts, null, CONVERSIONS));
    expect(list).toContain("base64:decode");
    expect(list).toContain("csv:parse");
    expect(list).not.toContain("relix:select");
    expect(list).not.toContain("table:to-csv");
  });
});

describe("the fit filter at an insertion point in a slot lane", () => {
  /** csv text -> parse -> join(pipe left, right: an empty lane) -> select */
  const joined = rec([
    op("input:tab", { tab: "a.csv" }),
    op("csv:parse"),
    {
      kind: "op",
      op: "relix:theta-join",
      pipe: "left",
      params: {},
      right: { steps: [] },
    } as unknown as Step,
    {
      kind: "op",
      op: "relix:theta-join",
      pipe: "left",
      params: {},
      right: { steps: [op("base64:decode"), op("csv:parse")] },
    } as unknown as Step,
  ]);

  it("the main line ends where the last step leaves the data", () => {
    expect(insertionAtLane(joined, "/steps", OPS)).toEqual({
      type: "ext{relation}",
      label: "the main line",
    });
  });

  it("an empty slot lane takes what enters its step, a lane with steps what its last step leaves", () => {
    const empty = insertionAtLane(joined, "/steps/2/right/steps", OPS);
    expect(empty).toEqual({ type: "ext{table}", label: "the right side of Join" });
    const full = insertionAtLane(joined, "/steps/3/right/steps", OPS);
    expect(full?.type).toBe("ext{table}");
    expect(insertionAtLane(joined, "/steps/9/right/steps", OPS)).toBeNull();
    expect(insertionAtLane(joined, "/steps/0/steps", OPS)).toBeNull();
  });

  it("a slot lane offers what fits a table or relation input, and not what needs bytes", () => {
    const here = insertionAtLane(joined, "/steps/2/right/steps", OPS)!;
    const level = (q: string): string =>
      fitLevel(needOf(OPS.find((o) => o.qname === q)!), here.type, "unknown", CONVERSIONS);
    expect(level("relix:select")).toBe("fits");
    expect(level("table:to-csv")).toBe("fits");
    expect(level("csv:parse")).toBe("no");
    expect(level("base64:decode")).toBe("no");
    expect(level("relix:input")).toBe("fits"); // a source ignores what enters
  });

  it("reads a slot box: its lane, or the data entering an empty or piped slot", () => {
    expect(insertionAt(joined, { step: "/steps/3", slot: "right" }, OPS)?.type).toBe("ext{table}");
    expect(insertionAt(joined, { step: "/steps/2", slot: "left" }, OPS)).toEqual({
      type: "ext{table}",
      label: "the left side of Join",
    });
    expect(insertionAt(joined, { step: "/steps/0", slot: "right" }, OPS)).toBeNull();
    expect(insertionAt(joined, { list: "/steps" }, OPS)?.label).toBe("the main line");
  });

  it("reads the lane or slot box from the data attributes of a drop target", () => {
    expect(hoverTarget({ dataset: { list: "/steps/2/right/steps" } })).toEqual({
      list: "/steps/2/right/steps",
    });
    expect(hoverTarget({ dataset: { step: "/steps/2", slot: "right" } })).toEqual({
      step: "/steps/2",
      slot: "right",
    });
    expect(hoverTarget({ dataset: { step: "/steps/2" } })).toBeNull();
    expect(hoverTarget({ dataset: { step: "/steps/2", slot: "middle" } })).toBeNull();
    expect(hoverTarget({ dataset: {} })).toBeNull();
  });
});

describe("one key sequence over tables and operations", () => {
  const model = buildListModel(OPS, [], "", new Map(), undefined, [OPS[2]!, OPS[3]!]);

  it("puts the table rows after Suggested next and before every other group", () => {
    const space = rowSpace(model, 3);
    expect(space).toEqual({ at: 2, count: 3 });
    expect([0, 1, 2, 3, 4, 5, 6].map((g) => whichRow(space, g))).toEqual([
      { kind: "op", index: 0 },
      { kind: "op", index: 1 },
      { kind: "table", index: 0 },
      { kind: "table", index: 1 },
      { kind: "table", index: 2 },
      { kind: "op", index: 2 },
      { kind: "op", index: 3 },
    ]);
  });

  it("maps an operation row to its place and back", () => {
    const space = rowSpace(model, 3);
    for (let i = 0; i < model.visible.length; i++) {
      expect(whichRow(space, toGlobalOp(space, i))).toEqual({ kind: "op", index: i });
    }
  });

  it("starts at the top without Suggested next, or with it folded", () => {
    expect(rowSpace(buildListModel(OPS, [], ""), 2).at).toBe(0);
    expect(rowSpace(null, 2)).toEqual({ at: 0, count: 2 });
    const folded = buildListModel(OPS, [], "", new Map([["suggested", false]]), undefined, [
      OPS[2]!,
    ]);
    expect(rowSpace(folded, 2).at).toBe(0);
  });
});
