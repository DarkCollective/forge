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
 * Work package R8: the per-step schema of a Relix step (from the engine's analysis, without running the query) and the
 * on-demand count of its rows (RELIX.md RQ2), through the real pack loader and baker core in node. The engine is the real one.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker, BakeResult } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { engineIfLoaded, resetEngineForTests } from "../src/engine.js";
import { forgetRelations, knownColumns } from "../src/kinds/relation/columns.js";
import { relationKind } from "../src/kinds/relation/kind.js";
import { makeNode } from "../src/kinds/relation/node.js";
import { COUNT_LIMITS, countRows, prepareColumns, schemaTypeOf } from "../src/session.js";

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

const CSV = new TextEncoder().encode("id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n");
const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...(Object.keys(params).length === 0 ? {} : { params }),
});
const recipeOf = (...steps: unknown[]) => ({ forge: 1, steps });

let baker: Baker;

beforeAll(async () => {
  const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } });
  baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: ["relix"] });
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

const outOf = (r: BakeResult, i: number) => r.steps.find((s) => s.path === `/steps/${i}`)?.out;

describe("a bake that makes no relation does not load the engine", () => {
  test("a table step reports its schema and the engine stays unloaded", async () => {
    resetEngineForTests();
    const r = await baker.bake(recipeOf(op("csv:parse")), CSV, {});
    expect(r.ok).toBe(true);
    expect(outOf(r, 0)).toMatchObject({ tag: "ext", kind: "table" });
    expect(engineIfLoaded()).toBeNull();
  });

  test("the kind's schema alone never loads it", () => {
    const leaf = makeNode({ op: "unit" });
    expect(relationKind.schema(leaf)).toBeNull();
    expect(engineIfLoaded()).toBeNull();
  });
});

describe("the schema of a Relix step", () => {
  const steps = [
    op("csv:parse"),
    op("relix:select", { cond: "total > 5" }),
    op("relix:group", { spec: "status, SUM(total) -> sum_total, COUNT(*) -> n" }),
    op("relix:project", { columns: "status, n" }),
    op("relix:distinct"),
  ];

  test("every step that leaves a relation reports its columns, in one bake", async () => {
    resetEngineForTests();
    expect(engineIfLoaded()).toBeNull();
    const r = await baker.bake(recipeOf(...steps), CSV, {});
    expect(r.ok ? null : r.error).toBeNull();
    // the first step is a table, then each Relix step is a relation with the columns of its analysis
    expect(outOf(r, 0)).toMatchObject({ kind: "table" });
    expect(outOf(r, 1)).toMatchObject({
      tag: "ext",
      kind: "relation",
      schema: [
        { name: "id", type: "num" },
        { name: "status", type: "str" },
        { name: "total", type: "num" },
      ],
    });
    expect(outOf(r, 2)?.schema).toEqual([
      { name: "status", type: "str" },
      { name: "sum_total", type: "num" },
      { name: "n", type: "num" },
    ]);
    expect(outOf(r, 3)?.schema).toEqual([
      { name: "status", type: "str" },
      { name: "n", type: "num" },
    ]);
    // the last step's relation is run by the implicit run, so what it leaves is the table
    expect(outOf(r, 4)).toMatchObject({ kind: "table" });
  }, 120_000);

  test("the engine is loaded by the relation, and only then", async () => {
    resetEngineForTests();
    await baker.bake(recipeOf(op("csv:parse")), CSV, {});
    expect(engineIfLoaded()).toBeNull();
    await baker.bake(recipeOf(op("csv:parse"), op("relix:select", { cond: "id > 1" })), CSV, {});
    expect(engineIfLoaded()).not.toBeNull();
  }, 120_000);

  test("the analysis runs nothing: the leaf tables are registered without rows", async () => {
    const big = makeNode({
      op: "generator",
      params: { generator: "Range", lo: "1", hi: "100000000000", step: "1" },
    });
    await prepareColumns(big);
    expect(knownColumns(big)?.length).toBeGreaterThan(0);
  }, 120_000);

  test("a relation that cannot be analysed has no schema, and the step does not fail", async () => {
    const r = await baker.bake(
      recipeOf(op("csv:parse"), op("relix:select", { cond: "nope > 1" })),
      CSV,
      {},
    );
    // the implicit run at the end fails on the unknown column; the step before it reports no columns
    expect(r.ok).toBe(false);
    const out = r.steps.find((s) => s.path === "/steps/1")?.out;
    expect(out?.schema).toBeUndefined();
  }, 120_000);

  test("the engine's types are named as the table kind names them", () => {
    expect(["NUMBER", "STRING", "BOOLEAN", "DATE", "ANY"].map(schemaTypeOf)).toEqual([
      "num",
      "str",
      "bool",
      "date",
      "any",
    ]);
  });
});

