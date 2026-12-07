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
 * Work package R9b: the discover, batch and replay loop (RELIX.md sections 6.5, 7.5, 8 and 12.4), through the real engine and the
 * real baker. The FL ops are the catalogue's own (`text:upper`, `base64:encode`, `base64:decode`); the call counter is the
 * bridge's own (`flStats().calls`, one per `ForgeRuntime.call`), and the loop's counts are the rounds and engine runs of the
 * last query.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry, WorkerPackHost } from "@forge/packs";
import type { ForgeRuntime } from "@forge/lang";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker, BakeResult } from "@forge/worker";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import { flStats, setFlLimitsForTests } from "../src/fl-bridge/batch.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));

const entry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["relix"],
  kinds: ["relation", "relix-expr"],
  effects: [],
  conversions: manifest.conversions ?? [],
  load: async () => {
    const mod = await import("../src/worker.js");
    const pack = mod.default;
    return {
      default: {
        ...pack,
        activate: (host: WorkerPackHost) =>
          pack.activate?.({ ...host, runtime: withStopPoint(host.runtime) }),
      },
    };
  },
};

/**
 * Set by a test to stop a batch from inside it: once the bridge has made `calls` FL calls, the runtime's next call sets
 * `flag` (synchronously, in the batch's own thread), so the bake's stop check sees it before the call after that.
 */
let stopPoint: { readonly flag: Int32Array; readonly calls: number } | null = null;

/** The runtime the FL bridge calls, with the stop point checked before each call. Every other member is the runtime's own. */
function withStopPoint(runtime: ForgeRuntime): ForgeRuntime {
  return new Proxy(runtime, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (prop !== "call") return value;
      return (...args: Parameters<ForgeRuntime["call"]>) => {
        if (stopPoint !== null && flStats().calls >= stopPoint.calls)
          Atomics.store(stopPoint.flag, 0, 1);
        return target.call(...args);
      };
    },
  });
}

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...(Object.keys(params).length === 0 ? {} : { params }),
});
const recipeOf = (...steps: unknown[]) => ({ forge: 1, steps });
const csv = (header: string, rows: readonly string[]): Uint8Array =>
  new TextEncoder().encode([header, ...rows].join("\n") + "\n");

let baker: Baker;

beforeAll(async () => {
  const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { relix: entry } });
  baker = createBakerCore({ packLoader: loader, hardKill: true });
  await baker.init({ packs: ["relix"] });
  // The engine is loaded lazily, inside a bake and under its deadline: a cold start is not what these tests measure.
  await loadEngine();
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

afterEach(() => setFlLimitsForTests());

/** The rows of a bake that ends in `table:to-json`. */
function rowsOf(r: BakeResult): Record<string, unknown>[] {
  expect(r.ok ? null : r.error).toBeNull();
  const out = (r as { output: { text: string | null } }).output;
  return JSON.parse(out.text as string) as Record<string, unknown>[];
}

function errorOf(r: BakeResult) {
  expect(r.ok).toBe(false);
  return (r as Extract<BakeResult, { ok: false }>).error;
}

const toJson = op("table:to-json", { indent: 0 });

/** A bake of `csv:parse`, one project step over it, and `relix:run`, as JSON rows. */
function projectRecipe(columns: string, ...more: unknown[]) {
  return recipeOf(
    op("csv:parse"),
    op("relix:project", { columns }),
    ...more,
    op("relix:run"),
    toJson,
  );
}

/** Rows `k,s` for k below n, with `s` taking `distinct` values. */
function numbered(n: number, distinct: number): Uint8Array {
  const rows: string[] = [];
  for (let i = 0; i < n; i++) rows.push(`${i},v${i % distinct}`);
  return csv("k,s", rows);
}

