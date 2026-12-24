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
 * The limits of MATH.md section 10 that belong to `symbolic`, at their boundaries, and the hostile cases run through the
 * worker core as an untrusted pipeline. Limits already held elsewhere are not repeated:
 *
 *   Limit of section 10                          Test that holds it (test/)
 *   text of 65536 code units (fromText, parse)   grammar.test "text: 65536 code units are read, 65537 are E_LIMIT_VALUE ..."
 *   library text, line, sections, entries,       symlib.test "text: exactly 65536 ...", "a line: 1024 ...", "entries: 4096 ...",
 *   pattern variables                            "sections: 64 are read ...", "pattern variables of a rule: 32 ..."
 *   merged library: 64 sections, 4096 entries    symlib.test "limits: more than 64 sections or 4096 entries in the result ..."
 *   20000 nodes, 10000 untrusted                 grammar.test "nodes: ...", words.test (sym:parse, trusted and untrusted;
 *                                                "a literal cannot see the limits of the run ...")
 *   depth 500                                    grammar.test (nesting, chains, parentheses at MAX_DEPTH and one more)
 *   exponent 1000 in a parsed power              grammar.test (x^1000 is read; x^1001 and x^-1001 are refused)
 *   power of a sum: exponent 64                  simplify.test "the exponent 64 is expanded, 65 is refused ..."
 *   name of 64 code points                       grammar.test "names: 64 code points are read, 65 are E_LIMIT_VALUE"
 *   256 bindings in a text                       grammar.test "bad bindings are E_COERCE ..., too many"
 *   256 matches                                  rules.test "at the edge: exactly MAX_MATCHES matches is returned whole ..."
 *   polynomial degree 256                        poly.test "the degree cap is 256 and an expansion over 5000 products ..."
 *   cycles; window of 64                         rules.test "a cycle of period 64 is found; a cycle of period 65 is not ..."
 *   every match attempt is charged               symlib.test "the budget: a heavy match runs out of steps ..."
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, UNTRUSTED_LIMITS } from "@forge/worker";
import type { Baker, BakeOptions } from "@forge/worker";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { checkShape } from "../src/kinds/sym/shape.js";
import {
  MAX_BINDINGS,
  MAX_ENTRIES,
  MAX_EXPAND_DEPTH,
  MAX_EXPAND_TERMS,
  MAX_LAYOUT_WIDTH,
  MAX_PARAMS,
  MAX_POW_EXPONENT,
  MAX_REWRITE_PASSES,
  MAX_TEXT,
  MIN_LAYOUT_WIDTH,
} from "../src/kernel/types.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
let baker: Baker;

function entry(pack: string, load: WorkerPackEntry["load"]): WorkerPackEntry {
  const path = fileURLToPath(new URL(`../../${pack}/manifest.json`, import.meta.url));
  const m = JSON.parse(readFileSync(path, "utf8")) as PackManifest;
  return {
    requires: m.requires.packs ?? [],
    vocabularies: m.vocabularies.map((v) => v.name),
    kinds: (m.kinds ?? []).map((k) => k.name),
    effects: [],
    conversions: m.conversions ?? [],
    load,
  };
}

beforeAll(async () => {
  r = await makeRunner();
  const loader = createPackLoader({
    core: createNodeProvider(fileURLToPath(new URL("../../../packages/ops", import.meta.url))),
    packs: {
      math: entry("math", () => import("@forge/pack-math/worker")),
      qty: entry("qty", () => import("@forge/pack-qty/worker")),
      symbolic: entry("symbolic", () => import("../src/worker.js")),
    },
  });
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math", "qty", "symbolic"] });
}, 60_000);

afterAll(async () => {
  await baker?.dispose();
});

const names = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const sum = (prefix: string, n: number): string => names(prefix, n).join("+");
const UNTRUSTED = UNTRUSTED_LIMITS;

