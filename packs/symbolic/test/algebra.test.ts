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
 * The public ops of the symbolic pack, `algebra:*` (MATH.md section 6.3, M4.7), through the real pack loader and baker core:
 *
 *  - the vectors of `vocab/algebra.test.json` pass, and every op has a success vector and an error vector. A vector has no
 *    field for pipeline options, so the options (math.mode, math.angle) are tested here, end to end through a pipeline with
 *    `options` (RECIPES.md Appendix E);
 *  - an independent oracle (a small reader and exact rational arithmetic on bigints, written here and sharing nothing with
 *    the pack) evaluates random polynomial expressions: `eval` and `where` must agree with it exactly, and the output of
 *    `simplify`, `collect` and `expand` must have the same value as the input at many random points;
 *  - the offsets and reasons of the errors, which a vector cannot carry; the layout invariants of `pretty`.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, runOpVectors } from "@forge/worker";
import type { Baker, BakeResult, OpTestVector } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);
const readManifest = (dir: string): PackManifest =>
  JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) as PackManifest;
const entryOf = (dir: string, load: WorkerPackEntry["load"]): WorkerPackEntry => {
  const m = readManifest(dir);
  return {
    requires: m.requires.packs ?? [],
    vocabularies: m.vocabularies.map((v) => v.name),
    kinds: (m.kinds ?? []).map((k) => k.name),
    effects: [],
    ...(m.conversions === undefined ? {} : { conversions: m.conversions }),
    load,
  };
};
const loader = createPackLoader({
  core: createNodeProvider(coreRoot),
  packs: {
    math: entryOf(`${root}/../math`, () => import("@forge/pack-math/worker")),
    qty: entryOf(`${root}/../qty`, () => import("@forge/pack-qty/worker")),
    symbolic: entryOf(root, () => import("../src/worker.js")),
  },
});

type Options = Readonly<Record<string, string | number | boolean>>;
type Params = Record<string, string | number | boolean>;
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

let baker: Baker;
beforeAll(async () => {
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math", "qty", "symbolic"] });
}, 60_000);
afterAll(async () => {
  await baker.dispose();
});

/** One `algebra` op as a one-step pipeline over the input, with the pipeline options of the run. */
async function bake(
  op: string,
  input: string,
  params: Params = {},
  options?: Options,
): Promise<BakeResult> {
  const recipe = {
    forge: 1,
    ...(options === undefined ? {} : { options }),
    steps: [{ kind: "op", op: `algebra:${op}`, params }],
  };
  return baker.bake(recipe, bytes(input), { trust: "trusted" });
}

/** The text of a successful bake, or `error CODE`. */
async function out(
  op: string,
  input: string,
  params: Params = {},
  options?: Options,
): Promise<string> {
  const r = await bake(op, input, params, options);
  if (!r.ok) return `error ${r.error.code}`;
  if (r.output.kind === "str") return r.output.text;
  if (r.output.kind === "bytes") return r.output.text ?? "";
  return `unexpected ${r.output.kind}`;
}

async function failure(op: string, input: string, params: Params = {}) {
  const r = await bake(op, input, params);
  if (r.ok) throw new Error(`${op} ${input} did not fail`);
  return r.error;
}

const OPS = [
  "apply",
  "approximate",
  "collect",
  "eval",
  "expand",
  "fill-in",
  "linear?",
  "pretty",
  "reveal",
  "rewrite",
  "show",
  "side",
  "simplify",
  "to-text",
  "where",
];