describe("batching (RELIX.md section 12.4)", () => {
  test("depth 1: one call, two engine runs, one FL call per distinct value", async () => {
    const input = csv("s", ["hi", "hi", "ho", "hi", "ho"]);
    const r = await baker.bake(projectRecipe("s, fl.text.upper(s) -> u"), input, {});
    expect(rowsOf(r)).toEqual([
      { s: "hi", u: "HI" },
      { s: "hi", u: "HI" },
      { s: "ho", u: "HO" },
      { s: "hi", u: "HI" },
      { s: "ho", u: "HO" },
    ]);
    expect(flStats()).toMatchObject({ calls: 2, rounds: 1, runs: 2 });
  }, 120_000);

  test("depth 2: a call over a call takes two rounds and three engine runs", async () => {
    const r = await baker.bake(
      projectRecipe("s, fl.case.swap_case(fl.text.upper(s)) -> e"),
      csv("s", ["Hi", "ho", "Hi"]),
      {},
    );
    expect(rowsOf(r)).toEqual([
      { s: "Hi", e: "hi" },
      { s: "ho", e: "ho" },
      { s: "Hi", e: "hi" },
    ]);
    expect(flStats()).toMatchObject({ calls: 4, rounds: 2, runs: 3 });
  }, 120_000);

  test("depth 3: three rounds, four runs, and one call per distinct tuple of every level", async () => {
    const r = await baker.bake(
      projectRecipe("s, fl.case.swap_case(fl.text.upper(fl.case.swap_case(s))) -> e"),
      csv("s", ["Hi", "ho", "Hi", "ho"]),
      {},
    );
    // swap, upper, swap: "Hi" -> "hI" -> "HI" -> "hi"; "ho" -> "HO" -> "HO" -> "ho"
    expect(rowsOf(r)).toEqual([
      { s: "Hi", e: "hi" },
      { s: "ho", e: "ho" },
      { s: "Hi", e: "hi" },
      { s: "ho", e: "ho" },
    ]);
    // swap(s): 2 tuples; upper over those: 2; swap over those: 2.
    expect(flStats()).toMatchObject({ rounds: 3, runs: 4, calls: 6 });
  }, 120_000);

  test("two functions in one query are two batches of one round", async () => {
    const r = await baker.bake(
      projectRecipe("s, fl.text.upper(s) -> u, fl.case.swap_case(s) -> w"),
      csv("s", ["Hi", "ho"]),
      {},
    );
    expect(rowsOf(r)).toEqual([
      { s: "Hi", u: "HI", w: "hI" },
      { s: "ho", u: "HO", w: "HO" },
    ]);
    expect(flStats()).toMatchObject({ rounds: 1, runs: 2, calls: 4 });
    expect(flStats().byFunction).toEqual({ "fl.text.upper": 2, "fl.case.swap_case": 2 });
  }, 120_000);

  test("deduplication: FL calls equal the distinct tuples", async () => {
    const r = await baker.bake(projectRecipe("k, fl.text.upper(s) -> u"), numbered(3000, 37), {});
    const rows = rowsOf(r);
    expect(rows).toHaveLength(3000);
    expect(rows[40]).toEqual({ k: 40, u: "V3" });
    expect(flStats()).toMatchObject({ calls: 37, rounds: 1, runs: 2 });
  }, 120_000);

  test("a query over 10,000 rows calls an FL op once per distinct value", async () => {
    const t0 = performance.now();
    const r = await baker.bake(
      projectRecipe("k, fl.text.upper(s) -> u"),
      numbered(10_000, 300),
      {},
    );
    const ms = performance.now() - t0;
    const rows = rowsOf(r);
    expect(rows).toHaveLength(10_000);
    for (const i of [0, 299, 300, 9_999]) expect(rows[i]).toEqual({ k: i, u: `V${i % 300}` });
    // The call counter: 300 distinct values, so 300 calls of the op, in two engine runs.
    expect(flStats()).toMatchObject({ calls: 300, rounds: 1, runs: 2 });
    expect(flStats().byFunction).toEqual({ "fl.text.upper": 300 });
    console.log(`10,000 rows, 300 distinct: ${flStats().calls} FL calls, ${ms.toFixed(0)} ms`);
  }, 120_000);

  test("10,000 distinct values are 10,000 calls", async () => {
    const t0 = performance.now();
    const r = await baker.bake(
      projectRecipe("k, fl.text.upper(s) -> u"),
      numbered(10_000, 10_000),
      {},
    );
    const ms = performance.now() - t0;
    expect(rowsOf(r)).toHaveLength(10_000);
    expect(flStats()).toMatchObject({ calls: 10_000, rounds: 1, runs: 2 });
    console.log(`10,000 rows, 10,000 distinct: ${flStats().calls} FL calls, ${ms.toFixed(0)} ms`);
  }, 120_000);
});

