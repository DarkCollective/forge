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
 * result or error code. The expected values were recorded from the ops as they were with `str` parameters. The known
 * differences are at the end: the 4,096 code point cap of a typed parameter, and a register that holds bytes.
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
      load: () => import("../src/worker.js"),
    },
  },
});

let baker: Baker;
beforeAll(async () => {
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math"] });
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
  /** Data that is also a valid value, for a register of the raw input. */
  readonly raw: string;
}

const COMPLEX_ROWS: readonly Row[] = [
  ["1-2i", "4+2i"],
  [" 1-2i", "4+2i"],
  ["1-2i ", "4+2i"],
  ["1-2i\n", "4+2i"],
  ["\r\n\t1-2i\r\n", "4+2i"],
  ["\u000b1-2i\f", "4+2i"],
  ["2", "5+4i"],
  ["-7", "-4+4i"],
  ["1/2", "7/2+4i"],
  ["4/2", "5+4i"],
  ["1.5", "4.5+4.0i"],
  ["2e3", "2003.0+4.0i"],
  ["-0.5e-2i", "3.0+3.995i"],
  ["i", "3+5i"],
  ["-i", "3+3i"],
  ["2i", "3+6i"],
  ["1/2-3/4i", "7/2+13/4i"],
  ["1.5+2i", "4.5+6.0i"],
  ["3+0i", "6+4i"],
  ["", "error E_COERCE"],
  [" ", "error E_COERCE"],
  ["\n", "error E_COERCE"],
  ["x", "error E_COERCE"],
  ["1 + 2i", "error E_COERCE"],
  ["+1", "error E_COERCE"],
  ["2+", "error E_COERCE"],
  ["4i+3", "error E_COERCE"],
  ["1/0", "error E_COERCE"],
  ["1e999", "error E_COERCE"],
  ["1\u00a0", "error E_COERCE"],
  ["\u00a01", "error E_COERCE"],
  ["1\u2028", "error E_COERCE"],
  ["[1]", "error E_COERCE"],
  ["1,5", "error E_COERCE"],
  ["0x1", "error E_COERCE"],
  ["1_000", "error E_COERCE"],
  ["\u0000", "error E_COERCE"],
  ["\ud800", "error E_RECIPE_INVALID"],
];

const RECT_ROWS: readonly Row[] = [
  ["0", "5"],
  [" 0", "5"],
  ["0 ", "5"],
  ["0\n", "5"],
  ["\t0\r\n", "5"],
  ["\u000b0\f", "5"],
  ["1", "error E_RANGE"],
  ["1/2", "error E_RANGE"],
  ["1.5", "0.35368600833851455+4.987474933020272i"],
  ["2e0", "-2.080734182735712+4.546487134128409i"],
  ["i", "error E_TYPE"],
  ["3+4i", "error E_TYPE"],
  ["", "error E_COERCE"],
  [" ", "error E_COERCE"],
  ["x", "error E_COERCE"],
  ["1 0", "error E_COERCE"],
  ["+0", "error E_COERCE"],
  ["0-", "error E_COERCE"],
  ["1/0", "error E_COERCE"],
  ["1e999", "error E_COERCE"],
  ["0\u00a0", "error E_COERCE"],
  ["[0]", "error E_COERCE"],
];

const CASES: readonly Case[] = [
  {
    op: "calc:complex",
    input: "3+4i",
    params: { op: "add" },
    typed: "b",
    rows: COMPLEX_ROWS,
    huge: "9".repeat(20_000),
    short: "2",
    raw: "1-2i",
  },
  {
    op: "calc:rect",
    input: "5",
    params: {},
    typed: "theta",
    rows: RECT_ROWS,
    huge: "9".repeat(20_000),
    short: "0",
    raw: "0",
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

  test("over 4,096 code points a typed value is bad-param, and a str register reaches the kind", async () => {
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

  test("a register of bytes is E_TYPE: a str parameter used to read it as UTF-8", async () => {
    const steps = [{ kind: "register", name: "r", steps: [] }, step(c, { ref: "r" })];
    expect(await out(c.raw, steps)).toBe("error E_TYPE");
  });
});
