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

// The runner itself, against a baker that returns what the test says (the real vectors are run in
// test/vectors.test.ts).
import { describe, expect, test } from "vitest";
import { runOpVectors } from "./vectors.js";
import type { Baker, BakeResult, OpTestVector, OutputValue } from "./types.js";

const catalogue = {
  version: "0123456789abcdef",
  ops: [
    { qname: "a:one", aliases: ["uno"] },
    { qname: "a:two", aliases: [] },
  ],
};

function ok(output: OutputValue): BakeResult {
  return {
    id: 1,
    ok: true,
    output,
    steps: [],
    coercions: [],
    coercionsTruncated: false,
    warnings: [],
    stats: { elapsedMs: 0, vmSteps: 0, effects: [] },
  };
}
function err(code: string, path: string | null): BakeResult {
  return {
    ...ok({ kind: "str", text: "" }),
    ok: false,
    error: { code, message: "msg", path, word: null, detail: {} },
  } as BakeResult;
}

function bakerReturning(result: BakeResult, seen: unknown[] = []): Baker {
  return {
    hardKill: false,
    init: () => Promise.reject(new Error("unused")),
    bake: (recipe, input, options) => {
      seen.push({ recipe, input, options });
      return Promise.resolve(result);
    },
    step: () => Promise.resolve(),
    continue: () => Promise.resolve(),
    cancel: () => Promise.resolve(),
    dispose: () => Promise.resolve(),
  };
}

const vec = (over: Partial<OpTestVector>): OpTestVector => ({
  op: "a:one",
  params: {},
  input: { value: "x", enc: "utf8" },
  expect: { value: "y", enc: "utf8" },
  ...over,
});

async function run(result: BakeResult, vectors: OpTestVector[], seen: unknown[] = []) {
  return runOpVectors({
    baker: bakerReturning(result, seen),
    catalogue,
    files: { "a.test.json": vectors },
  });
}