describe("the vectors of the pack and the catalogue", () => {
  const vectorFiles = (): Record<string, OpTestVector[]> => {
    const files: Record<string, OpTestVector[]> = {};
    for (const f of readdirSync(`${root}/vocab`).filter((n) => n.endsWith(".test.json"))) {
      files[f] = JSON.parse(readFileSync(`${root}/vocab/${f}`, "utf8")) as OpTestVector[];
    }
    return files;
  };

  test("algebra is the one public vocabulary and holds its ops, each with a category and a use-when", async () => {
    const bundle = await loader.loadBundle("all", ["math", "qty", "symbolic"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["algebra"],
      warn: () => undefined,
    });
    expect(catalogue.ops.map((o) => o.qname).sort()).toEqual(OPS.map((n) => `algebra:${n}`));
    for (const op of catalogue.ops) expect(op.category).toBe("Algebra");
  });

  test("every vector passes, and every op of the catalogue has one", async () => {
    const bundle = await loader.loadBundle("all", ["math", "qty", "symbolic"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["algebra"],
      warn: () => undefined,
    });
    const files = vectorFiles();
    expect(Object.keys(files)).toEqual(["algebra.test.json"]);
    const report = await runOpVectors({ baker, catalogue, files });
    expect(report.failures).toEqual([]);
    expect(report.total).toBeGreaterThanOrEqual(80);
    expect(report.passed).toBe(report.total);
    expect(report.uncovered).toEqual([]);
  });

  test("every op has an exact success vector and an error vector, and at most three examples", () => {
    const vectors = vectorFiles()["algebra.test.json"] as (OpTestVector & { example?: unknown })[];
    const ops = new Set(vectors.map((v) => v.op));
    expect([...ops].sort()).toEqual(OPS.map((n) => `algebra:${n}`));
    for (const op of ops) {
      const mine = vectors.filter((v) => v.op === op);
      // `show` gives a sym value, which a vector writes as tagged JSON
      expect(mine.some((v) => "value" in v.expect || "json" in v.expect)).toBe(true);
      expect(mine.some((v) => "error" in v.expect)).toBe(true);
      expect(mine.filter((v) => v.example !== undefined).length).toBeLessThanOrEqual(3);
      expect(mine.filter((v) => v.example !== undefined).length).toBeGreaterThanOrEqual(1);
    }
  });

  test("the internal vocabularies have no vector files: their words are not ops", () => {
    expect(readdirSync(`${root}/vocab`).filter((n) => n.endsWith(".test.json"))).toEqual([
      "algebra.test.json",
    ]);
  });
});

describe("show and to-text in a pipeline (M6.1)", () => {
  const run = async (steps: readonly string[], input: string): Promise<BakeResult> =>
    baker.bake(
      { forge: 1, steps: steps.map((s) => ({ kind: "op", op: `algebra:${s}` })) },
      bytes(input),
      { trust: "trusted" },
    );

  test("show ends a pipeline in a sym value, after any text op, with no simplification of its own", async () => {
    const r = await run(["simplify", "show"], "x+x+0");
    expect(r.ok && r.output).toMatchObject({ kind: "ext", extKind: "sym", text: "2*x" });
    const s = await run(["show"], "x+x");
    expect(s.ok && s.output).toMatchObject({ kind: "ext", extKind: "sym", text: "x+x" });
  });

  test("a step that takes text after show gets the text, by the declared conversion", async () => {
    for (const [steps, want] of [
      [["show", "to-text"], "x+x"],
      [["show", "simplify"], "2*x"],
      [["show", "show", "to-text"], "x+x"],
    ] as const) {
      const r = await run(steps, "x+x");
      expect(r.ok && r.output).toMatchObject({ kind: "str", text: want });
    }
  });
});

// ---- an independent oracle: exact rational arithmetic and a small reader ----

class Q {
  constructor(
    readonly n: bigint,
    readonly d: bigint,
  ) {}
  static of(n: bigint, d = 1n): Q {
    if (d === 0n) throw new Error("division by zero in the oracle");
    if (d < 0n) {
      n = -n;
      d = -d;
    }
    const g = gcd(n < 0n ? -n : n, d);
    return new Q(n / g, d / g);
  }
  add(o: Q): Q {
    return Q.of(this.n * o.d + o.n * this.d, this.d * o.d);
  }
  mul(o: Q): Q {
    return Q.of(this.n * o.n, this.d * o.d);
  }
  neg(): Q {
    return new Q(-this.n, this.d);
  }
  inv(): Q {
    return Q.of(this.d, this.n);
  }
  pow(k: number): Q {
    if (k < 0) return this.inv().pow(-k);
    let r = Q.of(1n);
    for (let i = 0; i < k; i++) r = r.mul(this);
    return r;
  }
  eq(o: Q): boolean {
    return this.n === o.n && this.d === o.d;
  }
  text(): string {
    return this.d === 1n ? `${this.n}` : `${this.n}/${this.d}`;
  }
  num(): number {
    return Number(this.n) / Number(this.d);
  }
}
function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a === 0n ? 1n : a;
}

