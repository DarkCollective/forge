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
 * Pipeline options reach `ctx.option` (WP M1.4, RECIPES.md section 3.1 and Appendix E): `recipe.options` and
 * `BakeOptions.options` become `RunOptions.options`, in process, over the wire protocol and in a real worker thread.
 */
import { loadBundleNode } from "@forge/ops/node";
import { afterEach, describe, expect, test } from "vitest";
import { createBakerClient } from "../src/client.js";
import { createBakerCore } from "../src/core.js";
import { withPrimitiveModules } from "../src/extra.js";
import { createNodeWorkerHost } from "../src/host-node.js";
import { isClientMessage } from "../src/protocol.js";
import type { BakeResult, BakerClient } from "../src/types.js";
import { utf8 } from "./helpers.js";

const URL_FXOPT = new URL("./fixtures/fxopt.mjs", import.meta.url).href;
const T = { trust: "trusted" } as const;
const probe = (key: string, options?: unknown) => ({
  forge: 1,
  ...(options === undefined ? {} : { options }),
  steps: [{ kind: "op", op: "fxopt:option", params: { key } }],
});
const text = (r: BakeResult): string => {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.output.kind === "str" ? r.output.text : "";
};

describe("in process", () => {
  const make = async () => {
    const baker = createBakerCore({
      loadBundle: withPrimitiveModules(loadBundleNode, [URL_FXOPT]),
    });
    await baker.init();
    return baker;
  };

  test("a pipeline without options sees none", async () => {
    const baker = await make();
    expect(text(await baker.bake(probe("math.angle"), utf8("x"), T))).toBe("unset");
  });

  test("the options of the pipeline are read through ctx.option, by type", async () => {
    const baker = await make();
    const options = { "math.angle": "deg", "math.complex": false };
    expect(text(await baker.bake(probe("math.angle", options), utf8("x"), T))).toBe("string:deg");
    expect(text(await baker.bake(probe("math.complex", options), utf8("x"), T))).toBe(
      "boolean:false",
    );
    expect(text(await baker.bake(probe("math.mode", options), utf8("x"), T))).toBe("unset");
  });

  test("BakeOptions.options are read, and override the pipeline's", async () => {
    const baker = await make();
    const r = probe("math.angle", { "math.angle": "deg" });
    expect(
      text(
        await baker.bake(probe("math.angle"), utf8("x"), {
          ...T,
          options: { "math.angle": "rad" },
        }),
      ),
    ).toBe("string:rad");
    expect(text(await baker.bake(r, utf8("x"), { ...T, options: { "math.angle": "rad" } }))).toBe(
      "string:rad",
    );
    expect(text(await baker.bake(r, utf8("x"), { ...T, options: { "math.digits": 12 } }))).toBe(
      "string:deg",
    );
    expect(
      text(
        await baker.bake(probe("math.digits"), utf8("x"), { ...T, options: { "math.digits": 12 } }),
      ),
    ).toBe("number:12");
  });

  test("a malformed options member fails as an invalid pipeline, before any step", async () => {
    const baker = await make();
    for (const options of [[], { "math.angle": null }, { nodot: "x" }, { "a.b": { c: 1 } }]) {
      const r = await baker.bake(probe("math.angle", options), utf8("x"), T);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("E_RECIPE_INVALID");
    }
  });
});

describe("the wire protocol", () => {
  const bake = (options: unknown) => ({
    type: "bake",
    id: 1,
    recipe: probe("math.angle"),
    input: new ArrayBuffer(0),
    options,
  });

  test("accepts scalar options with <pack-id>.<name> keys", () => {
    expect(
      isClientMessage(bake({ options: { "math.angle": "deg", "math.d": 12, "x.y": true } })),
    ).toBe(true);
    expect(isClientMessage(bake({ options: {} }))).toBe(true);
  });

  test.each([
    ["an array", { options: [] }],
    ["a key with no dot", { options: { angle: "deg" } }],
    ["a key in upper case", { options: { "Math.angle": "deg" } }],
    ["an object value", { options: { "math.angle": {} } }],
    ["a null value", { options: { "math.angle": null } }],
    ["a non-finite number", { options: { "math.angle": Infinity } }],
    [
      "33 options",
      { options: Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`a.k${String(i)}`, 1])) },
    ],
  ])("rejects %s", (_n, value) => {
    expect(isClientMessage(bake(value))).toBe(false);
  });
});

describe("a real worker thread", () => {
  const clients: BakerClient[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) await c.dispose();
  });

  test(
    "options of the pipeline and of BakeOptions reach the primitive across the thread boundary",
    { timeout: 40_000 },
    async () => {
      const c = createBakerClient({
        host: () => createNodeWorkerHost({ extraPrimitiveModules: [URL_FXOPT] }),
      });
      clients.push(c);
      await c.init();
      const r = probe("math.angle", { "math.angle": "deg", "math.complex": false });
      expect(text(await c.bake(r, utf8("x"), T))).toBe("string:deg");
      expect(text(await c.bake(r, utf8("x"), { ...T, options: { "math.angle": "rad" } }))).toBe(
        "string:rad",
      );
      expect(
        text(
          await c.bake(probe("math.digits"), utf8("x"), { ...T, options: { "math.digits": 12 } }),
        ),
      ).toBe("number:12");
    },
  );
});