describe("expansion: 5000 terms", () => {
  test("a product of exactly 5000 terms is expanded, one of 5001 is refused", async () => {
    expect((await r.run(`sym"(${sum("a", 50)})*(${sum("b", 100)})" sym:expand`)).ok).toBe(true);
    const e = await r.fail(`sym"(${sum("a", 3)})*(${sum("b", 1667)})" sym:expand`);
    expect(e.error.code).toBe("E_LIMIT_VALUE");
    expect(e.error.detail).toMatchObject({
      limit: MAX_EXPAND_TERMS,
      value: MAX_EXPAND_TERMS + 1,
      what: "terms to expand",
    });
  });

  test("a power made by a word has the same exponent cap of 1000", async () => {
    expect((await r.run(`"x" sym:var ${MAX_POW_EXPONENT} pow`)).ok).toBe(true);
    const e = await r.fail(`"x" sym:var ${MAX_POW_EXPONENT + 1} pow`);
    expect(e.error.detail).toMatchObject({
      limit: MAX_POW_EXPONENT,
      value: MAX_POW_EXPONENT + 1,
      what: "exponent",
    });
  });
});

describe("texts and literals: 65536 code units", () => {
  test.each([
    ["sym", "x"],
    ["symlib", "[r]\nx -> y"],
  ])(
    "a %s literal of the largest size compiles, one more fails at compile time",
    async (tag, body) => {
      const at = (n: number): string =>
        tag === "sym" ? body.padStart(n) : `${body}\n`.padEnd(n, "\n");
      expect((await r.run(`${tag}"${at(MAX_TEXT)}"`)).ok).toBe(true);
      const e = await r.fail(`${tag}"${at(MAX_TEXT + 1)}"`);
      expect(e.error.code).toBe("E_SYNTAX");
      expect(e.steps).toBe(0);
    },
  );

  test("the shape check of the parameter helper stops at the same length as the parser", () => {
    expect(checkShape("x+".padStart(MAX_TEXT)).ok).toBe(false);
    expect(checkShape("x+".padStart(MAX_TEXT + 1)).ok).toBe(true); // left to the parser, which names the length
  });
});

describe("functions and environments", () => {
  const params = (n: number): string =>
    names("p", n)
      .map((p) => `"${p}"`)
      .join(" ");

  test("16 parameters are taken, 17 are refused", async () => {
    const def = (n: number): string => `{ } >record "f" { ${params(n)} } 1 sym:define`;
    expect((await r.run(def(MAX_PARAMS))).ok).toBe(true);
    const e = await r.fail(def(MAX_PARAMS + 1));
    expect(e.error.code).toBe("E_LIMIT_VALUE");
    expect(e.error.detail).toMatchObject({
      limit: MAX_PARAMS,
      value: MAX_PARAMS + 1,
      what: "parameters",
    });
  });

  const env = (n: number): string =>
    `{ ${names("v", n)
      .map((v) => `{ "${v}" 1 }`)
      .join(" ")} } >record`;

  test.each(["sym:eval", "sym:where"])(
    "%s takes an environment of 256 bindings and refuses 257",
    async (word) => {
      expect((await r.run(`sym"v0" ${env(MAX_BINDINGS)} ${word}`)).ok).toBe(true);
      const e = await r.fail(`sym"v0" ${env(MAX_BINDINGS + 1)} ${word}`);
      expect(e.error.detail).toMatchObject({
        limit: MAX_BINDINGS,
        value: MAX_BINDINGS + 1,
        what: "bindings",
      });
    },
  );

  test("sym:define does not make a 257th binding", async () => {
    expect((await r.run(`${env(MAX_BINDINGS - 1)} "g" { "a" } sym"a" sym:define`)).ok).toBe(true);
    const e = await r.fail(`${env(MAX_BINDINGS)} "g" { "a" } sym"a" sym:define`);
    expect(e.error.detail).toMatchObject({ limit: MAX_BINDINGS, what: "bindings" });
  });

  /** f0 calls f1, which calls f2, and so on: `n` expansions, one inside the other. */
  const chain = (n: number): string => {
    const defs = names("f", n).map(
      (f, i) => `"${f}" { "a" } sym"${i === n - 1 ? "a" : `f${i + 1}(a)`}" sym:define`,
    );
    return `sym"f0(1)" { } >record ${defs.join(" ")} sym:eval`;
  };

  test("100 expansions inside one another are made, 101 are not (also in an untrusted run)", async () => {
    for (const limits of [undefined, UNTRUSTED]) {
      expect(await r.text(chain(MAX_EXPAND_DEPTH), undefined, limits)).toBe("int:1");
      const e = await r.fail(chain(MAX_EXPAND_DEPTH + 1), undefined, limits);
      expect(e.error.code).toBe("E_LIMIT_STEPS");
      expect(e.error.detail).toMatchObject({ where: "sym", limit: MAX_EXPAND_DEPTH });
    }
  });

  test("a recursive user function stops in an untrusted run, and the next run works", async () => {
    const e = await r.fail(
      `sym"f(1)" { } >record "f" { "a" } sym"f(a)+f(a)" sym:define sym:eval`,
      undefined,
      UNTRUSTED,
    );
    expect(e.error.code).toBe("E_LIMIT_STEPS");
    expect(await r.text('sym"x+x" sym:simplify', undefined, UNTRUSTED)).toBe("sym:2*x");
  });
});