/** Reads a text of the sym grammar made of integers, names, + - * / ^ and parentheses, and evaluates it exactly. */
function oracle(text: string, env: Record<string, Q>): Q {
  let i = 0;
  const peek = (): string => text[i] ?? "";
  const eat = (c: string): boolean => {
    if (peek() === c) {
      i++;
      return true;
    }
    return false;
  };
  const sum = (): Q => {
    let v = term();
    for (;;) {
      if (eat("+")) v = v.add(term());
      else if (eat("-")) v = v.add(term().neg());
      else return v;
    }
  };
  const term = (): Q => {
    let v = unary();
    for (;;) {
      if (eat("*")) v = v.mul(unary());
      else if (eat("/")) v = v.mul(unary().inv());
      else return v;
    }
  };
  // The unary minus binds looser than ^: -x^2 is -(x^2), and an exponent may carry its own sign.
  const unary = (): Q => (eat("-") ? unary().neg() : power());
  const power = (): Q => {
    const b = atom();
    if (!eat("^")) return b;
    const neg = eat("-");
    const e = atom();
    if (e.d !== 1n) throw new Error("the oracle takes integer exponents only");
    const k = Number(e.n) * (neg ? -1 : 1);
    return b.pow(k);
  };
  const atom = (): Q => {
    if (eat("(")) {
      const v = sum();
      if (!eat(")")) throw new Error(`missing ) in ${text}`);
      return v;
    }
    const m = /^(?:[0-9]+|[A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i));
    if (m === null) throw new Error(`cannot read ${text} at ${i}`);
    i += m[0].length;
    if (/^[0-9]/.test(m[0])) return Q.of(BigInt(m[0]));
    const v = env[m[0]];
    if (v === undefined) throw new Error(`unbound ${m[0]} in ${text}`);
    return v;
  };
  const v = sum();
  if (i !== text.length) throw new Error(`trailing text in ${text} at ${i}`);
  return v;
}

const NAMES = ["x", "y", "z"];

/** A random expression, fully parenthesised so its meaning does not depend on any precedence. */
function randomExpr(rng: Rng, depth: number): string {
  if (depth === 0 || rng.int(0, 5) === 0) {
    return rng.bool() ? rng.pick(NAMES) : `${rng.int(0, 6)}`;
  }
  const a = randomExpr(rng, depth - 1);
  const kind = rng.int(0, 7);
  if (kind <= 2) return `(${a})+(${randomExpr(rng, depth - 1)})`;
  if (kind === 3) return `(${a})-(${randomExpr(rng, depth - 1)})`;
  if (kind <= 5) return `(${a})*(${randomExpr(rng, depth - 1)})`;
  if (kind === 6) return `(${a})^${rng.int(0, 3)}`;
  return `-(${a})`;
}

const POINTS: Q[] = [
  Q.of(0n),
  Q.of(1n),
  Q.of(-1n),
  Q.of(2n),
  Q.of(-3n),
  Q.of(1n, 2n),
  Q.of(-2n, 3n),
  Q.of(5n, 2n),
];

function randomPoint(rng: Rng): Record<string, Q> {
  return { x: rng.pick(POINTS), y: rng.pick(POINTS), z: rng.pick(POINTS) };
}
const bindingsOf = (env: Record<string, Q>, names = NAMES): string =>
  names.map((n) => `${n}=${(env[n] as Q).text()}`).join(", ");

