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
 * The limits of MATH.md section 10 that belong to `math`, at their boundaries, and the hostile cases run through the
 * worker core as an untrusted pipeline. Limits already held elsewhere are not repeated:
 *
 *   Limit of section 10                          Test that holds it (test/)
 *   64 by 64 = 4096 cells allowed, more refused   matrix.test "a 64x64 matrix (4096 cells) is allowed; one cell more ..."
 *   257 rows or columns refused                   matrix.test "more than 256 per side is E_LIMIT_VALUE"
 *   256 rows accepted, 257 not                    hostile.test "a matrix of 256 rows of 1 cell is accepted, 257 are not ..."
 *   which runs are held to 1024 cells             hostile.test "the heuristic: any maxValueBytes below the default ..."
 *   an untrusted literal over 1024 cells          hostile.test "today the literal is accepted and the first method refuses it"
 *   det and inv are charged (E_LIMIT_STEPS)       hostile.test "maxSteps: E_LIMIT_STEPS at the same step on every run ...",
 *                                                 linalg.test "a large elimination stops at maxSteps ... det, inv and solve"
 *   maxIntBits 65536 (trusted), at the edge       hostile.test "the bit cap is exact: 2^65535 ...", "rat pow: a power ..."
 *   a huge exponent is refused before computing   hostile.test "huge exponents are refused before they are computed ..."
 *   ctx.generic depth 32 (E_LIMIT_RETURN)         tower.test "a deliberate chain of toy dispatches is fine at 32 levels ..."
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest } from "@forge/packs";
import { int, ext } from "@forge/lang";
import type { ForgeRuntime, Value } from "@forge/lang";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, UNTRUSTED_LIMITS } from "@forge/worker";
import type { Baker, BakeOptions } from "@forge/worker";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import {
  MAX_CELLS,
  MAX_CELLS_UNTRUSTED,
  MAX_SIDE,
  MAX_TEXT,
  matrixPayload,
  parseMatrix,
} from "../src/kinds/matrix/payload.js";
import { isMatrixView } from "../src/page/matrix-view.js";
import { loadMathRuntime, stackText } from "./helpers/runtime.js";

let rt: ForgeRuntime;
let baker: Baker;

beforeAll(async () => {
  rt = await loadMathRuntime();
  const manifest = JSON.parse(
    readFileSync(fileURLToPath(new URL("../manifest.json", import.meta.url)), "utf8"),
  ) as PackManifest;
  const loader = createPackLoader({
    core: createNodeProvider(fileURLToPath(new URL("../../../packages/ops", import.meta.url))),
    packs: {
      math: {
        requires: [],
        vocabularies: manifest.vocabularies.map((v) => v.name),
        kinds: (manifest.kinds ?? []).map((k) => k.name),
        effects: [],
        conversions: manifest.conversions ?? [],
        load: () => import("../src/worker.js"),
      },
    },
  });
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math"] });
}, 60_000);

afterAll(async () => {
  await baker?.dispose();
});

const list = (rows: number, cols: number): string =>
  `0 ${rows} range [ drop 0 ${cols} range [ drop 1 ] map ] map matrix:from-list`;
const text = (rows: number, cols: number, entry: (i: number, j: number) => string): string =>
  "[" +
  Array.from(
    { length: rows },
    (_, i) => "[" + Array.from({ length: cols }, (_, j) => entry(i, j)).join(",") + "]",
  ).join(",") +
  "]";

const thrown = (f: () => unknown): unknown => {
  try {
    f();
  } catch (e) {
    return e;
  }
  return undefined;
};