describe("NULL (RELIX.md section 5.4)", () => {
  test("a NULL argument is NULL with no FL call", async () => {
    const r = await baker.bake(
      recipeOf(
        op("relix:inline", { table: "| s |\n|---|\n| hi |\n| |\n| ho |\n| |" }),
        op("relix:project", { columns: "s, fl.text.upper(s) -> u" }),
        op("relix:run"),
        toJson,
      ),
      csv("x", ["1"]),
      {},
    );
    expect(rowsOf(r)).toEqual([
      { s: "hi", u: "HI" },
      { s: null, u: null },
      { s: "ho", u: "HO" },
      { s: null, u: null },
    ]);
    // Two distinct non-NULL values, two calls; the NULL rows made none.
    expect(flStats()).toMatchObject({ calls: 2, rounds: 1, runs: 2 });
  }, 120_000);

  test("a NULL literal argument calls nothing and runs once", async () => {
    const r = await baker.bake(
      projectRecipe("s, fl.text.upper(NULL) -> u"),
      csv("s", ["a", "b"]),
      {},
    );
    expect(rowsOf(r)).toEqual([
      { s: "a", u: null },
      { s: "b", u: null },
    ]);
    expect(flStats()).toMatchObject({ calls: 0, rounds: 0, runs: 1 });
  }, 120_000);
});

describe("FL errors in a query (RELIX.md section 7.5)", () => {
  // `base45:decode` raises an error on text that is not Base45 (RFC 9285: "QED8WEX0" is "ietf!").
  const rows = ["QED8WEX0", "!!!", "QED8WEX0"].map((s, i) => `${i + 1},${s}`);

  test("an error on a row the final query filters out does not fail it", async () => {
    // Round 1 has no value for `upper`, so COALESCE keeps every row and the call of `decode` is recorded for all three,
    // the bad one included; in the second run the selection drops that row, and the error that was stored is never read.
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:select", { cond: "COALESCE(fl.text.upper(s), 'X') <> '!!!'" }),
        op("relix:project", { columns: "k, fl.base45.decode(s) -> d" }),
        op("relix:run"),
        toJson,
      ),
      csv("k,s", rows),
      {},
    );
    expect(rowsOf(r).map((x) => x["k"])).toEqual([1, 3]);
    // Two distinct values of `s`, so two calls of `upper` and two of `decode`: the failing one was called, and not read.
    expect(flStats()).toMatchObject({ rounds: 1, runs: 2, calls: 4 });
    expect(flStats().byFunction["fl.base45.decode"]).toBe(2);
  }, 120_000);

  test("a call under a selection that the query as written reaches is an error, whatever the rewriter does", async () => {
    // Written as a projection over every row and then a selection, the call is made on the bad row: the error is read.
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:project", { columns: "k, s, fl.base45.decode(s) -> d" }),
        op("relix:select", { cond: "k <> 2" }),
        op("relix:run"),
        toJson,
      ),
      csv("k,s", rows),
      {},
    );
    expect(errorOf(r).code).toBe("E_COERCE");
  }, 120_000);

  test("an error the query reaches fails it with the FL code, at the step that calls the function", async () => {
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:project", { columns: "k, fl.base45.decode(s) -> d" }),
        op("relix:select", { cond: "k > 0" }),
        op("relix:run"),
        toJson,
      ),
      csv("k,s", rows),
      {},
    );
    const e = errorOf(r);
    expect(e.code).toBe("E_COERCE");
    // The project step wrote the call; the terminal is the next but one.
    expect(e.path).toBe("/steps/1");
    expect(e.detail).toMatchObject({ via: "relix", function: "fl.base45.decode", source: "relix" });
    expect(JSON.stringify((e.detail as Record<string, unknown>)["arguments"])).toContain("!!!");
    expect(e.detail).not.toHaveProperty("stepPath");
    expect(e.message.length).toBeGreaterThan(0);
  }, 120_000);

  test("the path is the first step in printing order that calls the function", async () => {
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:project", { columns: "k, s -> t" }),
        op("relix:project", { columns: "k, t, fl.base45.decode(t) -> d" }),
        op("relix:project", { columns: "k, fl.base45.decode(fl.case.swap_case(t)) -> e" }),
        op("relix:run"),
        toJson,
      ),
      csv("k,s", ["1,!!!"]),
      {},
    );
    const e = errorOf(r);
    expect(e.code).toBe("E_COERCE");
    // Two steps call the failing function with the same tuple; the script prints the outer projection's clause first.
    expect(e.path).toBe("/steps/3");
  }, 120_000);

  test("an error is not turned into NULL", async () => {
    const r = await baker.bake(
      projectRecipe("fl.base45.decode(s) -> d"),
      csv("s", ["QED8WEX0", "!!!"]),
      {},
    );
    expect(errorOf(r).code).toBe("E_COERCE");
  }, 120_000);
});