describe("the oracle against the ops (random polynomial expressions, exact)", () => {
  const SEED = 0x4d47;
  const CASES = 60;

  test("eval agrees exactly with the oracle at a random point, and where leaves a value that does too", async () => {
    const rng = createRng(SEED);
    for (let c = 0; c < CASES; c++) {
      const e = randomExpr(rng, 3);
      const env = randomPoint(rng);
      const want = oracle(e, env).text();
      const got = await out("eval", e, { bindings: bindingsOf(env) });
      expect(got, `case ${c}: ${e} at ${bindingsOf(env)}`).toBe(want);
      // where binds only x: the result has the same value as the original at the remaining variables
      const part = await out("where", e, { bindings: bindingsOf(env, ["x"]) });
      expect(oracle(part, env).text(), `case ${c}: where ${e}`).toBe(want);
      // approximate is the nearest double of the same value
      const dec = await out("approximate", e, { bindings: bindingsOf(env) });
      const w = oracle(e, env).num();
      expect(Math.abs(Number(dec) - w), `case ${c}: approximate ${e}`).toBeLessThanOrEqual(
        1e-12 * Math.max(1, Math.abs(w)),
      );
    }
  }, 120_000);

  for (const op of ["simplify", "collect", "expand"]) {
    test(`${op} keeps the value of the expression at random points, and is idempotent`, async () => {
      const rng = createRng(SEED + 1);
      for (let c = 0; c < CASES; c++) {
        const e = randomExpr(rng, 3);
        const r = await bake(op, e);
        if (!r.ok) throw new Error(`case ${c}: ${op} ${e}: ${r.error.code} ${r.error.message}`);
        const text = r.output.kind === "str" ? r.output.text : "";
        for (let k = 0; k < 6; k++) {
          const env = randomPoint(rng);
          expect(oracle(text, env).text(), `case ${c}: ${op} ${e} -> ${text}`).toBe(
            oracle(e, env).text(),
          );
        }
        if (op !== "simplify" || c % 3 === 0) {
          expect(await out(op, text), `case ${c}: ${op} twice on ${e}`).toBe(text);
        }
      }
    }, 120_000);
  }

  test("expand leaves no product of sums and no power of a sum", async () => {
    const rng = createRng(SEED + 2);
    for (let c = 0; c < CASES; c++) {
      const e = randomExpr(rng, 3);
      const text = await out("expand", e);
      // a parenthesis is left only where a sum is a factor of nothing: after expanding, no group is followed by * or ^ or
      // preceded by * (a group in a product would have been distributed)
      expect(text, `case ${c}: ${e} -> ${text}`).not.toMatch(/\)[*^]|[*]\(/);
    }
  }, 120_000);
});

describe("the ops on cases worked by hand", () => {
  test("eval of a polynomial is the oracle value, with the fraction in lowest terms", async () => {
    // (x+1/2)^2 at x = 1/3: (5/6)^2 = 25/36
    expect(await out("eval", "(x+1/2)^2", { bindings: "x=1/3" })).toBe("25/36");
    expect(oracle("(x+1/2)^2".replace("1/2", "(1/2)"), { x: Q.of(1n, 3n) }).text()).toBe("25/36");
  });

  test("a binding list may use commas, semicolons and line breaks together", async () => {
    expect(await out("eval", "x+y+z", { bindings: "x=1,\ny=2;z=3" })).toBe("6");
    expect(await out("eval", "x+y", { bindings: "  x = 1 ,  y = 2  " })).toBe("3");
    expect(await out("eval", "x+y", { bindings: "x=1,,y=2," })).toBe("3");
  });

  test("a trailing line break of the input is ignored by every op", async () => {
    for (const op of ["simplify", "collect", "expand"]) {
      expect(await out(op, "x+x\n")).toBe(await out(op, "x+x"));
    }
    expect(await out("eval", "x+1\n", { bindings: "x=1" })).toBe("2");
    expect(await out("pretty", "1/2\n")).toBe(" 1\n───\n 2");
  });

  test("rewrite: with-base puts the user's rules first, so they win over the base rules", async () => {
    // the user's rule turns x*1 into 7; the base rule would give x
    const rules = "[simplify]\n?a*1 -> 7";
    expect(await out("rewrite", "x*1", { rules })).toBe("7");
    expect(await out("rewrite", "x*1", { rules, "with-base": true })).toBe("7");
  });

  test("rewrite: the same rules and expression give the same text every time", async () => {
    const params = { rules: "[s]\nf(?a) -> g(?a)", section: "s" };
    const first = await out("rewrite", "f(f(f(x)))", params);
    expect(first).toBe("g(g(g(x)))");
    for (let k = 0; k < 3; k++) expect(await out("rewrite", "f(f(f(x)))", params)).toBe(first);
  });
});

