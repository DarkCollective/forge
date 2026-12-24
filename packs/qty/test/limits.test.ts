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
 * The limits of MATH.md sections 5.6 and 10 that belong to `qty`, at their boundaries. Limits already held elsewhere are
 * not repeated (U = src/kinds/unitlib/kind.test, the others in test/):
 *
 *   Limit                                        Test that holds it
 *   library text over 64 KiB (fromText)          U "a text over 64 KiB is E_LIMIT_VALUE before anything is read ..."
 *   a line of 1024 code units                    U "a line over 1024 code units is refused, a line of 1024 is read"
 *   4096 entries in a library                    U "4096 entries are read, 4097 are refused ..."
 *   64 sections                                  U "64 section headers are read, 65 are refused"
 *   4096 entries after a merge (the function)    U "more than 4096 entries after the merge is E_LIMIT_VALUE"
 *   a merge is charged                           unitlib.test "a merge is charged: a tight step limit stops a merge ..."
 *   symbol 32, digits 64, exponent 10^64,        U "limits (MATH.md section 10)", each at its edge
 *   unit exponent 16, 16 symbols, depth 8,
 *   factor 4096 bits, dimension exponent 127
 *   a result past the unit exponent 16           qty.test "results past the unit limits are E_LIMIT_VALUE"
 */
import { int, str } from "@forge/lang";
import type { Value } from "@forge/lang";
import { UNTRUSTED_LIMITS } from "@forge/worker";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { MAX_ENTRIES, MAX_TERMS, MAX_TEXT } from "../src/kinds/unitlib/limits.js";
import { parseUnitlib } from "../src/kinds/unitlib/parse.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
}, 60_000);

/** A library of `n` units `<prefix>0`, `<prefix>1`, ... each a length. */
const library = (prefix: string, n: number): string =>
  `[unit]\n${Array.from({ length: n }, (_, i) => `${prefix}${i} = 1[@L]\n`).join("")}`;

describe("the text of a unit library: 65536 code units", () => {
  const padded = (length: number): string => "[unit]\nzz = 1[@L]\n".padEnd(length, "\n");

  test("fromText: the largest text is read, one more is refused with its size", () => {
    expect(parseUnitlib(padded(MAX_TEXT)).units).toHaveLength(1);
    expect(() => parseUnitlib(padded(MAX_TEXT + 1))).toThrow(
      expect.objectContaining({
        code: "E_LIMIT_VALUE",
        detail: { limit: MAX_TEXT, value: MAX_TEXT + 1, what: "text" },
      }) as Error,
    );
  });

  test("a literal: the largest body compiles, one more fails at compile time", async () => {
    expect((await r.run(`unitlib"${padded(MAX_TEXT)}"`)).ok).toBe(true);
    const e = await r.fail(`unitlib"${padded(MAX_TEXT + 1)}"`);
    expect(e.error.code).toBe("E_SYNTAX");
    expect(e.steps).toBe(0);
  });
});

describe("merging libraries in an untrusted run", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const merge = async (a: string, b: string, limits = UNTRUSTED_LIMITS) =>
    r.rt.run("unitlib:parse swap unitlib:parse swap unitlib:merge", {
      stack: [str(a), str(b)] as Value[],
      limits,
    });

  test("4096 entries are merged, 4097 are refused, and the next run works", async () => {
    const half = MAX_ENTRIES / 2;
    expect((await merge(library("a", half), library("b", half))).ok).toBe(true);
    const over = await merge(library("a", half), library("b", half + 1));
    expect(!over.ok && over.error.code).toBe("E_LIMIT_VALUE");
    expect(!over.ok && over.error.detail).toMatchObject({ limit: MAX_ENTRIES, what: "entries" });
    expect(await r.text('1 "m" qty:make', undefined, UNTRUSTED_LIMITS)).toBe("qty:1[m]");
  });

  test("an abort during a merge ends the run with E_ABORTED, and the next run works", async () => {
    const flag = new Int32Array(1);
    const load = Atomics.load.bind(Atomics);
    let hits = 0;
    vi.spyOn(Atomics, "load").mockImplementation(((array: Int32Array, index: number) => {
      if (array !== flag) return load(array, index);
      // the flag reads as set at the first poll made by the charge of the merge
      if (!/\.charge \([\s\S]*prims\/unitlib\.ts/.test(new Error().stack ?? "")) return 0;
      hits++;
      return 1;
    }) as typeof Atomics.load);
    const res = await r.rt.run("unitlib:parse swap unitlib:parse swap unitlib:merge", {
      stack: [str(library("a", 2000)), str(library("b", 2000))] as Value[],
      abortFlag: flag,
    });
    expect(hits).toBe(1);
    expect(!res.ok && res.error.code).toBe("E_ABORTED");
    vi.restoreAllMocks();
    expect((await merge(library("a", 2), library("b", 2))).ok).toBe(true);
  });
});

describe("the unit record of a result: 16 different symbols", () => {
  const symbols = "m s kg A K mol cd rad sr Hz N Pa J W C V F".split(" ");
  const product = (n: number): string =>
    symbols
      .slice(1, n)
      .reduce((src, s) => `${src} 1 "${s}" qty:make *`, `1 "${symbols[0]}" qty:make`);

  test("a product of 16 symbols is made, a 17th is refused", async () => {
    expect((await r.run(product(MAX_TERMS))).ok).toBe(true);
    const e = await r.fail(product(MAX_TERMS + 1));
    expect(e.error.code).toBe("E_LIMIT_VALUE");
    expect(e.error.detail).toMatchObject({ limit: MAX_TERMS, value: MAX_TERMS + 1 });
  });
});

describe("integer growth in an untrusted run: maxIntBits 16384", () => {
  test("a quantity of 16384 bits is made, one bit more is refused", async () => {
    const bits = UNTRUSTED_LIMITS.maxIntBits ?? 0;
    const src = 'dup + "m" qty:make';
    const at = (k: number) =>
      r.rt.run(src, { stack: [int(2n ** BigInt(k))], limits: UNTRUSTED_LIMITS });
    expect((await at(bits - 2)).ok).toBe(true);
    const made = await r.rt.run('"m" qty:make dup +', {
      stack: [int(2n ** BigInt(bits - 1))],
      limits: UNTRUSTED_LIMITS,
    });
    expect(!made.ok && made.error.code).toBe("E_LIMIT_VALUE");
    expect(!made.ok && made.error.detail).toMatchObject({ limit: bits, value: bits + 1 });
  });
});
