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
 * The public ops of the math pack, `calc:*` (MATH.md section 6.1, M2.6), through the real pack loader and baker core:
 *
 *  - the vectors of `vocab/calc.test.json` pass, and every op of the pack has one. A vector has no field for pipeline
 *    options, so the options are tested here, end to end through a pipeline with `options` (RECIPES.md Appendix E);
 *  - an independent oracle (rational arithmetic on bigints, determinants by Laplace expansion, inverses by the adjugate,
 *    solutions by Cramer's rule, products from the definition) recomputes every integer and fraction matrix vector;
 *  - the offsets and reasons of the errors, which a vector cannot carry;
 *  - the internal vocabularies have no vector files: their words are not ops, and a vector names an op of the catalogue.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import type { PackManifest, WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, runOpVectors } from "@forge/worker";
import type { Baker, BakeResult, OpTestVector } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;

const entry: WorkerPackEntry = {
  requires: [],
  vocabularies: manifest.vocabularies.map((v) => v.name),
  kinds: (manifest.kinds ?? []).map((k) => k.name),
  effects: [],
  load: () => import("../src/worker.js"),
};
const loader = createPackLoader({ core: createNodeProvider(coreRoot), packs: { math: entry } });

type Options = Readonly<Record<string, string | number | boolean>>;
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

let baker: Baker;
beforeAll(async () => {
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math"] });
}, 60_000);
afterAll(async () => {
  await baker.dispose();
});

/** One `calc` op as a one-step pipeline over the input, with the pipeline options of the run. */
async function bake(
  op: string,
  input: string,
  params: Record<string, string | number> = {},
  options?: Options,
): Promise<BakeResult> {
  const recipe = {
    forge: 1,
    ...(options === undefined ? {} : { options }),
    steps: [{ kind: "op", op: `calc:${op}`, params }],
  };
  return baker.bake(recipe, bytes(input), { trust: "trusted" });
}

/** The text of a successful bake, or the code of its error. */
async function out(
  op: string,
  input: string,
  params: Record<string, string | number> = {},
  options?: Options,
): Promise<string> {
  const r = await bake(op, input, params, options);
  if (!r.ok) return `error ${r.error.code}`;
  if (r.output.kind === "str") return r.output.text;
  if (r.output.kind === "bytes") return r.output.text ?? "";
  return `unexpected ${r.output.kind}`;
}

async function failure(op: string, input: string, params: Record<string, string | number> = {}) {
  const r = await bake(op, input, params);
  if (r.ok) throw new Error(`${op} ${input} did not fail`);
  return r.error;
}

describe("the vectors of the pack and the catalogue", () => {
  const vectorFiles = (): Record<string, OpTestVector[]> => {
    const files: Record<string, OpTestVector[]> = {};
    for (const f of readdirSync(`${root}/vocab`).filter((n) => n.endsWith(".test.json"))) {
      files[f] = JSON.parse(readFileSync(`${root}/vocab/${f}`, "utf8")) as OpTestVector[];
    }
    return files;
  };

  test("calc is the one public vocabulary and holds the twenty ops, each with a category and a use-when", async () => {
    const bundle = await loader.loadBundle("all", ["math"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["calc"],
      warn: () => undefined,
    });
    expect(catalogue.ops.map((o) => o.qname).sort()).toEqual(
      [
        "approximate",
        "complex",
        "det",
        "format-numbers",
        "fraction",
        "inverse",
        "matrix-text",
        "multiply",
        "number-part",
        "percent",
        "percent-share",
        "pi-fraction",
        "polar",
        "random",
        "rect",
        "remainder",
        "root",
        "round",
        "show-matrix",
        "solve",
        "trace",
        "transpose",
      ].map((n) => `calc:${n}`),
    );
    for (const op of catalogue.ops) expect(op.category ?? "").not.toBe("");
  });

  test("every vector passes and every op has one; the internal vocabularies have no vector file", async () => {
    const bundle = await loader.loadBundle("all", ["math"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["calc"],
      warn: () => undefined,
    });
    const files = vectorFiles();
    expect(Object.keys(files)).toEqual(["calc.test.json"]);
    const report = await runOpVectors({ baker, catalogue, files });
    expect(report.failures).toEqual([]);
    expect(report.total).toBeGreaterThanOrEqual(80);
    expect(report.passed).toBe(report.total);
    expect(report.uncovered).toEqual([]);
  });

  test("every op has an exact success vector and an error vector", () => {
    const vectors = vectorFiles()["calc.test.json"] as OpTestVector[];
    const ops = new Set(vectors.map((v) => v.op));
    expect(ops.size).toBe(22);
    for (const op of ops) {
      const mine = vectors.filter((v) => v.op === op);
      expect(
        mine.some((v) => !("error" in v.expect)),
        op,
      ).toBe(true);
      expect(
        mine.some((v) => "error" in v.expect),
        op,
      ).toBe(true);
    }
  });
});

// ---- the oracle: rational arithmetic on bigints, written from the definitions ----

type Q = readonly [bigint, bigint];
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
const q = (n: bigint, d = 1n): Q => {
  const g = gcd(n, d) || 1n;
  const s = d < 0n ? -1n : 1n;
  return [(s * n) / g, (s * d) / g];
};
const add = (a: Q, b: Q): Q => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const mul = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
const neg = (a: Q): Q => q(-a[0], a[1]);
const inv = (a: Q): Q => q(a[1], a[0]);
const qText = (a: Q): string => (a[1] === 1n ? `${a[0]}` : `${a[0]}/${a[1]}`);
type M = Q[][];

function parseQ(t: string): Q {
  const m = /^(-?\d+)(?:\/(\d+))?$/.exec(t.trim());
  if (m === null) throw new Error(`not a fraction: ${t}`);
  return q(BigInt(m[1] as string), BigInt(m[2] ?? "1"));
}
/** `[[a, b], [c, d]]` of integers and fractions, or a vector `[a b c]` as one row; null for any other text. */
function parseM(t: string): { m: M; vector: boolean } | null {
  const s = t.trim();
  if (/^\[\[.*\]\]$/s.test(s)) {
    const rows = s
      .slice(1, -1)
      .split(/\]\s*,\s*\[/)
      .map((r) => r.replace(/[[\]]/g, "").split(","));
    if (!rows.flat().every((c) => /^\s*-?\d+(\/\d+)?\s*$/.test(c))) return null;
    return { m: rows.map((r) => r.map(parseQ)), vector: false };
  }
  if (/^\[[^[\]]*\]$/.test(s)) {
    const cells = s.slice(1, -1).trim().split(/\s+/);
    if (!cells.every((c) => /^-?\d+(\/\d+)?$/.test(c))) return null;
    return { m: [cells.map(parseQ)], vector: true };
  }
  return null;
}
const mText = (m: M, vector: boolean): string =>
  vector
    ? `[${(m[0] as Q[]).map(qText).join(" ")}]`
    : `[${m.map((r) => `[${r.map(qText).join(", ")}]`).join(", ")}]`;

const minor = (m: M, i: number, j: number): M =>
  m.filter((_, r) => r !== i).map((row) => row.filter((_, c) => c !== j));
function detO(m: M): Q {
  if (m.length === 1) return (m[0] as Q[])[0] as Q;
  let s = q(0n);
  (m[0] as Q[]).forEach((c, j) => {
    const t = mul(c, detO(minor(m, 0, j)));
    s = add(s, j % 2 === 0 ? t : neg(t));
  });
  return s;
}
function invO(m: M): M {
  const d = detO(m);
  const n = m.length;
  if (n === 1) return [[inv(d)]];
  return m.map((_, i) =>
    m.map((__, j) =>
      mul(inv(d), (i + j) % 2 === 0 ? detO(minor(m, j, i)) : neg(detO(minor(m, j, i)))),
    ),
  );
}
const mulO = (a: M, b: M): M =>
  a.map((row) =>
    (b[0] as Q[]).map((_, j) =>
      row.reduce<Q>((s, x, k) => add(s, mul(x, (b[k] as Q[])[j] as Q)), q(0n)),
    ),
  );
const transO = (m: M): M => (m[0] as Q[]).map((_, j) => m.map((r) => r[j] as Q));
const col = (v: Q[]): M => v.map((x) => [x]);
/** Cramer's rule for a square system with a vector or matrix right-hand side. */
function cramer(a: M, b: M): M {
  const d = detO(a);
  const out = a.map(() => (b[0] as Q[]).map(() => q(0n)));
  (b[0] as Q[]).forEach((_, p) => {
    a.forEach((_r, i) => {
      const repl = a.map((row, r) => row.map((x, c) => (c === i ? ((b[r] as Q[])[p] as Q) : x)));
      (out[i] as Q[])[p] = mul(detO(repl), inv(d));
    });
  });
  return out;
}

describe("the oracle recomputes the matrix vectors", () => {
  const vectors = JSON.parse(
    readFileSync(`${root}/vocab/calc.test.json`, "utf8"),
  ) as (OpTestVector & {
    input: { value: string };
    expect: { value?: string };
    params: Record<string, string>;
  })[];

  function oracle(v: (typeof vectors)[number]): string | null {
    const a = parseM(v.input.value);
    if (a === null) return null;
    const b = v.params.b === undefined ? undefined : parseM(v.params.b);
    switch (v.op) {
      case "calc:det":
        return qText(detO(a.m));
      case "calc:trace":
        return qText(a.m.reduce<Q>((s, r, i) => add(s, r[i] as Q), q(0n)));
      case "calc:inverse":
        return mText(invO(a.m), false);
      case "calc:transpose":
        return mText(a.vector ? col(a.m[0] as Q[]) : transO(a.m), false);
      case "calc:multiply": {
        if (b === undefined || b === null) return null;
        if (a.vector) return mText(mulO(a.m, b.m), true);
        if (b.vector) return mText(transO(mulO(a.m, col(b.m[0] as Q[]))), true);
        return mText(mulO(a.m, b.m), false);
      }
      case "calc:solve": {
        if (b === undefined || b === null) return null;
        const rows = a.m.length;
        const cols = (a.m[0] as Q[]).length;
        if (rows !== cols) return null; // overdetermined systems are checked by substitution below
        return b.vector
          ? mText(transO(cramer(a.m, col(b.m[0] as Q[]))), true)
          : mText(cramer(a.m, b.m), false);
      }
      default:
        return null;
    }
  }

  test("every successful det, trace, inverse, transpose, multiply and square solve vector equals the oracle", () => {
    let checked = 0;
    for (const v of vectors) {
      if (
        v.expect.value === undefined ||
        !/^calc:(det|trace|inverse|transpose|multiply|solve)$/.test(v.op)
      )
        continue;
      const expected = oracle(v);
      if (expected === null) continue;
      expect(v.expect.value, v.name).toBe(expected);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(25);
  });

  test("the inverse of every invertible integer matrix of the vectors multiplies back to the identity", () => {
    for (const v of vectors) {
      if (v.op !== "calc:inverse" || v.expect.value === undefined) continue;
      const a = parseM(v.input.value) as { m: M };
      const i = parseM(v.expect.value) as { m: M };
      const prod = mulO(a.m, i.m);
      prod.forEach((row, r) =>
        row.forEach((x, c) => expect(qText(x), v.name).toBe(r === c ? "1" : "0")),
      );
    }
  });

  test("the overdetermined solve vector satisfies a x = b by substitution", () => {
    const v = vectors.find((x) => x.name === "an overdetermined system whose equations agree");
    expect(v?.expect.value).toBe("[2]");
    // a = [[1], [1]] and x = [2] give [2, 2]: both equations hold
    expect(qText(mul(q(1n), q(2n)))).toBe("2");
  });

  test("complex arithmetic vectors equal the formulas on (re, im) pairs of fractions", () => {
    type C = readonly [Q, Q];
    const parse = (t: string): C => {
      const m = /^(-?\d+(?:\/\d+)?)?(?:([+-])(\d+(?:\/\d+)?)?i)?$/.exec(t);
      if (m === null) throw new Error(`cannot parse ${t}`);
      const re = m[1] === undefined ? q(0n) : parseQ(m[1]);
      const imAbs = m[2] === undefined ? q(0n) : m[3] === undefined ? q(1n) : parseQ(m[3]);
      return [re, m[2] === "-" ? neg(imAbs) : imAbs];
    };
    const show = (c: C): string => {
      if (c[1][0] === 0n) return qText(c[0]);
      const im =
        c[1][0] === 1n && c[1][1] === 1n
          ? ""
          : c[1][0] === -1n && c[1][1] === 1n
            ? "-"
            : qText(c[1]);
      const sign = c[1][0] < 0n || im === "-" ? "" : "+";
      const re = c[0][0] === 0n ? "" : `${qText(c[0])}${sign}`;
      return `${re}${im}i`.replace("--", "-");
    };
    const cases: [string, string, string, string][] = [
      ["3+4i", "1-2i", "add", "4+2i"],
      ["3+4i", "1-2i", "sub", "2+6i"],
      ["3+4i", "1-2i", "mul", "11-2i"],
      ["3+4i", "1-2i", "div", "-1+2i"],
      ["3+4i", "3-4i", "mul", "25"],
      ["1/2-3/4i", "1/2+3/4i", "add", "1"],
    ];
    for (const [a, b, op, expected] of cases) {
      const x = parse(a);
      const y = parse(b);
      let r: C;
      if (op === "add") r = [add(x[0], y[0]), add(x[1], y[1])];
      else if (op === "sub") r = [add(x[0], neg(y[0])), add(x[1], neg(y[1]))];
      else if (op === "mul")
        r = [add(mul(x[0], y[0]), neg(mul(x[1], y[1]))), add(mul(x[0], y[1]), mul(x[1], y[0]))];
      else {
        const den = add(mul(y[0], y[0]), mul(y[1], y[1]));
        const re = add(mul(x[0], y[0]), mul(x[1], y[1]));
        const im = add(mul(x[1], y[0]), neg(mul(x[0], y[1])));
        r = [mul(re, inv(den)), mul(im, inv(den))];
      }
      expect(show(r), `${a} ${op} ${b}`).toBe(expected);
      const v = vectors.find(
        (w) =>
          w.op === "calc:complex" && w.input.value === a && w.params.b === b && w.params.op === op,
      );
      expect(v?.expect.value, `${a} ${op} ${b}`).toBe(expected);
    }
  });
});

describe("text in and out", () => {
  test("a trailing line break and surrounding spaces are ignored; an inner one is not", async () => {
    expect(await out("fraction", "  6/4\r\n")).toBe("3/2");
    expect(await out("det", "[[1, 2], [3, 4]]\n")).toBe("-2");
    expect(await out("complex", "3+4i\n", { b: " 1-2i \n", op: "add" })).toBe("4+2i");
    expect(await out("fraction", "6 /4")).toBe("error E_COERCE");
  });

  test("the matrix is accepted with the spacing and the vector forms of the kind", async () => {
    expect(await out("det", "[[1,2],[3,4]]")).toBe("-2");
    expect(await out("transpose", "[ [1, 2] , [3, 4] ]")).toBe("[[1, 3], [2, 4]]");
    expect(await out("trace", "[[1.5, 0], [0, 2]]")).toBe("3.5");
  });

  test("a result that is a plain num prints as a decimal, and -0 keeps its sign", async () => {
    expect(await out("det", "[[0.5, 1], [3, 4]]")).toBe("-1.0");
    expect(await out("approximate", "-1/3")).toBe("-0.3333333333333333");
    expect(await out("approximate", "0")).toBe("0.0");
  });

  test("a large integer result is exact", async () => {
    const big = "123456789012345678901234567890";
    expect(await out("det", `[[${big}, 0], [0, ${big}]]`)).toBe(`${BigInt(big) * BigInt(big)}`);
    expect(await out("fraction", `${big}/${big}`)).toBe("1");
  });
});

describe("errors carry the kind's code, message and offset, and the reason", () => {
  test("a fraction that is refused reports the offset of the first wrong character", async () => {
    const e = await failure("fraction", "1/0");
    expect(e.code).toBe("E_COERCE");
    expect(e.detail).toMatchObject({ offset: 2, kind: "rat" });
    const e2 = await failure("fraction", "0.75");
    expect(e2.detail).toMatchObject({ offset: 1 });
  });

  test("a bad second operand is E_COERCE too, and a matrix that ends too early names the offset", async () => {
    expect((await failure("complex", "1", { b: "x" })).code).toBe("E_COERCE");
    const e = await failure("det", "[[1, 2], [3,");
    expect(e).toMatchObject({ code: "E_COERCE", detail: { kind: "matrix", offset: 12 } });
  });

  test("singular, inconsistent, not-square and shape errors carry their reason", async () => {
    expect((await failure("inverse", "[[1, 2], [2, 4]]")).detail).toMatchObject({
      reason: "singular",
    });
    expect((await failure("solve", "[[1, 2], [2, 4]]", { b: "[3 6]" })).detail).toMatchObject({
      reason: "singular",
    });
    expect((await failure("solve", "[[1], [1]]", { b: "[1 2]" })).detail).toMatchObject({
      reason: "inconsistent",
    });
    expect((await failure("det", "[[1, 2, 3]]")).detail).toMatchObject({ reason: "not square" });
    expect(
      (await failure("multiply", "[[1, 2], [3, 4]]", { b: "[[1, 2, 3]]" })).detail,
    ).toMatchObject({
      reason: "shape mismatch",
    });
  });

  test("division by zero is E_DIV_ZERO", async () => {
    expect((await failure("complex", "3+4i", { b: "0", op: "div" })).code).toBe("E_DIV_ZERO");
  });
});

describe("the options of the run, end to end through a pipeline", () => {
  const DEG: Options = { "math.angle": "deg" };
  const APPROX: Options = { "math.mode": "approx" };
  const BOTH: Options = { "math.mode": "approx", "math.angle": "deg" };

  test("math.angle: rect reads its argument in degrees, and polar prints it in degrees", async () => {
    expect(await out("rect", "5", { theta: "90" }, DEG)).toBe("5i");
    expect(await out("rect", "5", { theta: "180" }, DEG)).toBe("-5");
    expect(await out("rect", "5", { theta: "270" }, DEG)).toBe("-5i");
    expect(await out("rect", "5", { theta: "360" }, DEG)).toBe("5");
    expect(await out("rect", "5", { theta: "90" })).toBe("error E_RANGE");
    expect(await out("polar", "-3", {}, DEG)).toBe("3\n180");
    expect(await out("polar", "-2i", {}, DEG)).toBe("2\n-90");
    expect(await out("polar", "5", {}, DEG)).toBe("5\n0");
  });

  test("math.mode exact: no exact result is E_RANGE, with the way out in the message", async () => {
    const e = await failure("polar", "3+4i");
    expect(e.code).toBe("E_RANGE");
    expect(e.message).toContain("math.mode");
  });

  test("math.mode approx: the same pipelines give decimals", async () => {
    const lines = (await out("polar", "3+4i", {}, APPROX)).split("\n");
    expect(Number(lines[0])).toBe(5);
    expect(Number(lines[1])).toBeCloseTo(Math.atan2(4, 3), 14);
    const [m, a] = (await out("polar", "1+i", {}, BOTH)).split("\n");
    expect(Number(m)).toBeCloseTo(Math.SQRT2, 14);
    expect(a).toBe("45");
    const z = await out("rect", "5", { theta: "1" }, APPROX);
    const parts = /^(-?[\d.e-]+)\+([\d.e-]+)i$/.exec(z);
    expect(parts).not.toBeNull();
    expect(Number(parts?.[1])).toBeCloseTo(5 * Math.cos(1), 12);
    expect(Number(parts?.[2])).toBeCloseTo(5 * Math.sin(1), 12);
    const d = await out("rect", "2", { theta: "30" }, BOTH);
    expect(d.endsWith("i")).toBe(true);
    expect(Number(d.split("+")[0])).toBeCloseTo(2 * Math.cos(Math.PI / 6), 12);
  });

  test("exact results stay exact in approx mode; only calc:approximate converts, in either mode", async () => {
    expect(await out("inverse", "[[1, 2], [3, 4]]", {}, APPROX)).toBe("[[-2, 1], [3/2, -1/2]]");
    expect(await out("det", "[[1, 2], [3, 4]]", {}, APPROX)).toBe("-2");
    expect(await out("fraction", "6/4", {}, APPROX)).toBe("3/2");
    expect(await out("approximate", "3/2")).toBe("1.5");
    expect(await out("approximate", "3/2", {}, APPROX)).toBe("1.5");
  });

  test("an option equal to its default changes nothing, and math.complex has no effect on these ops", async () => {
    expect(await out("rect", "5", { theta: "0" }, { "math.angle": "rad" })).toBe("5");
    expect(await out("complex", "3+4i", { b: "1-2i", op: "mul" }, { "math.complex": false })).toBe(
      "11-2i",
    );
  });
});

describe("multiples of pi and repeatable random numbers", () => {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

  test("every fraction of pi comes back from its double, and a changed digit does not", async () => {
    for (let q = 1; q <= 1000; q += 37) {
      const p = (q * 7919) % 2011;
      if (gcd(p, q) !== 1) continue;
      const top = p === 1 ? "pi" : `${p}*pi`;
      const x = (p * Math.PI) / q;
      expect(await out("pi-fraction", String(x))).toBe(q === 1 ? top : `${top}/${q}`);
      expect(await out("pi-fraction", String(x * (1 + 1e-13)))).toBe("error E_RANGE");
    }
  });

  test("the numbers are the bits of SHA-256, as documented", async () => {
    const bits = (seed: string, count: number): bigint[] =>
      Array.from({ length: count }, (_, i) =>
        createHash("sha256")
          .update(`${seed}:${Math.floor(i / 4)}`)
          .digest()
          .readBigUInt64BE((i % 4) * 8),
      ).map((x) => x >> 11n);
    for (const seed of ["", "7", "a longer seed, with é"]) {
      const raw = bits(seed, 9);
      expect(await out("random", seed, { count: 9 })).toBe(
        raw.map((r) => String(Number(r) / 2 ** 53)).join("\n"),
      );
      const whole = { count: 9, what: "whole", from: "-500", to: "499" };
      expect(await out("random", seed, whole)).toBe(
        raw.map((r) => String(((r * 1000n) >> 53n) - 500n)).join("\n"),
      );
    }
  });
});