describe("runOpVectors", () => {
  test("builds a one-step recipe and bakes it trusted with pins ignored", async () => {
    const seen: unknown[] = [];
    const r = await run(
      ok({ kind: "str", text: "y" }),
      [vec({ params: { n: 1 }, input: { value: "6162", enc: "hex" } })],
      seen,
    );
    expect(seen[0]).toEqual({
      recipe: { forge: 1, steps: [{ kind: "op", op: "a:one", params: { n: 1 } }] },
      input: new Uint8Array([0x61, 0x62]),
      options: { trust: "trusted", pins: "ignore" },
    });
    expect(r).toMatchObject({ total: 1, passed: 1, failures: [], uncovered: ["a:two"] });
  });

  test("check pairs are skipped: not run, not counted, not covering their op", async () => {
    const seen: unknown[] = [];
    const pair = {
      op: "a:two",
      checks: "input",
      data: { value: "1f8b", enc: "hex" },
      expect: "pass",
    } as const;
    const r = await runOpVectors({
      baker: bakerReturning(ok({ kind: "str", text: "y" }), seen),
      catalogue,
      // A pair is not an OpTestVector; the files in the vocabulary directory hold both kinds.
      files: { "a.test.json": [pair as unknown as OpTestVector, vec({})] },
    });
    expect(seen).toHaveLength(1);
    expect(r).toMatchObject({ total: 1, passed: 1, failures: [], uncovered: ["a:two"] });
  });

  test("bytes and str outputs compare as bytes", async () => {
    const bytesOut: OutputValue = { kind: "bytes", bytes: new Uint8Array([0xff]), text: null };
    expect((await run(ok(bytesOut), [vec({ expect: { value: "ff", enc: "hex" } })])).passed).toBe(
      1,
    );
    const bad = await run(ok(bytesOut), [vec({ expect: { value: "fe", enc: "hex" } })]);
    expect(bad.failures[0]?.message).toContain("expected hex fe, got hex ff");
    const other = await run(ok({ kind: "bool", value: true }), [vec({})]);
    expect(other.failures[0]?.message).toContain("expected bytes, got a bool output");
  });

  test("expected errors: code and path", async () => {
    const run1 = (result: BakeResult, expectError: string) =>
      run(result, [vec({ expect: { error: expectError as never } })]);
    expect((await run1(err("E_COERCE", "/steps/0"), "E_COERCE")).passed).toBe(1);
    expect((await run1(err("E_RECIPE_INVALID", null), "E_RECIPE_INVALID")).passed).toBe(1);
    const wrongCode = await run1(err("E_RANGE", "/steps/0"), "E_COERCE");
    expect(wrongCode.failures[0]?.message).toContain('got E_RANGE at "/steps/0"');
    const wrongPath = await run1(err("E_COERCE", null), "E_COERCE");
    expect(wrongPath.failures).toHaveLength(1);
    const noError = await run1(ok({ kind: "str", text: "" }), "E_COERCE");
    expect(noError.failures[0]?.message).toContain("expected error E_COERCE, got a result");
  });

  test("an unexpected error is a failure that says what happened", async () => {
    const r = await run(err("E_COERCE", "/steps/0"), [vec({})]);
    expect(r.failures[0]?.message).toContain("expected a result, got error E_COERCE: msg");
  });

  test("json expectations ignore key order and match int against num", async () => {
    const out: OutputValue = {
      kind: "list",
      items: [
        {
          kind: "record",
          entries: [
            { key: "b", value: { kind: "int", text: "1" } },
            { key: "a", value: { kind: "str", text: "s" } },
          ],
          total: 2,
        },
        { kind: "num", value: 1 },
      ],
      total: 2,
    };
    const good = await run(ok(out), [vec({ expect: { json: [{ a: "s", b: 1 }, 1] } })]);
    expect(good.passed).toBe(1);
    for (const json of [
      [{ a: "s", b: 2 }, 1],
      [{ a: "s" }, 1],
      [{ a: "s", b: 1, c: 1 }, 1],
      [{ a: "s", c: 1 }, 1],
      [1, 1],
      [[], 1],
      [{ a: "s", b: 1 }],
      "x",
      null,
    ]) {
      const bad = await run(ok(out), [vec({ expect: { json } })]);
      expect(bad.failures, JSON.stringify(json)).toHaveLength(1);
    }
    const nullVsObject = await run(ok({ kind: "str", text: "x" }), [
      vec({ expect: { json: { a: 1 } } }),
    ]);
    expect(nullVsObject.failures[0]?.message).toContain("expected json");
  });

  test("unknown ops, aliases, bad inputs and bad expectations", async () => {
    const r = await run(ok({ kind: "str", text: "y" }), [
      vec({ op: "a:nope" }),
      vec({ op: "a:uno" }),
      vec({ input: { value: "zz", enc: "hex" } }),
      vec({ expect: { value: "zz", enc: "hex" } }),
      vec({ name: "named", op: "a:nope" }),
    ]);
    expect(r.total).toBe(5);
    expect(r.passed).toBe(1);
    expect(r.failures.map((f) => [f.index, f.name])).toEqual([
      [0, "a:nope"],
      [2, "a:one"],
      [3, "a:one"],
      [4, "named"],
    ]);
    expect(r.failures[0]?.message).toContain("a.test.json#0 a:nope: 'a:nope' is not an operation");
    expect(r.failures[1]?.message).toContain("bad input");
    expect(r.failures[2]?.message).toContain("bad expectation");
    expect(r.uncovered).toEqual(["a:two"]);
  });

  test("an empty file list is an empty report; files run in name order", async () => {
    const empty = await runOpVectors({
      baker: bakerReturning(err("E", null)),
      catalogue,
      files: {},
    });
    expect(empty).toEqual({ total: 0, passed: 0, failures: [], uncovered: ["a:one", "a:two"] });
    const order: string[] = [];
    const baker = bakerReturning(ok({ kind: "str", text: "y" }));
    const report = await runOpVectors({
      baker: {
        ...baker,
        bake: (rcp) => (order.push(JSON.stringify(rcp)), baker.bake(rcp, new Uint8Array())),
      },
      catalogue,
      files: { "b.test.json": [vec({ op: "a:two" })], "a.test.json": [vec({})] },
    });
    expect(order[0]).toContain("a:one");
    expect(report.uncovered).toEqual([]);
  });
});

