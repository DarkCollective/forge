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
 * Work package R9b: the loop of RELIX.md section 6.5 by itself (`discoverBatchReplay`), over the real engine and with the FL side
 * stood in for by a resolver that counts. This is where the stop is tested deterministically: the resolver sets the shared
 * flag itself, after a fixed number of calls, so the stop lands in the middle of a batch whatever the speed of the machine.
 * (`fl-batch.test.ts` has the same loop through the real baker and the real FL ops.)
 */
import { ForgeError } from "@forge/lang";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import type { RelixWeb } from "../engine/relix-web.mjs";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import { discoverBatchReplay, readMisses, stopCheck } from "../src/fl-bridge/batch.js";
import type { FlMiss, FlOutcome, LoopControl, StopSource } from "../src/fl-bridge/batch.js";

let engine: RelixWeb;
let session = 0;

beforeAll(async () => {
  engine = await loadEngine();
}, 120_000);

afterEach(() => {
  if (session !== 0) engine.close(session);
  session = 0;
});

afterAll(() => resetEngineForTests());

const FUNCTIONS = {
  functions: [
    { name: "fl.t.up", args: ["STRING"], returns: "STRING" },
    { name: "fl.t.len", args: ["STRING"], returns: "NUMBER" },
    { name: "fl.t.big", args: ["NUMBER"], returns: "BOOLEAN" },
  ],
};

/** A session with `n` rows `(k, s)` where `s` takes `distinct` values, and the functions declared. */
function open(n: number, distinct: number): void {
  const opened = JSON.parse(engine.open()) as { session: number };
  session = opened.session;
  engine.flConfigure(session, FUNCTIONS);
  const rows = Array.from({ length: n }, (_, i) => [String(i), `v${i % distinct}`]);
  engine.registerTable(session, "T", {
    columns: [
      { name: "k", type: "NUMBER" },
      { name: "s", type: "STRING" },
    ],
    rows,
  });
}

const NEVER: StopSource = { abortFlag: null, deadlineAt: null, maxSteps: 1_000_000 };

/** A resolver that answers by function and counts its calls. */
function resolver(calls: FlMiss[]): (m: FlMiss) => Promise<FlOutcome> {
  return (m) => {
    calls.push(m);
    const v = (m.args[0] as { v: string }).v;
    switch (m.function) {
      case "fl.t.up":
        return Promise.resolve({ value: JSON.stringify(v.toUpperCase()) });
      case "fl.t.len":
        return Promise.resolve({ value: String(v.length) });
      default:
        return Promise.resolve({ value: String(Number(v) > 3) });
    }
  };
}

function control(
  script: string,
  resolve: LoopControl["resolve"],
  extra: Partial<LoopControl> = {},
): LoopControl {
  return {
    run: () => engine.run(session, script, null),
    fill: (entries) => {
      const r = JSON.parse(engine.flFill(session, entries as never)) as { ok: boolean };
      expect(r.ok).toBe(true);
    },
    resolve,
    checkStop: () => stopCheck(NEVER),
    maxRounds: 8,
    ...extra,
  };
}