describe("rule loops: 1000 passes", () => {
  /** k0 to k<n>, one rule a step: n passes that change the expression, and one that finds nothing more. */
  const steps = (n: number): string =>
    `sym"k0" symlib"[r]\n${names("k", n)
      .map((k, i) => `${k} -> k${i + 1}`)
      .join("\n")}" "r" symlib:rewrite`;

  test("a rewrite that settles on the 1000th pass is done, one that needs a 1001st is not", async () => {
    const limits = UNTRUSTED;
    expect(await r.text(steps(MAX_REWRITE_PASSES - 1), undefined, limits)).toBe(
      `sym:k${MAX_REWRITE_PASSES - 1}`,
    );
    const e = await r.fail(steps(MAX_REWRITE_PASSES), undefined, limits);
    expect(e.error.code).toBe("E_LIMIT_STEPS");
    expect(e.error.detail).toMatchObject({ where: "sym", limit: MAX_REWRITE_PASSES });
  });
});

describe("library merges and integers in an untrusted run", () => {
  test("a merge is charged", async () => {
    const e = await r.fail("symlib:base symlib:base symlib:merge", undefined, { maxSteps: 50 });
    expect(e.error.code).toBe("E_LIMIT_STEPS");
  });

  test("arithmetic inside an expression is held to 16384 bits", async () => {
    const bits = UNTRUSTED.maxIntBits ?? 0;
    const make = (k: number): string => `rat"2" ${k} pow "x" sym:var * 2 *`;
    expect((await r.run(make(bits - 2), undefined, UNTRUSTED)).ok).toBe(true);
    const e = await r.fail(make(bits - 1), undefined, UNTRUSTED);
    expect(e.error.code).toBe("E_LIMIT_VALUE");
    expect(e.error.detail).toMatchObject({ limit: bits, value: bits + 1 });
  });
});

// ---------------------------------------------------------------------------------------------
// Through the worker core, untrusted
// ---------------------------------------------------------------------------------------------

type Params = Record<string, unknown>;