describe("the options of the run, end to end through a pipeline", () => {
  const DEG: Options = { "math.angle": "deg" };
  const APPROX: Options = { "math.mode": "approx" };
  const BOTH: Options = { "math.mode": "approx", "math.angle": "deg" };

  test("math.angle: a plain number argument of a trigonometric function is degrees, pi is always radians", async () => {
    expect(await out("eval", "sin(30)")).toBe("sin(30)");
    expect(await out("eval", "sin(30)", {}, DEG)).toBe("1/2");
    expect(await out("eval", "tan(45)", {}, DEG)).toBe("1");
    expect(await out("eval", "cos(60)+sin(x)", { bindings: "x=90" }, DEG)).toBe("3/2");
    expect(await out("eval", "asin(1/2)", {}, DEG)).toBe("30");
    expect(await out("eval", "asin(1/2)")).toBe("1/6*pi");
    expect(await out("eval", "sin(x)", { bindings: "x=pi/6" }, DEG)).toBe("1/2");
  });

  test("math.angle deg end to end for approximate: sin(30) is 0.5, in radians the sine of 30", async () => {
    expect(await out("approximate", "sin(30)", {}, DEG)).toBe("0.5");
    expect(Number(await out("approximate", "sin(30)"))).toBeCloseTo(Math.sin(30), 14);
    expect(Number(await out("approximate", "sin(30)", {}, BOTH))).toBeCloseTo(0.5, 14);
  });

  test("math.angle does not touch simplify, collect, expand, where or pretty, which apply no function", async () => {
    expect(await out("simplify", "sin(30)+x+x", {}, DEG)).toBe("sin(30)+2*x");
    expect(await out("where", "sin(x)", { bindings: "x=30" }, DEG)).toBe("sin(30)");
    expect(await out("collect", "x+x", {}, DEG)).toBe("2*x");
    expect(await out("pretty", "sin(30)", {}, DEG)).toBe("sin(30)");
  });

  test("math.mode exact: a function with no exact value keeps its call", async () => {
    expect(await out("eval", "sin(x)", { bindings: "x=1" })).toBe("sin(1)");
    expect(await out("eval", "sqrt(2)")).toBe("sqrt(2)");
    expect(await out("eval", "ln(2)")).toBe("ln(2)");
  });

  test("math.mode approx: the functions of exact arguments give decimals, exact arithmetic stays exact", async () => {
    expect(Number(await out("eval", "sin(x)", { bindings: "x=1/2" }, APPROX))).toBeCloseTo(
      Math.sin(0.5),
      14,
    );
    expect(Number(await out("eval", "sqrt(2)", {}, APPROX))).toBeCloseTo(Math.SQRT2, 14);
    expect(Number(await out("eval", "ln(2)", {}, APPROX))).toBeCloseTo(Math.LN2, 14);
    expect(Number(await out("eval", "exp(1)", {}, APPROX))).toBeCloseTo(Math.E, 14);
    // exact results do not turn into decimals, and the unknowns stay
    expect(await out("eval", "x/3", { bindings: "x=1" }, APPROX)).toBe("1/3");
    expect(await out("eval", "sin(0)+cos(0)", {}, APPROX)).toBe("1");
    expect(await out("eval", "pi", {}, APPROX)).toBe("pi");
    expect(await out("eval", "x+1", {}, APPROX)).toBe("1+x");
  });

  test("math.mode approx and math.angle deg together", async () => {
    expect(await out("eval", "sin(30)", {}, BOTH)).toBe("1/2");
    const t = await out("eval", "sin(x)", { bindings: "x=1/3" }, BOTH);
    expect(Number(t)).toBeCloseTo(Math.sin(Math.PI / 540), 14);
  });

  test("the structure ops give the same text in every mode", async () => {
    for (const options of [DEG, APPROX, BOTH]) {
      expect(await out("simplify", "x+x+0", {}, options)).toBe("2*x");
      expect(await out("expand", "(x+1)*(x+2)", {}, options)).toBe("2+x+x^2+2*x");
      expect(await out("collect", "2*x+3*x+y-x", {}, options)).toBe("y+4*x");
      expect(await out("pretty", "x^2", {}, options)).toBe(" 2\nx");
    }
  });

  test("an option equal to its default changes nothing", async () => {
    expect(await out("eval", "sin(30)", {}, { "math.angle": "rad", "math.mode": "exact" })).toBe(
      "sin(30)",
    );
  });

  test("a plain number beside an angle quantity is refused with E_UNITS, in every mode", async () => {
    for (const options of [undefined, DEG, APPROX, BOTH]) {
      expect(await out("eval", "90[deg]+1", {}, options)).toBe("error E_UNITS");
      expect(await out("simplify", "90[deg]+1", {}, options)).toBe("error E_UNITS");
    }
    expect(await out("eval", "sin(90[deg])", {}, DEG)).toBe("1");
    expect(await out("eval", "sin(30[deg])", {})).toBe("1/2");
  });
});

