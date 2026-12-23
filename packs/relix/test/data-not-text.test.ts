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
/**
 * Data is never read as the text of an ext value (RECIPES.md section 1.1, R38). A kind's text may be a program, such
 * as a Relix expression, so raw bytes into an `ext` data input stay `E_TYPE`. Only a register reference that supplies
 * a parameter is made text. The first case runs before the Relix engine is loaded, when the `relation` kind's
 * `fromText` would accept any text.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { engineIfLoaded, resetEngineForTests } from "../src/engine.js";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));

function entry(pack: string, load: WorkerPackEntry["load"]): WorkerPackEntry {
  const path = fileURLToPath(new URL(`../../${pack}/manifest.json`, import.meta.url));
  const m = JSON.parse(readFileSync(path, "utf8")) as PackManifest;
  return {
    requires: m.requires.packs ?? [],
    vocabularies: m.vocabularies.map((v) => v.name),
    kinds: (m.kinds ?? []).map((k) => k.name),
    effects: [],
    conversions: m.conversions ?? [],
    load,
  };
}

const loader = createPackLoader({
  core: createNodeProvider(coreRoot),
  packs: {
    relix: entry("relix", () => import("../src/worker.js")),
    math: entry("math", () => import("@forge/pack-math/worker")),
    qty: entry("qty", () => import("@forge/pack-qty/worker")),
    symbolic: entry("symbolic", () => import("@forge/pack-symbolic/worker")),
  },
});

describe("raw bytes into an ext data input", () => {
  let baker: ReturnType<typeof createBakerCore>;
  beforeAll(async () => {
    resetEngineForTests();
    baker = createBakerCore({ packLoader: loader });
    await baker.init({ packs: ["relix", "math", "qty", "symbolic"] });
  }, 120_000);
  afterAll(async () => {
    await baker?.dispose();
    resetEngineForTests();
  });

  async function errorOf(op: string, params: Record<string, string>, input: string) {
    const recipe = { forge: 1 as const, steps: [{ kind: "op" as const, op, params }] };
    const result = await baker.bake(recipe, new TextEncoder().encode(input), {
      trust: "trusted",
      pins: "ignore",
    });
    if (result.ok) return "ok";
    return `${result.error.code}: ${result.error.message}`;
  }
  const relation = "E_TYPE: expected ext{relation}, got bytes";

  test("before the engine is loaded", async () => {
    expect(engineIfLoaded()).toBeNull();
    expect(await errorOf("relix:select", { cond: "a > 1" }, "a,b\n1,2\n")).toBe(relation);
    expect(engineIfLoaded()).toBeNull();
  });

  test.each([
    ["relix:run", {}, "id\n1\n2\n"],
    ["relix:run", {}, "a,b\n1,2\n"],
    // A word alone is a Relix expression that names an input tab.
    ["relix:run", {}, "a"],
    ["relix:select", { cond: "a > 1" }, "id,name\n1,Ada\n"],
  ])("%s %j over %j", async (op, params, input) => {
    expect(await errorOf(op, params as Record<string, string>, input)).toBe(relation);
  });

  test("table:to-json over CSV", async () => {
    expect(await errorOf("table:to-json", {}, "a,b\n1,2\n")).toBe(
      "E_TYPE: expected ext{table}, got bytes",
    );
  });

  test("algebra:to-text over an expression", async () => {
    expect(await errorOf("algebra:to-text", {}, "x+1")).toBe(
      "E_TYPE: expected ext{sym}, got bytes",
    );
  });
});
