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
 * The parameters of this pack that were `str` and are typed (M6.3): everything a `str` accepted still gives the same
 * result or error code. The expected values were recorded from the ops as they were with `str` parameters. The one
 * thing a typed value no longer takes is a text over 4,096 code points; a register (RECIPES.md R38: bytes are read as
 * UTF-8, and a number or a list as its text) has no such cap. Every run here is a compiled pipeline.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Baker, BakeResult } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);
const loader = createPackLoader({
  core: createNodeProvider(coreRoot),
  packs: {
    math: {
      requires: [],
      vocabularies: ["rat", "cplx", "matrix", "math", "calc"],
      kinds: ["rat", "cplx", "matrix"],
      effects: [],
      load: () => import("@forge/pack-math/worker"),
    },
    qty: {
      requires: ["math"],
      vocabularies: ["qty", "unitlib", "quantity"],
      kinds: ["qty", "unitlib"],
      effects: [],
      load: () => import("../src/worker.js"),
    },
  },
});

let baker: Baker;
beforeAll(async () => {
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math", "qty"] });
}, 60_000);
afterAll(async () => {
  await baker.dispose();
});

const bake = (input: string, steps: unknown[]): Promise<BakeResult> =>
  baker.bake({ forge: 1, steps }, new TextEncoder().encode(input), { trust: "trusted" });

async function out(input: string, steps: unknown[]): Promise<string> {
  const r = await bake(input, steps);
  if (!r.ok) return `error ${r.error.code}`;
  if (r.output.kind === "str") return r.output.text;
  return r.output.kind === "bytes" ? (r.output.text ?? "") : r.output.kind;
}

type Row = readonly [value: string, expected: string];
interface Case {
  readonly op: string;
  /** The data, and the other parameters of the step. */
  readonly input: string;
  readonly params: Record<string, string>;
  readonly typed: string;
  readonly rows: readonly Row[];
  /** A text over the cap whose `str` result was the limit of its number. */
  readonly huge: string;
  /** A short value whose text starts with a number, to be padded past the cap. */
  readonly short: string;
  /** Data that is also a valid value, for a register of the raw input, and what the `str` parameter gave for it. */
  readonly raw: string;
  readonly rawResult: string;
  /** A JSON record, the path into it, and what the `str` parameter gave. */
  readonly paths: readonly (readonly [json: string, path: string, expected: string])[];
}

const ARITH_ROWS: readonly Row[] = [
  ["2[m]", "7[m]"],
  [" 2[m]", "7[m]"],
  ["2[m] ", "7[m]"],
  ["2[m]\n", "7[m]"],
  ["\r\n\t2[m]\r\n", "7[m]"],
  ["\u000b2[m]\f", "7[m]"],
  ["2[km]", "2005[m]"],
  ["1/2[m]", "11/2[m]"],
  ["4/2[m]", "7[m]"],
  ["1.5[m]", "6.5[m]"],
  ["2e3[mm]", "7.0[m]"],
  ["-2[m]", "3[m]"],
  ["(3+4i)[m]", "(8+4i)[m]"],
  [" (3+4i)[m] ", "(8+4i)[m]"],
  ["( 3+4i)[m]", "error E_COERCE"],
  ["(3+4i )[m]", "error E_COERCE"],
  ["(3+4i\n)[m]", "error E_COERCE"],
  ["( )[m]", "error E_COERCE"],
  ["(1+ )[m]", "error E_COERCE"],
  ["(\u000b1)[m]", "error E_COERCE"],
  ["2[ m ]", "7[m]"],
  ["2 [m]", "error E_COERCE"],
  ["2[m] x", "error E_COERCE"],
  ["2[s]", "error E_UNITS"],
  ["", "error E_COERCE"],
  [" ", "error E_COERCE"],
  ["\n", "error E_COERCE"],
  ["x", "error E_COERCE"],
  ["2", "error E_COERCE"],
  ["2 m", "error E_COERCE"],
  ["2[", "error E_COERCE"],
  ["2[]", "error E_COERCE"],
  ["2[zorp]", "error E_COERCE"],
  ["[m]", "error E_COERCE"],
  ["+2[m]", "error E_COERCE"],
  ["2.[m]", "error E_COERCE"],
  ["1/0[m]", "error E_COERCE"],
  ["1e999[m]", "error E_COERCE"],
  ["2[m^17]", "error E_LIMIT_VALUE"],
  ["2[degC]", "error E_TYPE"],
  ["2[m]\u00a0", "error E_COERCE"],
  ["\u00a02[m]", "error E_COERCE"],
];

