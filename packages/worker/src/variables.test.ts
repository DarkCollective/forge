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
 * Kept variables in a bake (RECIPES.md Appendix F, UI.md section 5.6): what a run reads and what it says it stored. The
 * same assertions run on the in-process baker and on the client over the Node host.
 */
import type { VariableData } from "@forge/ops";
import { loadBundleNode } from "@forge/ops/node";
import { afterAll, describe, expect, test } from "vitest";
import { createBakerClient } from "./client.js";
import { createBakerCore } from "./core.js";
import { createNodeWorkerHost } from "./host-node.js";
import { isClientMessage, isWorkerMessage } from "./protocol.js";
import type { Baker, BakeResult } from "./types.js";

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
const text = (r: BakeResult): string => {
  if (!r.ok) throw new Error(`expected success, got ${r.error.code}: ${r.error.message}`);
  if (r.output.kind === "bytes") return new TextDecoder().decode(r.output.bytes);
  return r.output.kind === "str" ? r.output.text : JSON.stringify(r.output);
};
const fail = (r: BakeResult) => {
  if (r.ok) throw new Error("expected a failure");
  return r.error;
};
const op = (name: string, params: object = {}, extra: object = {}) => ({
  kind: "op",
  op: name,
  params,
  ...extra,
});
const keep = (name: string, ...steps: unknown[]) => ({
  kind: "register",
  name,
  keep: true,
  steps,
});
const recall = (name: unknown) => op("var:recall", { name });
const rec = (...steps: unknown[]) => ({ forge: 1, steps });
const str = (name: string, value: string): VariableData => ({
  name,
  data: JSON.stringify(["str", value]),
});

const bakers: Baker[] = [];
afterAll(async () => {
  for (const b of bakers) await b.dispose();
});

const makers: [string, () => Baker][] = [
  ["in process", () => createBakerCore({ loadBundle: loadBundleNode })],
  ["over the worker", () => createBakerClient({ host: () => createNodeWorkerHost() })],
];

describe.each(makers)("kept variables, %s", (_name, make) => {
  let made: Promise<Baker> | undefined;
  const baker = (): Promise<Baker> =>
    (made ??= (async () => {
      const b = make();
      bakers.push(b);
      await b.init();
      return b;
    })());
  const bake = async (recipe: unknown, variables?: VariableData[], input = "abc") =>
    (await baker()).bake(recipe, utf8(input), {
      trust: "trusted",
      ...(variables === undefined ? {} : { variables }),
    });

  test("a step reads one, in the main line and in a parameter", async () => {
    expect(text(await bake(rec(recall("A"), op("text:upper")), [str("A", "hello")]))).toBe("HELLO");
    // in a parameter, whole and by a path
    const shift = (key: object) => rec(op("classical:vigenere-encrypt", { key }));
    expect(text(await bake(shift({ var: "A" }), [str("A", "B")], "xyz"))).toBe("yza");
    const record = { name: "R", data: '["record",[["k",["str","C"]]]]' };
    expect(text(await bake(shift({ var: "R", path: "k" }), [record], "xyz"))).toBe("zab");
  });

  test("a block stores a copy of what it computes, and the data goes on", async () => {
    const r = await bake(rec(keep("up", op("text:upper")), keep("raw")));
    expect(text(r)).toBe("abc");
    if (!r.ok) throw new Error("failed");
    expect(r.variables).toMatchObject({
      set: [
        { name: "up", type: "str", text: '"ABC"' },
        { name: "raw", type: "bytes" },
      ],
      removed: [],
    });
  });

  test("a later step sees what an earlier one stored, and the last value counts", async () => {
    const r = await bake(rec(keep("A", op("text:upper")), recall("A"), keep("A")), [
      str("A", "old"),
    ]);
    expect(text(r)).toBe("ABC");
    expect(r.ok && r.variables?.set.map((v) => v.name)).toEqual(["A"]);
  });

  test("a value that did not change is no change, and the baker keeps nothing", async () => {
    const same = await bake(rec(recall("A"), keep("A")), [str("A", "x")]);
    expect(same.ok && same.variables).toBe(undefined);
    await bake(rec(keep("Z")));
    expect(fail(await bake(rec(recall("Z")))).code).toBe("E_PARAM_INVALID");
  });

  test("a missing one stops the run before its first step, and a store before it does not", async () => {
    const r = await bake(rec(op("text:upper"), recall("B")), [str("b", "x")]);
    expect(fail(r)).toMatchObject({
      code: "E_PARAM_INVALID",
      path: "/steps/1",
      word: "var:rcl",
      detail: { reason: "no-such-variable", variable: "B" },
    });
    expect(fail(r).message).toContain("there is 'b'");
    expect(r.steps).toEqual([]);
    expect(text(await bake(rec(keep("B"), recall("B"))))).toBe("abc");
  });

  test("a run that fails stores nothing", async () => {
    const r = await bake(rec(keep("A"), op("base64:decode")), undefined, "!");
    expect(fail(r).code).not.toBe("");
    expect(Object.hasOwn(r, "variables")).toBe(false);
  });

  test("a name computed by the run is looked up when it is needed", async () => {
    const recipe = rec(
      { kind: "register", name: "n", steps: [op("text:lower")] },
      recall({ ref: "n" }),
    );
    expect(text(await bake(recipe, [str("abc", "found")], "ABC"))).toBe("found");
    expect(fail(await bake(recipe, [], "ABC"))).toMatchObject({
      path: "/steps/1",
      word: "var:rcl",
      detail: { reason: "no-such-variable" },
    });
  });

  test("a value whose kind is not loaded names the reason", async () => {
    const r = await bake(rec(recall("M")), [{ name: "M", data: '["ext","no-such-kind","1"]' }]);
    expect(fail(r).message).toContain("a pack that is off");
  });
});

test("the guards of the messages check the variables", () => {
  const bake = (variables: unknown) => ({
    type: "bake",
    id: 1,
    recipe: rec(),
    input: new ArrayBuffer(0),
    options: { variables },
  });
  expect(isClientMessage(bake([str("A", "x")]))).toBe(true);
  for (const bad of [{}, [{ name: "A" }], [{ name: "1", data: "" }], [{ ...str("A", ""), x: 1 }]])
    expect(isClientMessage(bake(bad))).toBe(false);
  const result = (variables: unknown) => ({
    type: "result",
    id: 1,
    result: {
      id: 1,
      ok: true,
      output: { kind: "str", text: "" },
      steps: [],
      coercions: [],
      warnings: [],
      stats: {},
      variables,
    },
  });
  const variable = { ...str("A", "x"), type: "str", text: '"x"' };
  expect(isWorkerMessage(result({ set: [variable], removed: ["B"] }))).toBe(true);
  expect(isWorkerMessage(result({ set: [{}], removed: [] }))).toBe(false);
  expect(isWorkerMessage(result({ set: [], removed: [1] }))).toBe(false);
});
