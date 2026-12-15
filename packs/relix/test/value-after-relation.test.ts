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
 * A relation read by the generic ops (the value ops): the compiler inserts `relix:run` before a catalogue op whose data
 * input is `any`, so a query result is a list of records there (RECIPES.md section 5.3). The pipelines go through the
 * real pack loader, the real engine and the baker core; the canonical text comes from `compileRecipe` over the catalogue
 * of the core and the pack.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { compileRecipe, planConversions } from "@forge/recipe";
import type { CatalogueView } from "@forge/recipe";
import { createBakerCore } from "@forge/worker";
import type { Baker, BakeResult } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { resetEngineForTests } from "../src/engine.js";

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
const utf8 = (t: string): Uint8Array => new TextEncoder().encode(t);

const CSV = "id,name,score\n1,Ada,1.5\n2,Grace,2.5\n3,Alan,3.5\n4,Edsger,\n";

let baker: Baker;
let catalogue: CatalogueView;

beforeAll(async () => {
  const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } });
  baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: ["relix"] });
  const bundle = await loader.loadBundle("all", ["relix"]);
  catalogue = buildCatalogue(assembleRuntime(bundle), {
    conversions: manifest.conversions ?? [],
    warn: () => undefined,
  }) as unknown as CatalogueView;
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

function outputOf(r: BakeResult): unknown {
  expect(r.ok ? null : r.error).toBeNull();
  return (r as { output: unknown }).output;
}

const query = [op("csv:parse"), op("relix:select", { cond: "id > 1" })];

describe("a relation read by value:*", () => {
  test("the canonical text has relix:run as an implicit line before value:get", () => {
    const recipe = recipeOf(...query, op("value:get", { path: "[0].name" }));
    const out = compileRecipe(recipe, catalogue, { pins: "ignore" });
    if (!out.ok) throw new Error(JSON.stringify(out.issues));
    expect(out.text).toBe(
      [
        "\\ forge-recipe 1",
        ": main ( bytes -- any )",
        '  "," "\\\\r\\\\n" "\\"" true csv:parse',
        '  "" relix:from  \\ @implicit',
        '  "id > 1" relix:select',
        "  0 relix:run  \\ @implicit",
        '  "[0].name" "error" "" value:get',
        ";",
        "",
      ].join("\n"),
    );
    expect(
      planConversions(recipe as never, catalogue).map((c) => `${c.at} ${c.path} ${c.op}`),
    ).toEqual(["before /steps/1 relix:from", "before /steps/2 relix:run"]);
  });

  test("value:get reads a cell of the result, as a table gives it", async () => {
    const r = await baker.bake(
      recipeOf(...query, op("value:get", { path: "[0].name" })),
      utf8(CSV),
      {},
    );
    expect(outputOf(r)).toMatchObject({ kind: "str", text: "Grace" });
    const last = await baker.bake(
      recipeOf(...query, op("value:get", { path: "[-1].name" })),
      utf8(CSV),
      {},
    );
    expect(outputOf(last)).toMatchObject({ kind: "str", text: "Edsger" });
  });

  test("value:length counts the rows and value:to-json writes them, a null cell as null", async () => {
    const n = await baker.bake(recipeOf(...query, op("value:length")), utf8(CSV), {});
    expect(outputOf(n)).toMatchObject({ kind: "int", text: "3" });
    const j = await baker.bake(
      recipeOf(...query, op("value:to-json", { indent: 0 })),
      utf8(CSV),
      {},
    );
    expect(outputOf(j)).toMatchObject({
      text:
        '[{"id":2,"name":"Grace","score":2.5},{"id":3,"name":"Alan","score":3.5},' +
        '{"id":4,"name":"Edsger","score":null}]',
    });
  });

  test("a row of the result gives its column names to value:keys", async () => {
    const r = await baker.bake(
      recipeOf(...query, op("value:get", { path: "[0]" }), op("value:keys")),
      utf8(CSV),
      {},
    );
    expect(JSON.stringify(outputOf(r))).toContain('"text":"score"');
  });
});