describe("discoverBatchReplay", () => {
  test("10,000 rows with 300 distinct values cost 300 FL calls and two engine runs", async () => {
    open(10_000, 300);
    const calls: FlMiss[] = [];
    const done = await discoverBatchReplay(
      control("query { π k, fl.t.up(s) → u (T) };", resolver(calls)),
    );
    expect(calls).toHaveLength(300);
    expect(new Set(calls.map((c) => c.key)).size).toBe(300);
    expect(done).toMatchObject({ runs: 2, rounds: 1 });
    expect(done.reply.ok).toBe(true);
    const rows = (done.reply as unknown as { results: { rows: string[][] }[] }).results[0]!.rows;
    expect(rows).toHaveLength(10_000);
    expect(rows[301]).toEqual(["301", "V1"]);
  }, 120_000);

  test("depth 3 takes three rounds and four runs; every level is called once per distinct tuple", async () => {
    open(40, 4);
    const calls: FlMiss[] = [];
    const done = await discoverBatchReplay(
      control("query { π fl.t.big(fl.t.len(fl.t.up(s))) → b (T) };", resolver(calls)),
    );
    expect(done).toMatchObject({ runs: 4, rounds: 3 });
    // up: 4 values; len: 4 values of upper; big: the 1 distinct length (2, as "V0" is 2 long).
    expect(calls.map((c) => c.function)).toEqual([
      ...Array(4).fill("fl.t.up"),
      ...Array(4).fill("fl.t.len"),
      "fl.t.big",
    ]);
  }, 120_000);

  test("past maxRounds the loop fails with E_LIMIT_STEPS and says which limit", async () => {
    open(10, 2);
    const run = discoverBatchReplay(
      control("query { π fl.t.big(fl.t.len(fl.t.up(s))) → b (T) };", resolver([]), {
        maxRounds: 2,
      }),
    );
    await expect(run).rejects.toMatchObject({
      code: "E_LIMIT_STEPS",
      detail: { limit: "flRounds", max: 2 },
    });
  }, 120_000);

  test("a cached error that the final run reads is the answer: kind fl, with the FL code", async () => {
    open(5, 5);
    const failing = (m: FlMiss): Promise<FlOutcome> =>
      Promise.resolve(
        (m.args[0] as { v: string }).v === "v2"
          ? { error: { code: "E_COERCE", message: "not v2", detail: { reason: "x" } } }
          : { value: '"ok"' },
      );
    const done = await discoverBatchReplay(control("query { π k, fl.t.up(s) → u (T) };", failing));
    expect(done.reply).toMatchObject({
      ok: false,
      error: { kind: "fl", code: "E_COERCE", function: "fl.t.up", message: "not v2" },
    });
  }, 120_000);

  test("a stop set during a batch ends it at the next call: E_ABORTED, with the calls made so far", async () => {
    open(500, 500);
    const flag = new Int32Array(new SharedArrayBuffer(4));
    const stop: StopSource = { abortFlag: flag, deadlineAt: null, maxSteps: 1_000_000 };
    let calls = 0;
    const resolve = (m: FlMiss): Promise<FlOutcome> => {
      if (++calls === 3) Atomics.store(flag, 0, 1);
      return Promise.resolve({ value: JSON.stringify((m.args[0] as { v: string }).v) });
    };
    const run = discoverBatchReplay(
      control("query { π fl.t.up(s) → u (T) };", resolve, { checkStop: () => stopCheck(stop) }),
    );
    await expect(run).rejects.toMatchObject({ code: "E_ABORTED" });
    expect(calls).toBe(3);
  }, 120_000);

  test("a deadline that has passed ends the loop before the next run: E_LIMIT_TIME", async () => {
    open(10, 10);
    const stop: StopSource = { abortFlag: null, deadlineAt: Date.now() - 1, maxSteps: 1 };
    const run = discoverBatchReplay(
      control("query { π fl.t.up(s) → u (T) };", resolver([]), {
        checkStop: () => stopCheck(stop),
      }),
    );
    await expect(run).rejects.toBeInstanceOf(ForgeError);
    await expect(run).rejects.toMatchObject({ code: "E_LIMIT_TIME" });
  }, 120_000);

  test("a run with no fl function is one engine run", async () => {
    open(5, 5);
    const calls: FlMiss[] = [];
    const done = await discoverBatchReplay(control("query { π k (T) };", resolver(calls)));
    expect(done).toMatchObject({ runs: 1, rounds: 0 });
    expect(calls).toHaveLength(0);
  }, 120_000);
});

describe("readMisses", () => {
  test("reads the tagged arguments exactly: a NUMBER keeps every digit", () => {
    const raw =
      '{"ok":true,"results":[],"incomplete":true,"fl":{"misses":[{"key":"k1","function":"fl.t.big","args":[{"t":"NUMBER","v":"12345678901234567890.123456789"}]}],"errorsRead":[]}}';
    const [m] = readMisses(raw);
    expect(m).toMatchObject({ key: "k1", function: "fl.t.big" });
    expect(m?.args[0]).toEqual({ t: "NUMBER", v: "12345678901234567890.123456789" });
  });
});