describe("errors keep the codes, offsets and reasons of the kinds", () => {
  test("a text the reader refuses is E_COERCE with the offset of the first bad character", async () => {
    for (const op of ["simplify", "collect", "expand", "eval", "approximate", "pretty"]) {
      const e = await failure(op, "x+");
      expect(e.code).toBe("E_COERCE");
      expect(e.detail).toMatchObject({ offset: 2, kind: "sym" });
    }
    const e = await failure("simplify", "2*x+#");
    expect(e.code).toBe("E_COERCE");
    expect(e.detail).toMatchObject({ offset: 4 });
    expect((await failure("simplify", "2 x")).code).toBe("E_COERCE"); // no implicit multiplication
    expect((await failure("simplify", "?a+1")).code).toBe("E_COERCE"); // a pattern variable is not an unknown
  });

  test("the name of a binding is checked by the reader: pi, e and i are reserved", async () => {
    for (const name of ["pi", "e", "i"]) {
      const e = await failure("eval", "x", { bindings: `${name}=1` });
      expect(e.code).toBe("E_COERCE");
      expect(e.detail).toMatchObject({ reason: "reserved", name });
    }
    expect((await failure("eval", "x", { bindings: "2x=1" })).code).toBe("E_COERCE");
  });

  test("a value of a binding the reader refuses is E_COERCE; one that is not name=value is E_RANGE", async () => {
    expect((await failure("eval", "x", { bindings: "x=1+" })).code).toBe("E_COERCE");
    expect((await failure("eval", "x", { bindings: "x=?a" })).code).toBe("E_COERCE");
    expect((await failure("eval", "x", { bindings: "x" })).code).toBe("E_RANGE");
    expect((await failure("where", "x", { bindings: "1" })).code).toBe("E_RANGE");
    const e = await failure("where", "x", { bindings: "x=y=1" });
    expect(e.code).toBe("E_RANGE");
    expect(e.message).toContain("equation");
  });

  test("units: a length and a time do not add, in every op that adds", async () => {
    for (const op of ["simplify", "collect", "eval"]) {
      expect((await failure(op, "2[m]+3[s]")).code).toBe("E_UNITS");
    }
  });

  test("limits and division by zero come through unchanged", async () => {
    const e = await failure("expand", "(x+1)^500");
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: 64, value: 500 });
    expect((await failure("eval", "1/0")).code).toBe("E_DIV_ZERO");
    expect((await failure("eval", "x^y", { bindings: "x=0, y=-1" })).code).toBe("E_DIV_ZERO");
    const bindings = Array.from({ length: 300 }, (_, k) => `v${k}=${k}`).join(",");
    expect((await failure("eval", "v0", { bindings })).code).toBe("E_LIMIT_VALUE");
  });

  test("rewrite: a loop is E_RANGE with the cycle, a missing section is E_RANGE, bad rules are E_COERCE", async () => {
    const loop = await failure("rewrite", "a", { rules: "[simplify]\na -> b\nb -> a" });
    expect(loop.code).toBe("E_RANGE");
    expect(loop.detail).toMatchObject({ reason: "cycle", cycle: ["a", "b"], period: 2 });
    const none = await failure("rewrite", "a", { rules: "[simplify]\na -> b", section: "nope" });
    expect(none.code).toBe("E_RANGE");
    expect(none.detail).toMatchObject({ reason: "section", section: "nope" });
    const bad = await failure("rewrite", "a", { rules: "[simplify]\na ->" });
    expect(bad.code).toBe("E_COERCE");
    expect(bad.detail).toMatchObject({ kind: "symlib" });
    const bare = await failure("rewrite", "a", { rules: "a -> b" });
    expect(bare.code).toBe("E_COERCE");
    expect(bare.detail).toMatchObject({ kind: "symlib", line: 1 });
  });

  test("a parameter outside its range or choice is refused before the op runs", async () => {
    expect((await bake("pretty", "x", { width: 4 })).ok).toBe(false);
    expect((await bake("pretty", "x", { width: 513 })).ok).toBe(false);
    expect((await bake("rewrite", "x", { rules: "[s]\nx -> y", mode: "sideways" })).ok).toBe(false);
    expect((await bake("where", "x", {})).ok).toBe(false); // the bindings of where are required
  });
});