describe("through the worker core, untrusted", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const bake = (op: string, input: string, params: Params = {}, o: BakeOptions = {}) =>
    baker.bake(
      { forge: 1, steps: [{ kind: "op", op, params }] },
      new TextEncoder().encode(input),
      o,
    );

  async function stillWorks(): Promise<void> {
    const res = await bake("algebra:simplify", "x+x");
    expect(res.ok && res.output.kind === "str" && res.output.text).toBe("2*x");
  }

  /** The run ends in the given error, well inside its deadline, and the next run works. */
  async function ends(
    op: string,
    input: string,
    params: Params,
    code: string,
    detail: Record<string, unknown>,
  ): Promise<void> {
    const res = await bake(op, input, params);
    expect(res.ok ? "ok" : res.error.code).toBe(code);
    expect(!res.ok && res.error.detail).toMatchObject(detail);
    expect(res.stats.elapsedMs).toBeLessThan(UNTRUSTED.maxMillis ?? 0);
    await stillWorks();
  }

  test("(x+1)^500 expanded", async () => {
    const res = await bake("algebra:expand", "(x+1)^500");
    expect(!res.ok && res.error.message).toBe(
      "cannot expand a sum to the power 500: the limit is 64",
    );
    await ends("algebra:expand", "(x+1)^500", {}, "E_LIMIT_VALUE", { limit: 64, value: 500 });
  });

  test("2^(2^40) is refused before it is computed", async () => {
    await ends("algebra:expand", "2^(2^40)", {}, "E_LIMIT_VALUE", {
      limit: MAX_POW_EXPONENT,
      value: 2 ** 40,
      what: "exponent",
    });
  });

  test("a rewrite rule that cycles", async () => {
    await ends("algebra:rewrite", "x", { rules: "[simplify]\nx -> y\ny -> x" }, "E_RANGE", {
      reason: "cycle",
      cycle: ["x", "y"],
    });
  });

  test("a rewrite rule that loops, growing its expression", async () => {
    await ends("algebra:rewrite", "x", { rules: "[simplify]\nx -> f(x)" }, "E_LIMIT_VALUE", {
      what: "levels of nesting",
    });
  });

  test("a pattern with exponential matching", async () => {
    await ends(
      "algebra:rewrite",
      sum("t", 40),
      { rules: "[simplify]\n?a+?b+?c -> 0 if lt(1, 0)" },
      "E_LIMIT_STEPS",
      { where: "sym" },
    );
  });

  test("a library merge over the limit of entries", async () => {
    const run = await r.run("symlib:base");
    if (!run.ok) throw new Error(run.error.message);
    const base = (run.stack[0] as unknown as { v: { entries: number } }).v.entries;
    // two characters of a name in base 36 keep 4096 rules under the 65536 code units of the text
    const rules = (n: number): string =>
      `[own]\n${Array.from({ length: n }, (_, i) => `k${i.toString(36)}->1`).join("\n")}`;
    const room = MAX_ENTRIES - base;
    const params = (n: number): Params => ({ rules: rules(n), section: "own", "with-base": true });
    expect((await bake("algebra:rewrite", "x", params(room))).ok).toBe(true);
    await ends("algebra:rewrite", "x", params(room + 1), "E_LIMIT_VALUE", {
      limit: MAX_ENTRIES,
      what: "entries",
    });
  });

  test("the range of algebra:pretty's width is the range of the layout", async () => {
    for (const width of [MIN_LAYOUT_WIDTH, MAX_LAYOUT_WIDTH]) {
      expect((await bake("algebra:pretty", "x", { width })).ok).toBe(true);
    }
    for (const width of [MIN_LAYOUT_WIDTH - 1, MAX_LAYOUT_WIDTH + 1]) {
      const res = await bake("algebra:pretty", "x", { width });
      expect(res.ok).toBe(false);
    }
  });

  /**
   * An abort that arrives while a primitive is running. The shared flag is read by `charge` every 1024 units; it is made
   * to read as set half way through the reads that happen inside the named code, so the run stops at the same place on
   * every machine.
   */
  async function abortInside(op: string, input: string, params: Params, where: RegExp) {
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
    const full = await bake(op, input, params, { abortFlag: flag });
    const total = polls;
    [polls, after] = [0, Math.ceil(total / 2)];
    const cut = await bake(op, input, params, { abortFlag: flag });
    Error.stackTraceLimit = depth;
    return { full, total, cut };
  }

  test.each<[string, string, string, Params, RegExp]>([
    ["expanding", "algebra:expand", "(a+b+c+d)^14", {}, /simplify\.ts/],
    ["simplifying", "algebra:simplify", sum("x", 3000), {}, /simplify\.ts/],
    ["collecting", "algebra:collect", sum("x", 3000), {}, /algprims\.ts|simplify\.ts|canon\.ts/],
    ["parsing", "algebra:show", sum("x", 3000), {}, /parse\.ts/],
    ["evaluating", "algebra:eval", sum("x", 3000), { bindings: "x0=1" }, /eval\.ts/],
    ["drawing", "algebra:pretty", sum("x", 2000), {}, /layout\.ts/],
    [
      "matching",
      "algebra:rewrite",
      sum("t", 10),
      { rules: "[simplify]\n?a+?b+?c -> 0 if lt(1, 0)" },
      /rules\.ts/,
    ],
  ])("an abort while %s ends the run with E_ABORTED", async (_what, op, input, params, where) => {
    const { full, total, cut } = await abortInside(op, input, params, where);
    expect(full.ok ? "ok" : full.error.message).toBe("ok");
    expect(total).toBeGreaterThan(0);
    expect(cut.ok ? "ok" : cut.error.code).toBe("E_ABORTED");
    expect(cut.stats.vmSteps).toBeLessThan(full.stats.vmSteps);
    vi.restoreAllMocks();
    await stillWorks();
  });
});