describe("limits (RELIX.md section 8.1)", () => {
  test("maxRounds: a query of depth 3 fails at 2 rounds and runs at 3", async () => {
    const recipe = projectRecipe("fl.case.swap_case(fl.text.upper(fl.case.swap_case(s))) -> e");
    setFlLimitsForTests({ maxRounds: 2 });
    const e = errorOf(await baker.bake(recipe, csv("s", ["hi"]), {}));
    expect(e.code).toBe("E_LIMIT_STEPS");
    expect(e.detail).toMatchObject({ limit: "flRounds", max: 2 });
    setFlLimitsForTests({ maxRounds: 3 });
    expect(rowsOf(await baker.bake(recipe, csv("s", ["hi"]), {}))).toHaveLength(1);
  }, 120_000);

  test("maxFlCalls: more distinct tuples than the limit fails with E_LIMIT_STEPS", async () => {
    setFlLimitsForTests({ maxCalls: 5 });
    const e = errorOf(
      await baker.bake(projectRecipe("fl.text.upper(s) -> u"), numbered(20, 20), {}),
    );
    expect(e.code).toBe("E_LIMIT_STEPS");
    expect(e.detail).toMatchObject({ limit: "maxFlCalls" });
    // Within the limit it runs: five distinct values with a limit of six.
    setFlLimitsForTests({ maxCalls: 6 });
    const ok = await baker.bake(projectRecipe("fl.text.upper(s) -> u"), numbered(20, 5), {});
    expect(rowsOf(ok)).toHaveLength(20);
  }, 120_000);

  test("the bake's step budget is shared with the FL batch", async () => {
    const r = await baker.bake(projectRecipe("fl.text.upper(s) -> u"), numbered(2000, 2000), {
      limits: { maxSteps: 2000 },
    });
    expect(errorOf(r).code).toBe("E_LIMIT_STEPS");
  }, 120_000);
});

describe("cancellation and the deadline (RELIX.md section 8.2)", () => {
  test("the flag, set while a 60,000-call query runs, stops the bake with E_ABORTED, and the next bake runs", async () => {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    // The flag is set by the runtime's own call once the batch has made 1,000 FL calls, so it lands inside the batch on
    // any machine (a fixed timer lost the race on a fast one, where all 60,000 calls finished first). The bake checks the
    // flag before the next call and ends at once with E_ABORTED.
    stopPoint = { flag, calls: 1_000 };
    const t0 = performance.now();
    const r = await baker.bake(
      projectRecipe("k, fl.text.upper(s) -> u"),
      numbered(60_000, 60_000),
      {
        abortFlag: flag,
      },
    );
    const ms = performance.now() - t0;
    stopPoint = null;
    expect(errorOf(r).code).toBe("E_ABORTED");
    // Far fewer calls than the 60,000 the batch holds: it stopped.
    expect(flStats().calls).toBeLessThan(60_000);
    console.log(
      `flag set after 1,000 FL calls: stopped after ${ms.toFixed(0)} ms, ${flStats().calls} FL calls`,
    );
    const next = await baker.bake(projectRecipe("fl.text.upper(s) -> u"), csv("s", ["ok"]), {});
    expect(rowsOf(next)).toEqual([{ u: "OK" }]);
  }, 120_000);

  test("the deadline stops a batch with E_LIMIT_TIME", async () => {
    const r = await baker.bake(
      projectRecipe("k, fl.text.upper(s) -> u"),
      numbered(60_000, 60_000),
      {
        limits: { maxMillis: 600 },
      },
    );
    expect(errorOf(r).code).toBe("E_LIMIT_TIME");
    expect(flStats().calls).toBeLessThan(60_000);
  }, 120_000);
});