describe("pretty", () => {
  test("every line is at most the width, the same text and width give the same layout", async () => {
    const rng = createRng(0x7e57);
    for (let c = 0; c < 40; c++) {
      const e = randomExpr(rng, 3);
      const width = rng.pick([8, 12, 20, 40, 80]);
      const a = await out("pretty", e, { width });
      expect(a, `case ${c}: ${e}`).toBe(await out("pretty", e, { width }));
      for (const line of a.split("\n")) {
        expect([...line].length, `case ${c}: ${e} at ${width}\n${a}`).toBeLessThanOrEqual(width);
      }
    }
  }, 120_000);

  test("a fraction of two positive integers of the same length is the bar, padded by one on each side", async () => {
    // n/d in lowest terms with the same number of digits: the bar is that many plus two characters wide, and n and d
    // sit one column in (the layout of MATH.md section 9, derived by hand here)
    for (const [n, d] of [
      [3, 4],
      [5, 7],
      [11, 13],

      [123, 457],
    ]) {
      const ns = String(n);
      const ds = String(d);
      if (ns.length !== ds.length) continue;
      const bar = "─".repeat(ns.length + 2);
      expect(await out("pretty", `${n}/${d}`)).toBe(` ${ns}\n${bar}\n ${ds}`);
    }
  });

  test("the lines are joined by line breaks, with no trailing one", async () => {
    const text = await out("pretty", "(x+1)/(x-1)");
    expect(text.endsWith("\n")).toBe(false);
    expect(text.split("\n")).toHaveLength(3);
  });

  test("a result wider than the width is cut with an ellipsis", async () => {
    const text = await out("pretty", "(a+b+c+d+e+f+g+h)/(x-1)", { width: 10 });
    expect(text).toContain("…");
    for (const line of text.split("\n")) expect([...line].length).toBeLessThanOrEqual(10);
  });
});