// RECIPES-1.2.md section 10 (RW8): setup, finish, inputs and slots. CR247 to CR250 and CR265 on a stub baker.
describe("vectors with setup, finish, inputs and slots (RECIPES-1.2.md section 10)", () => {
  const step = (op: string, params?: Record<string, unknown>) => ({
    kind: "op" as const,
    op,
    ...(params === undefined ? {} : { params }),
  });
  const json = (text: string): BakeResult => ok({ kind: "str", text });

  test("CR247: the recipe is setup, the op under test, finish; the input is the vector's", async () => {
    const seen: unknown[] = [];
    const v = vec({
      op: "a:two",
      params: { expr: "age > 30" },
      setup: [step("a:one")],
      finish: [step("a:one", { n: 1 })],
      input: { value: "name,age\n", enc: "utf8" },
    });
    const r = await run(json("y"), [v], seen);
    expect(r).toMatchObject({ total: 1, passed: 1, failures: [], uncovered: ["a:one"] });
    expect(seen[0]).toEqual({
      recipe: {
        forge: 1,
        steps: [
          { kind: "op", op: "a:one" },
          { kind: "op", op: "a:two", params: { expr: "age > 30" } },
          { kind: "op", op: "a:one", params: { n: 1 } },
        ],
      },
      input: new TextEncoder().encode("name,age\n"),
      options: { trust: "trusted", pins: "ignore" },
    });
  });

  test("coverage counts only the op under test, not the ops of setup or finish", async () => {
    const r = await run(json("y"), [
      vec({ op: "a:two", setup: [step("a:one")], finish: [step("a:one")] }),
    ]);
    expect(r.uncovered).toEqual(["a:one"]);
  });

  test("CR248: an error vector expects the path of the op, after the setup", async () => {
    const withSetup = (n: number) =>
      vec({
        expect: { error: "E_COERCE" },
        setup: Array.from({ length: n }, () => step("a:two")),
      });
    expect((await run(err("E_COERCE", "/steps/1"), [withSetup(1)])).passed).toBe(1);
    expect((await run(err("E_COERCE", "/steps/3"), [withSetup(3)])).passed).toBe(1);
    const wrong = await run(err("E_COERCE", "/steps/0"), [withSetup(1)]);
    expect(wrong.failures[0]?.message).toContain('at "/steps/1", got E_COERCE at "/steps/0"');
    // A static violation is still E_RECIPE_INVALID with a null path.
    const invalid = vec({ expect: { error: "E_RECIPE_INVALID" }, setup: [step("a:two")] });
    expect((await run(err("E_RECIPE_INVALID", null), [invalid])).passed).toBe(1);
  });

  test("CR250: a binary-op vector sends its lane and its named inputs", async () => {
    const seen: unknown[] = [];
    const v = vec({
      op: "a:two",
      params: { on: "customer_id = id" },
      setup: [step("a:one")],
      pipe: "left",
      right: { steps: [step("a:one", { tab: "customers" })] },
      inputs: [{ name: "customers", value: "6964", enc: "hex" }],
      finish: [step("a:one")],
    });
    expect((await run(json("y"), [v], seen)).passed).toBe(1);
    const sent = seen[0] as {
      recipe: { steps: Record<string, unknown>[] };
      options: { inputs: { name: string; bytes: Uint8Array }[] };
    };
    expect(sent.recipe.steps[1]).toEqual({
      kind: "op",
      op: "a:two",
      params: { on: "customer_id = id" },
      pipe: "left",
      right: { steps: [{ kind: "op", op: "a:one", params: { tab: "customers" } }] },
    });
    expect(sent.options.inputs).toEqual([
      { name: "customers", bytes: new Uint8Array([0x69, 0x64]) },
    ]);
  });

  test("a base-and-step vector sends pipe base and its step lane as written, around setup and finish", async () => {
    const seen: unknown[] = [];
    const v = vec({
      op: "a:two",
      setup: [step("a:one")],
      pipe: "base",
      step: { steps: [step("a:one", { n: 2 })] },
      finish: [step("a:one")],
    });
    expect((await run(json("y"), [v], seen)).passed).toBe(1);
    const sent = seen[0] as { recipe: { steps: Record<string, unknown>[] } };
    expect(sent.recipe.steps[1]).toEqual({
      kind: "op",
      op: "a:two",
      params: {},
      pipe: "base",
      step: { steps: [{ kind: "op", op: "a:one", params: { n: 2 } }] },
    });
    expect(sent.recipe.steps).toHaveLength(3);
  });

  test("a left, base or step lane is passed on as written", async () => {
    for (const slot of ["left", "base", "step"] as const) {
      const seen: unknown[] = [];
      const lane = { steps: [step("a:one")] };
      await run(json("y"), [vec({ [slot]: lane })], seen);
      const sent = seen[0] as { recipe: { steps: Record<string, unknown>[] } };
      expect(sent.recipe.steps[0]?.[slot]).toEqual(lane);
    }
  });

  test("CR265: a source in setup and a vector with inputs; the error path follows the setup", async () => {
    const seen: unknown[] = [];
    const select = vec({
      op: "a:two",
      params: { cond: "age > 18" },
      setup: [step("a:one", { table: "| name | age |" })],
      finish: [step("a:one")],
      input: { value: "", enc: "utf8" },
    });
    const viaTab = vec({
      op: "a:two",
      setup: [step("a:one", { tab: "orders.b64" }), step("a:two")],
      inputs: [{ name: "orders.b64", value: "aWQsdG90YWwKMSw0MAo=", enc: "base64" }],
    });
    const r = await run(json("y"), [select, viaTab], seen);
    expect(r).toMatchObject({ total: 2, passed: 2 });
    const second = seen[1] as { options: { inputs: { name: string; bytes: Uint8Array }[] } };
    expect(new TextDecoder().decode(second.options.inputs[0]?.bytes)).toBe("id,total\n1,40\n");
    const error = vec({
      expect: { error: "E_PARAM_INVALID" },
      setup: [step("a:one"), step("a:two")],
    });
    expect((await run(err("E_PARAM_INVALID", "/steps/2"), [error])).passed).toBe(1);
  });

  test("a bad encoding in inputs is a failure of that vector, not a throw", async () => {
    const bad = vec({ inputs: [{ name: "t", value: "zz", enc: "hex" }] });
    const r = await run(json("y"), [bad]);
    expect(r.failures[0]?.message).toContain("bad inputs");
  });
});
