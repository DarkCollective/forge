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

/*
 * Work package RX1: `tab` leaves bound to input tabs (RELIX.md sections 3.1, 3.4 and 7.4), through the real engine and the
 * real baker. A free name in a Relix expression is read from the input tab of that name as `relix:input` reads it; a name
 * that no tab has is `E_PARAM_INVALID` (`param: "tab"`) at the step that wrote the expression.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker, BakeResult } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import { relationKind } from "../src/kinds/relation/kind.js";
import { tabsParam } from "../src/kinds/relation/free-names.js";
import type { RelationNode } from "../src/kinds/relation/node.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));

const entry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["relix"],
  kinds: ["relation", "relix-expr"],
  effects: [],
  conversions: manifest.conversions ?? [],
  load: () => import("../src/worker.js"),
};

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...(Object.keys(params).length === 0 ? {} : { params }),
});
const recipeOf = (...steps: unknown[]) => ({ forge: 1, steps });
const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const toJson = op("table:to-json", { indent: 0 });

const ORDERS = text("id,n\n1,10\n2,20\n3,30\n");
const CUSTOMERS = text("id,name\n1,Ann\n3,Cy\n");

let baker: Baker;

beforeAll(async () => {
  const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } });
  baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: ["relix"] });
  await loadEngine();
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

function rowsOf(r: BakeResult): Record<string, unknown>[] {
  expect(r.ok ? null : r.error).toBeNull();
  const out = (r as { output: { text: string | null } }).output;
  return JSON.parse(out.text as string) as Record<string, unknown>[];
}

function errorOf(r: BakeResult) {
  expect(r.ok).toBe(false);
  return (r as Extract<BakeResult, { ok: false }>).error;
}

/** A bake of `relix:parse` over `expression` (the text input), with the given named tabs. */
function parseBake(
  expression: string,
  inputs: { name: string; bytes: Uint8Array }[],
  ...steps: unknown[]
) {
  return baker.bake(
    recipeOf(op("relix:parse"), ...(steps.length === 0 ? [op("relix:run"), toJson] : steps)),
    text(expression),
    inputs.length === 0 ? {} : { inputs },
  );
}

describe("tab leaves (RELIX.md section 3.1)", () => {
  test("fromText keeps the free names of the expression as its tabs", () => {
    const node = relationKind.fromText?.("SELECT n > 1 (Orders)") as RelationNode;
    expect(tabsParam(node)).toEqual(["Orders"]);
    const two = relationKind.fromText?.("Orders SEMI Orders.id = Cust.id Cust") as RelationNode;
    expect(tabsParam(two)).toEqual(["Orders", "Cust"]);
    expect(tabsParam(relationKind.fromText?.("UNIT") as RelationNode)).toEqual([]);
  });

  test("relix:parse of an expression that names an input tab runs against that tab", async () => {
    const r = await parseBake("SELECT n > 10 (Orders)", [{ name: "Orders", bytes: ORDERS }]);
    expect(rowsOf(r)).toEqual([
      { id: 2, n: 20 },
      { id: 3, n: 30 },
    ]);
  }, 120_000);

  test("two names are two tabs, and a tab that the recipe does not name is not read", async () => {
    const r = await parseBake("Orders SEMI Orders.id = Customers.id Customers", [
      { name: "Customers", bytes: CUSTOMERS },
      { name: "Other", bytes: text('not,a table\n"') },
      { name: "Orders", bytes: ORDERS },
    ]);
    expect(rowsOf(r)).toEqual([
      { id: 1, n: 10 },
      { id: 3, n: 30 },
    ]);
  }, 120_000);

  test("the schema of such a relation is known", async () => {
    const r = await parseBake(
      "Orders",
      [{ name: "Orders", bytes: ORDERS }],
      op("relix:schema"),
      toJson,
    );
    expect(rowsOf(r).map((c) => c["name"])).toEqual(["id", "n"]);
  }, 120_000);

  test("a name with no input tab is E_PARAM_INVALID at the step that wrote the expression", async () => {
    const r = await parseBake("SELECT n > 10 (Missing)", [{ name: "Orders", bytes: ORDERS }]);
    const e = errorOf(r);
    expect(e.code).toBe("E_PARAM_INVALID");
    expect(e.detail).toMatchObject({
      param: "tab",
      reason: "no-such-input",
      tab: "Missing",
      tabs: ["Orders"],
    });
    expect(e.path).toBe("/steps/0");
  }, 120_000);

  test("a bake with no named inputs reports the same error for the unbound name", async () => {
    const r = await parseBake("Orders", []);
    const e = errorOf(r);
    expect(e.code).toBe("E_PARAM_INVALID");
    expect(e.detail).toMatchObject({ param: "tab", reason: "no-such-input", tab: "Orders" });
  }, 120_000);
});
