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

// The words the math pack shares with other packs: `math:show`, `rat:number?`, `math:atanh-series` and `math:expm1`.
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import type { ForgeRuntime, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

let rt: ForgeRuntime;
beforeAll(async () => {
  const loader = createPackLoader({
    core: createNodeProvider(coreRoot),
    packs: {
      math: {
        requires: [],
        vocabularies: ["rat", "cplx", "matrix", "math", "calc"],
        kinds: ["rat", "cplx", "matrix"],
        effects: [],
        load: () => import("../src/worker.js"),
      },
    },
  });
  rt = assembleRuntime(await loader.loadBundle("all", ["math"]));
});

async function top(src: string): Promise<Value> {
  const r = await rt.run(src);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.stack[r.stack.length - 1] as Value;
}

const plain = async (src: string): Promise<unknown> => ((await top(src)) as { v: unknown }).v;

/** An FL literal of a num (always with a point or an exponent, so that it is not an int). */
const lit = (x: number): string => {
  const s = String(x);
  return s.includes(".") || s.includes("e") ? s.replace(/^(-?\d+)e/, "$1.0e") : `${s}.0`;
};

/** The series of atanh, with the same operations in the same order as the FL word. */
function atanhSeries(v: number): number {
  const v2 = v * v;
  let [t, s, k] = [v, v, 1];
  for (;;) {
    t *= v2;
    k += 2;
    const next = s + t / k;
    if (next === s) return next;
    s = next;
  }
}

/** e^y - 1, with the same operations in the same order as the FL word. */
function expm1(y: number): number {
  if (!(Math.abs(y) < 0.5)) return Math.exp(y) - 1;
  let [t, s, k] = [y, y, 1];
  for (;;) {
    k += 1;
    t = (t * y) / k;
    const next = s + t;
    if (next === s) return next;
    s = next;
  }
}

describe("math:show", () => {
  test.each([
    ['rat"6/4"', "3/2"],
    ["5", "5"],
    ["-2.5", "-2.5"],
  ])("%s", async (x, expected) => {
    expect(await plain(`${x} math:show`)).toBe(expected);
  });
});

describe("rat:number?", () => {
  test.each([
    ["5", true],
    ['rat"1/3"', true],
    ["123456789012345678901234567890", true],
    ["1.5", false],
    ['"1"', false],
    ["{ 1 }", false],
  ])("%s", async (x, expected) => {
    expect(await plain(`${x} rat:number?`)).toBe(expected);
  });

  test("it leaves the stack below as it was", async () => {
    const r = await rt.run('7 "x" rat:number?');
    expect(r.ok && r.stack).toHaveLength(2);
  });
});

describe("math:atanh-series", () => {
  test.each([0, 1e-9, 0.1, -0.2, 0.25, 0.4999, -0.49])("%d", async (v) => {
    const got = (await plain(`${lit(v)} math:atanh-series`)) as number;
    expect(got).toBe(atanhSeries(v));
    expect(got).toBeCloseTo(Math.atanh(v), 14);
  });
});

describe("math:expm1", () => {
  test.each([0, 1e-12, -1e-5, 0.1, -0.3, 0.4999, 0.5, -0.5, 2.5, -30])("%d", async (y) => {
    const got = (await plain(`${lit(y)} math:expm1`)) as number;
    expect(got).toBe(expm1(y));
    expect(Math.abs(got - Math.expm1(y))).toBeLessThanOrEqual(1e-15 * Math.abs(Math.expm1(y)) * 8);
  });
});