const CASES: readonly Case[] = [
  {
    op: "quantity:arith",
    input: "5[m]",
    params: { op: "add", as: "exact" },
    typed: "b",
    rows: ARITH_ROWS,
    huge: `${"9".repeat(30_000)}[m]`,
    short: "2[m]",
    raw: "5[m]",
    rawResult: "10[m]",
    paths: [
      ['{"v": "2[m]"}', "v", "7[m]"],
      ['{"v": ["2[km]"]}', "v[0]", "2005[m]"],
      ['{"v": 2}', "v", "error E_COERCE"],
    ],
  },
];

const step = (c: Case, value: unknown) => ({
  kind: "op",
  op: c.op,
  params: { ...c.params, [c.typed]: value },
});

/** The step's value taken from a register that holds `value` as a `str`. */
const viaRegister = (c: Case, value: string) => [
  {
    kind: "register",
    name: "r",
    steps: [{ kind: "op", op: "text:replace", params: { find: c.input, replacement: value } }],
  },
  step(c, { ref: "r" }),
];

/** A register that holds a record or list read from `json`, while the data stays as it is. */
const fromJson = (c: Case, json: string) => ({
  kind: "register",
  name: "r",
  steps: [
    { kind: "op", op: "text:replace", params: { find: c.input, replacement: json } },
    { kind: "op", op: "value:from-json" },
  ],
});

describe.each(CASES)("$op $typed", (c) => {
  test("a typed value gives what the str value gave", async () => {
    const got: Row[] = [];
    for (const [value] of c.rows) got.push([value, await out(c.input, [step(c, value)])]);
    expect(got).toEqual(c.rows);
  });

  test("so does a str register", async () => {
    const rows = c.rows.filter(([value]) => value !== "" && value !== "\ud800");
    const got: Row[] = [];
    for (const [value] of rows) got.push([value, await out(c.input, viaRegister(c, value))]);
    expect(got).toEqual(rows);
  });

  test("over 4,096 code points a typed value is bad-param, and a register reaches the kind", async () => {
    // Leading zeros keep the number small, so the kind reads it.
    const long = `${"0".repeat(4097 - c.short.length)}${c.short}`;
    expect(long).toHaveLength(4097);
    const r = await bake(c.input, [step(c, long)]);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("E_RECIPE_INVALID");
    expect(r.error.issues?.map((i) => i.code)).toEqual(["bad-param"]);
    expect(await out(c.input, viaRegister(c, long))).toBe(await out(c.input, [step(c, c.short)]));
    // The kind's own limit, which was the answer before, still is through a register.
    expect(await out(c.input, viaRegister(c, c.huge))).toBe("error E_LIMIT_VALUE");
    expect(await out(c.input, [step(c, c.huge)])).toBe("error E_RECIPE_INVALID");
  });

  test("a register of the raw input gives what the str parameter gave", async () => {
    const steps = [{ kind: "register", name: "r", steps: [] }, step(c, { ref: "r" })];
    expect(await out(c.raw, steps)).toBe(c.rawResult);
  });

  test("a path into a record gives what the str parameter gave", async () => {
    for (const [json, path, expected] of c.paths) {
      const got = await out(c.input, [fromJson(c, json), step(c, { ref: "r", path })]);
      expect([json, got]).toEqual([json, expected]);
    }
  });

  test("a register of bytes that are not UTF-8 is E_COERCE at the step that reads it", async () => {
    const steps = [
      {
        kind: "register",
        name: "r",
        steps: [
          { kind: "op", op: "text:replace", params: { find: c.input, replacement: "ff" } },
          { kind: "op", op: "hex:decode" },
        ],
      },
      step(c, { ref: "r" }),
    ];
    const r = await bake(c.input, steps);
    expect(r.ok ? "ok" : [r.error.code, r.error.path]).toEqual(["E_COERCE", "/steps/1"]);
  });
});