describe("cells and sides at the edge", () => {
  test("4096 cells are built, 4097 are refused (trusted)", async () => {
    expect((await rt.run(list(16, MAX_SIDE))).ok).toBe(true);
    const r = await rt.run(list(17, 241)); // 4097 = 17 * 241
    expect(!r.ok && r.error.code).toBe("E_LIMIT_VALUE");
    expect(!r.ok && r.error.detail).toMatchObject({
      limit: MAX_CELLS,
      value: MAX_CELLS + 1,
      what: "cells",
    });
  });

  test("1024 cells are built, 1025 are refused (untrusted)", async () => {
    const limits = UNTRUSTED_LIMITS;
    expect((await rt.run(list(4, 256), { limits })).ok).toBe(true);
    const r = await rt.run(list(5, 205), { limits }); // 1025 = 5 * 205
    expect(!r.ok && r.error.code).toBe("E_LIMIT_VALUE");
    expect(!r.ok && r.error.detail).toMatchObject({
      limit: MAX_CELLS_UNTRUSTED,
      value: MAX_CELLS_UNTRUSTED + 1,
      what: "cells",
    });
  });

  test("256 columns are built, 257 are refused", async () => {
    expect((await rt.run(list(1, MAX_SIDE))).ok).toBe(true);
    const r = await rt.run(list(1, MAX_SIDE + 1));
    expect(!r.ok && r.error.detail).toMatchObject({
      limit: MAX_SIDE,
      value: MAX_SIDE + 1,
      what: "columns",
    });
  });

  test("the range of matrix:identity ends at the side cap", async () => {
    const at = await rt.run(`${MAX_SIDE} matrix:identity`); // in range: it is the cell cap that refuses
    expect(!at.ok && at.error.detail).toMatchObject({ what: "cells" });
    const over = await rt.run(`${MAX_SIDE + 1} matrix:identity`);
    expect(!over.ok && over.error.code).toBe("E_PARAM_INVALID");
  });

  test("the grid viewer of the page draws the same shapes as the kind allows", () => {
    const view = (rows: number, cols: number): unknown => ({
      rows,
      cols,
      vector: false,
      exact: true,
      cells: [],
      cut: false,
    });
    expect(isMatrixView(view(MAX_SIDE, MAX_CELLS / MAX_SIDE))).toBe(true);
    expect(isMatrixView(view(MAX_SIDE + 1, 1))).toBe(false);
    expect(isMatrixView(view(1, MAX_SIDE + 1))).toBe(false);
    expect(isMatrixView(view(17, 241))).toBe(false);
  });
});

describe("the text of a matrix: 65536 code units", () => {
  const padded = (length: number): string => "[[1]]".padEnd(length, " ");

  test("fromText: the largest text is read, one more is refused with its size", () => {
    expect(parseMatrix(padded(MAX_TEXT)).cells).toHaveLength(1);
    expect(thrown(() => parseMatrix(padded(MAX_TEXT + 1)))).toMatchObject({
      code: "E_LIMIT_VALUE",
      detail: { limit: MAX_TEXT, value: MAX_TEXT + 1, what: "text" },
    });
  });

  test("a literal: the largest body compiles, one more fails at compile time", async () => {
    expect((await rt.run(`matrix"${padded(MAX_TEXT)}"`)).ok).toBe(true);
    const r = await rt.run(`matrix"${padded(MAX_TEXT + 1)}"`);
    expect(!r.ok && r.error.code).toBe("E_SYNTAX");
    expect(r.steps).toBe(0);
  });
});

describe("integer growth in an untrusted run: maxIntBits 16384", () => {
  const bits = UNTRUSTED_LIMITS.maxIntBits ?? 0;
  const over = { limit: bits, value: bits + 1 };

  test.each([
    ["a rat numerator", (k: number) => `rat"2" ${k} pow`],
    ["a rat denominator", (k: number) => `rat"1/2" ${k} pow`],
    ["a cplx part", (k: number) => `cplx"2i" ${k} pow`],
  ])("%s of 16384 bits is made, one bit more is refused", async (_what, src) => {
    const limits = UNTRUSTED_LIMITS;
    expect((await rt.run(src(bits - 1), { limits })).ok).toBe(true);
    const r = await rt.run(src(bits), { limits });
    expect(!r.ok && r.error.code).toBe("E_LIMIT_VALUE");
    expect(!r.ok && r.error.detail).toMatchObject(over);
  });

  test("a matrix cell of 16384 bits is made, one bit more is refused", async () => {
    const cell = (k: number): Value =>
      ext("matrix", matrixPayload(1, 1, false, [int(2n ** BigInt(k))]));
    const limits = UNTRUSTED_LIMITS;
    expect(stackText(await rt.run("2 *", { stack: [cell(bits - 2)], limits }))).toMatch(/^matrix:/);
    const r = await rt.run("2 *", { stack: [cell(bits - 1)], limits });
    expect(!r.ok && r.error.detail).toMatchObject(over);
  });
});