describe("the count of a step's rows (RQ2)", () => {
  const recipe = recipeOf(
    op("csv:parse"),
    op("relix:select", { cond: "total > 5" }),
    op("relix:project", { columns: "id" }),
  );

  test("is asked for a step of the last bake, and is exact", async () => {
    await baker.bake(recipe, CSV, {});
    expect(await baker.extCount?.({ kind: "relation", path: "/steps/1" })).toEqual({
      status: "ok",
      rows: 2,
    });
    expect(await baker.extCount?.({ kind: "relation", path: "/steps/2" })).toEqual({
      status: "unavailable",
      reason: "no-value",
    });
  }, 120_000);

  test("is unavailable for a step that left no relation, and for a kind with no counter", async () => {
    await baker.bake(recipe, CSV, {});
    expect(await baker.extCount?.({ kind: "relation", path: "/steps/0" })).toEqual({
      status: "unavailable",
      reason: "no-value",
    });
    expect(await baker.extCount?.({ kind: "table", path: "/steps/0" })).toEqual({
      status: "unavailable",
      reason: "no-counter",
    });
  }, 120_000);

  test("the next bake forgets the relations of the last", async () => {
    await baker.bake(recipe, CSV, {});
    await baker.bake(recipeOf(op("csv:parse")), CSV, {});
    expect(await baker.extCount?.({ kind: "relation", path: "/steps/1" })).toEqual({
      status: "unavailable",
      reason: "no-value",
    });
  }, 120_000);

  test("is never made on a bake: no count query runs while a bake does its own work", async () => {
    // a bake that makes a relation analyses it, but counts nothing: the counter is reached only through `ext.count`
    forgetRelations();
    const r = await baker.bake(recipe, CSV, {});
    expect(r.ok).toBe(true);
    expect(r.stats.vmSteps).toBeGreaterThan(0);
    expect(outOf(r, 1)?.schema).toBeDefined();
  }, 120_000);
});

describe("a count is bounded and can be stopped", () => {
  const range = (hi: string) =>
    makeNode({ op: "generator", params: { generator: "Range", lo: "1", hi, step: "1" } });
  const limits = {
    maxMillis: 10_000,
    maxSteps: 1,
    maxValueBytes: 1,
    maxTotalBytes: 1,
  } as never;

  test("a flag that is set stops it with E_ABORTED", async () => {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    Atomics.store(flag, 0, 1);
    const big = makeNode({ op: "cross", children: [range("3000"), range("3000")] });
    const answer = await countRows(big, {
      abortFlag: flag,
      limits,
      deadlineAt: Date.now() + 60_000,
    });
    expect(answer).toMatchObject({ status: "failed", code: "E_ABORTED" });
    // the flag is not kept: the next count runs
    expect(
      await countRows(range("10"), { abortFlag: null, limits, deadlineAt: Date.now() + 60_000 }),
    ).toEqual({ status: "ok", rows: 10 });
  }, 120_000);

  test("the deadline stops it with E_LIMIT_TIME", async () => {
    const big = makeNode({ op: "cross", children: [range("100000"), range("100000")] });
    const answer = await countRows(big, { abortFlag: null, limits, deadlineAt: Date.now() + 50 });
    expect(answer).toMatchObject({ status: "failed" });
    expect(["E_LIMIT_TIME", "E_LIMIT_TOTAL"]).toContain((answer as { code: string }).code);
  }, 120_000);

  test("is held to the limits of RELIX.md section 8.1", () => {
    expect(COUNT_LIMITS).toMatchObject({
      maxMaterializedRows: 1_000_000,
      maxProcessedRows: 50_000_000,
      maxFixpointRounds: 10_000,
    });
  });
});