// ---------------------------------------------------------------------------------------------
// Through the worker core, untrusted
// ---------------------------------------------------------------------------------------------

describe("through the worker core, untrusted", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const bake = (op: string, input: string, o: BakeOptions = {}) =>
    baker.bake({ forge: 1, steps: [{ kind: "op", op }] }, new TextEncoder().encode(input), o);

  /** The next run on the same core is an ordinary success. */
  async function stillWorks(): Promise<void> {
    const r = await bake("calc:det", "[[1, 2], [3, 4]]");
    expect(r.ok && r.output.kind === "str" && r.output.text).toBe("-2");
  }

  /** Entries with about `digits` digits each side of the fraction, so that elimination grows them fast. */
  const rationals = (n: number, digits: number): string =>
    text(n, n, (i, j) => {
      const d = (k: number): string => String(k).padStart(digits, "7").slice(-digits);
      return `${d(i * 131 + j * 17 + 1)}/${d(i * 19 + j * 113 + 3)}`;
    });

  test.each(["calc:det", "calc:inverse"])(
    "%s of a 64 by 64 matrix of large rationals is refused by the cell cap",
    async (op) => {
      const input = rationals(64, 5);
      expect(input.length).toBeLessThan(MAX_TEXT);
      const r = await bake(op, input); // reading the text is charged, then the cap refuses the matrix
      expect(!r.ok && r.error.code).toBe("E_LIMIT_VALUE");
      expect(!r.ok && r.error.detail).toMatchObject({ limit: MAX_CELLS_UNTRUSTED, what: "cells" });
      await stillWorks();
    },
  );

  test.each(["calc:det", "calc:inverse"])(
    "%s of a 32 by 32 matrix of large rationals stops in the elimination at a small step budget",
    async (op) => {
      const input = rationals(32, 8);
      expect(input.length).toBeLessThan(MAX_TEXT);
      // enough to read and write the matrix (the transpose does both), far too little to eliminate
      expect((await bake("calc:transpose", input, { limits: { maxSteps: 600_000 } })).ok).toBe(
        true,
      );
      const r = await bake(op, input, { limits: { maxSteps: 600_000 } });
      expect(!r.ok && r.error.code).toBe("E_LIMIT_STEPS");
      expect(!r.ok && r.error.detail).toMatchObject({ limit: 600_000 });
      expect(r.stats.elapsedMs).toBeLessThan(UNTRUSTED_LIMITS.maxMillis ?? 0);
      await stillWorks();
    },
  );

  /**
   * An abort that arrives while a primitive is running. The shared flag is read by `charge` every 1024 units; it is made
   * to read as set half way through the reads that happen inside the named code, so the run stops at the same place on
   * every machine.
   */
  async function abortInside(op: string, input: string, where: RegExp) {
    const flag = new Int32Array(1);
    const load = Atomics.load.bind(Atomics);
    let after = Infinity;
    let polls = 0;
    const depth = Error.stackTraceLimit;
    Error.stackTraceLimit = 60;
    vi.spyOn(Atomics, "load").mockImplementation(((array: Int32Array, index: number) => {
      if (array !== flag) return load(array, index);
      const stack = new Error().stack ?? "";
      if (!/\.charge \(/.test(stack) || !where.test(stack)) return 0;
      return ++polls < after ? 0 : 1;
    }) as typeof Atomics.load);
    const full = await bake(op, input, { abortFlag: flag });
    const total = polls;
    [polls, after] = [0, Math.ceil(total / 2)];
    const cut = await bake(op, input, { abortFlag: flag });
    Error.stackTraceLimit = depth;
    return { full, total, cut };
  }

  test.each([
    ["calc:det", rationals(12, 8), /linalg/],
    ["calc:inverse", rationals(8, 8), /linalg/],
  ])("an abort during %s ends the run with E_ABORTED", async (op, input, where) => {
    const { full, total, cut } = await abortInside(op, input, where);
    expect(full.ok).toBe(true);
    expect(total).toBeGreaterThan(0);
    expect(!cut.ok && cut.error.code).toBe("E_ABORTED");
    expect(cut.stats.vmSteps).toBeLessThan(full.stats.vmSteps);
    vi.restoreAllMocks();
    await stillWorks();
  });
});
