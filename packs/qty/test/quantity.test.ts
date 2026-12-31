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
 * The public ops of the qty pack, `quantity:*` (MATH.md section 6.2, M3.3), through the real pack loader and baker core:
 *
 *  - the vectors of `vocab/quantity.test.json` pass, and every op of the pack has a success and an error vector. A vector
 *    has no field for pipeline options, so the options are tested here, end to end through a pipeline with `options`
 *    (RECIPES.md Appendix E): no option changes a quantity op, because a quantity names its unit;
 *  - an independent oracle (exact rational arithmetic on bigints over a unit table written here from the definitions of
 *    the units, a unit expression parser of its own, and the library file read as text) recomputes every real-valued
 *    convert, base, arith, dimension, unit and value vector, and every constant of the constants library;
 *  - the offsets, codes and details of the errors, which a vector cannot carry.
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

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;

const mathEntry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["rat", "cplx", "matrix", "math", "calc"],
  kinds: ["rat", "cplx", "matrix"],
  effects: [],
  load: () => import("@forge/pack-math/worker"),
};
const qtyEntry: WorkerPackEntry = {
  requires: ["math"],
  vocabularies: manifest.vocabularies.map((v) => v.name),
  kinds: (manifest.kinds ?? []).map((k) => k.name),
  effects: [],
  load: () => import("../src/worker.js"),
};
const loader = createPackLoader({
  core: createNodeProvider(coreRoot),
  packs: { math: mathEntry, qty: qtyEntry },
});

type Options = Readonly<Record<string, string | number | boolean>>;
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

let baker: Baker;
beforeAll(async () => {
  baker = createBakerCore({ packLoader: loader });
  await baker.init({ packs: ["math", "qty"] });
}, 60_000);
afterAll(async () => {
  await baker.dispose();
});

/** One `quantity` op as a one-step pipeline over the input, with the pipeline options of the run. */
async function bake(
  op: string,
  input: string,
  params: Record<string, string> = {},
  options?: Options,
): Promise<BakeResult> {
  const recipe = {
    forge: 1,
    ...(options === undefined ? {} : { options }),
    steps: [{ kind: "op", op: `quantity:${op}`, params }],
  };
  return baker.bake(recipe, bytes(input), { trust: "trusted" });
}

/** The text of a successful bake, or the code of its error. */
async function out(
  op: string,
  input: string,
  params: Record<string, string> = {},
  options?: Options,
): Promise<string> {
  const r = await bake(op, input, params, options);
  if (!r.ok) return `error ${r.error.code}`;
  if (r.output.kind === "str") return r.output.text;
  if (r.output.kind === "bytes") return r.output.text ?? "";
  return `unexpected ${r.output.kind}`;
}

async function failure(op: string, input: string, params: Record<string, string> = {}) {
  const r = await bake(op, input, params);
  if (r.ok) throw new Error(`${op} ${input} did not fail`);
  return r.error;
}

type Vector = OpTestVector & {
  input: { value: string };
  expect: { value?: string; error?: string };
  params: Record<string, string>;
};
const vectors = JSON.parse(readFileSync(`${root}/vocab/quantity.test.json`, "utf8")) as Vector[];
const OPS = [
  "arith",
  "base",
  "constant",
  "convert",
  "dimension",
  "temperature-change",
  "temperature-difference",
  "unit",
  "value",
];

describe("the vectors of the pack and the catalogue", () => {
  const vectorFiles = (): Record<string, OpTestVector[]> => {
    const files: Record<string, OpTestVector[]> = {};
    for (const f of readdirSync(`${root}/vocab`).filter((n) => n.endsWith(".test.json"))) {
      files[f] = JSON.parse(readFileSync(`${root}/vocab/${f}`, "utf8")) as OpTestVector[];
    }
    return files;
  };

  test("quantity is the one public vocabulary and holds the nine ops, each with a category and a use-when", async () => {
    const bundle = await loader.loadBundle("all", ["math", "qty"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["quantity"],
      warn: () => undefined,
    });
    expect(catalogue.ops.map((o) => o.qname).sort()).toEqual(OPS.map((n) => `quantity:${n}`));
    for (const op of catalogue.ops) expect(op.category ?? "", op.qname).toBe("Units");
  });

  test("every op has a use-when of at most 160 code points and an expects of at most 64, and a see-also with no cycle", () => {
    const source = readFileSync(`${root}/vocab/quantity.fth`, "utf8");
    const metas = [...source.matchAll(/^META: (\S+)\n([\s\S]*?)^;$/gm)];
    expect(metas.map((m) => m[1]).sort()).toEqual([...OPS]);
    const seeAlso = new Map<string, string[]>();
    for (const m of metas) {
      const body = m[2] as string;
      const useWhen = /use-when "(.*)" ;/.exec(body)?.[1] ?? "";
      const expects = /expects "(.*)" ;/.exec(body)?.[1] ?? "";
      expect(useWhen.length, `${m[1]} use-when`).toBeGreaterThan(0);
      expect([...useWhen].length, `${m[1]} use-when`).toBeLessThanOrEqual(160);
      expect([...expects].length, `${m[1]} expects`).toBeGreaterThan(0);
      expect([...expects].length, `${m[1]} expects`).toBeLessThanOrEqual(64);
      seeAlso.set(
        m[1] as string,
        (/see-also (.*) ;/.exec(body)?.[1] ?? "").split(" ").filter(Boolean),
      );
    }
    // a depth-first walk finds no cycle, and every name is an op
    const state = new Map<string, number>();
    const visit = (n: string): void => {
      expect(OPS, n).toContain(n);
      expect(state.get(n), `see-also cycle at ${n}`).not.toBe(1);
      if (state.get(n) === 2) return;
      state.set(n, 1);
      for (const next of seeAlso.get(n) ?? []) visit(next);
      state.set(n, 2);
    };
    for (const n of OPS) visit(n);
  });

  test("every vector passes and every op has one; the internal vocabularies have no vector file", async () => {
    const bundle = await loader.loadBundle("all", ["math", "qty"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["quantity", "hms"],
      warn: () => undefined,
    });
    const files = vectorFiles();
    expect(Object.keys(files)).toEqual(["hms.test.json", "quantity.test.json"]);
    const report = await runOpVectors({ baker, catalogue, files });
    expect(report.failures).toEqual([]);
    expect(report.total).toBeGreaterThanOrEqual(75);
    expect(report.passed).toBe(report.total);
    expect(report.uncovered).toEqual([]);
  });

  test("every op has an exact success vector and an error vector, except that every vector names its params", () => {
    const ops = new Set(vectors.map((v) => v.op));
    expect([...ops].sort()).toEqual(OPS.map((n) => `quantity:${n}`));
    for (const op of ops) {
      const mine = vectors.filter((v) => v.op === op);
      expect(
        mine.some((v) => v.expect.error === undefined),
        op,
      ).toBe(true);
      expect(
        mine.some((v) => v.expect.error !== undefined),
        op,
      ).toBe(true);
    }
    for (const v of vectors) expect(v.params, v.name).toBeTypeOf("object");
  });
});

// ---- the oracle: exact rationals on bigints, a unit table from the definitions, a unit expression parser ----

type Q = readonly [bigint, bigint];
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
const q = (n: bigint, d = 1n): Q => {
  const g = gcd(n, d) || 1n;
  const s = d < 0n ? -1n : 1n;
  return [(s * n) / g, (s * d) / g];
};
const qadd = (a: Q, b: Q): Q => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const qmul = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
const qdiv = (a: Q, b: Q): Q => q(a[0] * b[1], a[1] * b[0]);
const qpow = (a: Q, e: number): Q => {
  let r = q(1n);
  for (let i = 0; i < Math.abs(e); i++) r = qmul(r, e > 0 ? a : q(a[1], a[0]));
  return r;
};
const qText = (a: Q): string => (a[1] === 1n ? `${a[0]}` : `${a[0]}/${a[1]}`);

/** A real number as written in a quantity: an integer, `n/d`, or a decimal with a point and/or an exponent. */
function parseNumber(t: string): Q {
  const m = /^(-?)(\d+)(?:\/(\d+)|(?:\.(\d+))?(?:[eE]([+-]?\d+))?)$/.exec(t.trim());
  if (m === null) throw new Error(`not a number: ${t}`);
  const sign = m[1] === "-" ? -1n : 1n;
  if (m[3] !== undefined) return q(sign * BigInt(m[2] as string), BigInt(m[3]));
  const frac = m[4] ?? "";
  const e = Number(m[5] ?? "0") - frac.length;
  const digits = BigInt((m[2] as string) + frac);
  return e >= 0 ? q(sign * digits * 10n ** BigInt(e)) : q(sign * digits, 10n ** BigInt(-e));
}

/** The units the vectors use, from their definitions: the factor to the coherent SI unit and the dimension exponents
 * L M T I Th N J (the temperature scales' offsets are handled where they matter, by `toKelvin` and `fromKelvin`). */
const UNITS: Record<string, { f: Q; dim: readonly number[] }> = {
  m: { f: q(1n), dim: [1, 0, 0, 0, 0, 0, 0] },
  km: { f: q(1000n), dim: [1, 0, 0, 0, 0, 0, 0] },
  ft: { f: q(3048n, 10000n), dim: [1, 0, 0, 0, 0, 0, 0] }, // the international foot, 0.3048 m
  mi: { f: q(5280n * 3048n, 10000n), dim: [1, 0, 0, 0, 0, 0, 0] }, // 5280 ft
  kg: { f: q(1n), dim: [0, 1, 0, 0, 0, 0, 0] },
  lb: { f: q(45359237n, 100000000n), dim: [0, 1, 0, 0, 0, 0, 0] }, // 0.45359237 kg
  s: { f: q(1n), dim: [0, 0, 1, 0, 0, 0, 0] },
  min: { f: q(60n), dim: [0, 0, 1, 0, 0, 0, 0] },
  h: { f: q(3600n), dim: [0, 0, 1, 0, 0, 0, 0] },
  A: { f: q(1n), dim: [0, 0, 0, 1, 0, 0, 0] },
  K: { f: q(1n), dim: [0, 0, 0, 0, 1, 0, 0] },
  degC: { f: q(1n), dim: [0, 0, 0, 0, 1, 0, 0] },
  degF: { f: q(5n, 9n), dim: [0, 0, 0, 0, 1, 0, 0] },
  N: { f: q(1n), dim: [1, 1, -2, 0, 0, 0, 0] }, // kg m / s^2
  Pa: { f: q(1n), dim: [-1, 1, -2, 0, 0, 0, 0] }, // N / m^2
  atm: { f: q(101325n), dim: [-1, 1, -2, 0, 0, 0, 0] },
  Wh: { f: q(3600n), dim: [2, 1, -2, 0, 0, 0, 0] }, // 1 W * 3600 s
  ohm: { f: q(1n), dim: [2, 1, -3, -2, 0, 0, 0] }, // V / A
  rad: { f: q(1n), dim: [0, 0, 0, 0, 0, 0, 0] },
  "1": { f: q(1n), dim: [0, 0, 0, 0, 0, 0, 0] },
};
const DIM_NAMES = ["L", "M", "T", "I", "Th", "N", "J"];
const SI = ["m", "kg", "s", "A", "K", "mol", "cd"];

type Terms = Map<string, number>;
const addTerms = (a: Terms, b: Terms, sign: 1 | -1): Terms => {
  const r = new Map(a);
  for (const [k, e] of b) {
    const n = (r.get(k) ?? 0) + sign * e;
    if (n === 0) r.delete(k);
    else r.set(k, n);
  }
  return r;
};

/** A unit expression `m/s^2`, `J/(kg*K)`, `1` as exponents of its symbols, written left to right as the base library reads. */
function parseUnit(t: string): Terms {
  let i = 0;
  const peek = (): string => t[i] ?? "";
  function term(): Terms {
    let base: Terms;
    if (peek() === "(") {
      i++;
      base = expr();
      i++; // )
    } else {
      const m = /^[A-Za-z0-9]+/.exec(t.slice(i));
      if (m === null) throw new Error(`bad unit ${t}`);
      i += m[0].length;
      base = m[0] === "1" ? new Map() : new Map([[m[0], 1]]);
    }
    if (peek() === "^") {
      i++;
      const m = /^-?\d+/.exec(t.slice(i)) as RegExpExecArray;
      i += m[0].length;
      const e = Number(m[0]);
      return new Map([...base].map(([k, v]) => [k, v * e]));
    }
    return base;
  }
  function expr(): Terms {
    let acc = term();
    while (peek() === "*" || peek() === "/") {
      const op = peek();
      i++;
      acc = addTerms(acc, term(), op === "*" ? 1 : -1);
    }
    return acc;
  }
  const r = expr();
  if (i !== t.length) throw new Error(`trailing unit text in ${t}`);
  return r;
}

/** The canonical text of a unit: positive symbols by code point joined by `*`, then each negative one after a `/`. */
function unitText(t: Terms): string {
  const keys = [...t.keys()].sort();
  const pos = keys.filter((k) => (t.get(k) as number) > 0);
  const neg = keys.filter((k) => (t.get(k) as number) < 0);
  const p = (k: string, e: number): string => (e === 1 ? k : `${k}^${e}`);
  const num = pos.length === 0 ? "1" : pos.map((k) => p(k, t.get(k) as number)).join("*");
  return num + neg.map((k) => `/${p(k, -(t.get(k) as number))}`).join("");
}

interface Ent {
  v: Q;
  terms: Terms;
}
const parseQty = (t: string): Ent => {
  const m = /^(.*)\[(.*)\]$/s.exec(t.trim());
  if (m === null) throw new Error(`not a quantity: ${t}`);
  return { v: parseNumber(m[1] as string), terms: parseUnit(m[2] as string) };
};
const factorOf = (terms: Terms): Q => {
  let f = q(1n);
  for (const [k, e] of terms) f = qmul(f, qpow((UNITS[k] ?? fail(k)).f, e));
  return f;
};
const dimOf = (terms: Terms): number[] => {
  const d = [0, 0, 0, 0, 0, 0, 0];
  for (const [k, e] of terms)
    (UNITS[k] ?? fail(k)).dim.forEach((x, j) => (d[j] = (d[j] as number) + x * e));
  return d;
};
function fail(k: string): never {
  throw new Error(`the oracle has no unit ${k}`);
}
const dimText = (d: number[]): string => {
  const parts = d.flatMap((e, j) =>
    e === 0 ? [] : [e === 1 ? DIM_NAMES[j] : `${DIM_NAMES[j]}^${e}`],
  );
  return parts.length === 0 ? "1" : parts.join(" ");
};
const siTerms = (d: number[]): Terms =>
  new Map(d.flatMap((e, j): [string, number][] => (e === 0 ? [] : [[SI[j] as string, e]])));

/** The coherent value of v in a unit that may be a temperature scale: kelvin = v + 273.15 (degC), (v - 32) 5/9 + 273.15 (degF). */
const toCoherent = (v: Q, unit: string): Q =>
  unit === "degC"
    ? qadd(v, q(27315n, 100n))
    : unit === "degF"
      ? qadd(qmul(qadd(v, q(-32n)), q(5n, 9n)), q(27315n, 100n))
      : qmul(v, factorOf(parseUnit(unit)));
const fromCoherent = (k: Q, unit: string): Q =>
  unit === "degC"
    ? qadd(k, q(-27315n, 100n))
    : unit === "degF"
      ? qadd(qmul(qadd(k, q(-27315n, 100n)), q(9n, 5n)), q(32n))
      : qdiv(k, factorOf(parseUnit(unit)));

/** A value as the text of the result: a fraction, or the nearest double when `decimal` (whole doubles keep `.0`). */
function show(v: Q, decimal: boolean): string {
  if (!decimal) return qText(v);
  if (v[1] === 1n) return `${v[0]}.0`;
  return String(Number(v[0]) / Number(v[1]));
}

const OFFSET = /deg[CF]/;
const isReal = (t: string): boolean => !t.includes("(") && !/\bdeg\b|\brad\b|grad/.test(t);

/** The expected text of a vector, or null where the oracle does not cover it (complex values and angles). */
function oracle(v: Vector): string | null {
  const text = v.input.value.trim();
  if (!/\[.*\]$/s.test(text) || !isReal(text)) return null;
  // a decimal point or an exponent in a value makes it a num (MATH.md section 6.2), and a num result prints as a decimal
  const numeric = (s: string): boolean => /^[^[]*[.eE][^[]*\[/.test(s.trim());
  const decimal =
    v.params.as === "decimal" || numeric(text) || (v.params.b !== undefined && numeric(v.params.b));
  switch (v.op) {
    case "quantity:convert": {
      const a = parseQty(text);
      const to = v.params.to as string;
      const unit = Object.keys(UNITS).includes(a.terms.keys().next().value as string)
        ? [...a.terms.keys()].join("*")
        : "";
      void unit;
      const fromName = /\[(.*)\]$/s.exec(text)?.[1] as string;
      const coherent = toCoherent(a.v, fromName);
      const same = dimText(dimOf(parseUnit(fromName))) === dimText(dimOf(parseUnit(to)));
      if (!same) return null;
      return `${show(fromCoherent(coherent, to), decimal)}[${unitText(parseUnit(to))}]`;
    }
    case "quantity:base": {
      const a = parseQty(text);
      const fromName = /\[(.*)\]$/s.exec(text)?.[1] as string;
      const k = toCoherent(a.v, fromName);
      const terms = siTerms(dimOf(a.terms));
      return terms.size === 0 ? show(k, decimal) : `${show(k, decimal)}[${unitText(terms)}]`;
    }
    case "quantity:arith": {
      const b = v.params.b as string;
      if (!isReal(b) || OFFSET.test(text) || OFFSET.test(b) || !/\[.*\]$/s.test(b)) return null;
      const x = parseQty(text);
      const y = parseQty(b);
      const dx = dimText(dimOf(x.terms));
      const dy = dimText(dimOf(y.terms));
      const op = v.params.op ?? "add";
      if (op === "add" || op === "sub") {
        if (dx !== dy) return null;
        const yInX = qdiv(qmul(y.v, factorOf(y.terms)), factorOf(x.terms));
        const r = op === "add" ? qadd(x.v, yInX) : qadd(x.v, qmul(yInX, q(-1n)));
        return `${show(r, decimal)}[${unitText(x.terms)}]`;
      }
      if (qdiv(y.v, q(1n))[0] === 0n && op === "div") return null; // division by zero
      const terms = addTerms(x.terms, y.terms, op === "mul" ? 1 : -1);
      const val = op === "mul" ? qmul(x.v, y.v) : qdiv(x.v, y.v);
      if (dimText(dimOf(terms)) === "1" && terms.size > 0) {
        // a pure ratio of unlike prefixes: a plain number scaled by the factor of the unit record
        return show(qmul(val, factorOf(terms)), decimal);
      }
      return terms.size === 0 ? show(val, decimal) : `${show(val, decimal)}[${unitText(terms)}]`;
    }
    case "quantity:dimension":
      return dimText(dimOf(parseQty(text).terms));
    case "quantity:unit":
      return unitText(parseQty(text).terms);
    case "quantity:value":
      return text.slice(0, text.indexOf("["));
    default:
      return null;
  }
}

describe("the oracle recomputes the vectors", () => {
  test("every real-valued convert, base, arith, dimension, unit and value vector equals the oracle", () => {
    let checked = 0;
    const perOp = new Map<string, number>();
    for (const v of vectors) {
      if (v.expect.value === undefined) continue;
      const expected = oracle(v);
      if (expected === null) continue;
      expect(v.expect.value, v.name).toBe(expected);
      checked += 1;
      perOp.set(v.op, (perOp.get(v.op) ?? 0) + 1);
    }
    expect(checked).toBeGreaterThanOrEqual(40);
    for (const op of ["convert", "base", "arith", "dimension", "unit", "value"]) {
      expect(perOp.get(`quantity:${op}`) ?? 0, op).toBeGreaterThanOrEqual(3);
    }
  });

  test("the temperature identities of the definition: 100 degC = 373.15 K = 212 degF, and the round trip", () => {
    expect(qText(toCoherent(q(100n), "degC"))).toBe("7463/20"); // 373.15
    expect(qText(toCoherent(q(212n), "degF"))).toBe("7463/20");
    expect(qText(fromCoherent(toCoherent(q(100n), "degC"), "degF"))).toBe("212");
    expect(qText(factorOf(parseUnit("mi")))).toBe("201168/125"); // 1609.344 m
    expect(qText(factorOf(parseUnit("lb")))).toBe("45359237/100000000");
  });

  test("every exact convert is undone by converting back", async () => {
    for (const [text, to] of [
      ["5280[ft]", "mi"],
      ["1[mi]", "km"],
      ["1[lb]", "kg"],
      ["100[degC]", "degF"],
      ["-40[degC]", "degF"],
      ["36[km/h]", "m/s"],
      ["1/3[h]", "min"],
    ] as const) {
      const unit = /\[(.*)\]$/.exec(text)?.[1] as string;
      const there = await out("convert", text, { to });
      expect(there, text).not.toMatch(/^error/);
      expect(await out("convert", there, { to: unit }), text).toBe(text);
    }
  });
});

describe("the constants of the library, from the text of its source", () => {
  const source = readFileSync(`${root}/src/tables/constants.unitlib`, "utf8");
  const section = source.slice(source.indexOf("[const]"));
  const lines = section
    .split("\n")
    .map((l) => /^([A-Za-z_0-9]+) = ([^[]+)\[(.*?)\](?: \{(.*)\})?$/.exec(l))
    .filter((m): m is RegExpExecArray => m !== null);

  test("the library has the seven defining constants and the measured ones", () => {
    const names = lines.map((m) => m[1]);
    for (const n of ["dnu_Cs", "c0", "h_P", "e_c", "k_B", "N_A", "K_cd", "G_N", "alpha"]) {
      expect(names).toContain(n);
    }
    expect(lines.length).toBeGreaterThanOrEqual(20);
  });

  test("every constant prints its number, its unit, and its year and uncertainty when it has them", async () => {
    for (const m of lines) {
      const [, name, value, unit, attrs] = m as unknown as [
        string,
        string,
        string,
        string,
        string?,
      ];
      if (name === "sigma_SB") continue; // carries pi: a decimal, covered by the test below
      const exact = parseNumber(value);
      const num = exact[1] === 1n ? `${exact[0]}` : String(Number(value));
      const bracket = unit === "1" ? "" : `[${unitText(parseUnit(unit))}]`;
      const lead = `${num}${bracket}`;
      let expected = lead;
      if (attrs !== undefined) {
        const year = /year=(\d+)/.exec(attrs)?.[1];
        const u = /u=([^,}]+)/.exec(attrs)?.[1];
        const parts = [
          ...(year === undefined ? [] : [`year=${year}`]),
          ...(u === undefined ? [] : [`u=${String(Number(u))}${bracket}`]),
        ];
        expected = `${lead}\n${parts.join(", ")}`;
      }
      expect(await out("constant", name), name).toBe(expected);
    }
  });

  test("the Stefan-Boltzmann constant is the decimal 5.670374419e-8 W/(m^2 K^4) to 15 digits", async () => {
    // sigma = 2 pi^5 k^4 / (15 h^3 c^2), computed here in doubles from the defining constants
    const k = 1.380649e-23;
    const h = 6.62607015e-34;
    const c = 299792458;
    const sigma = (2 * Math.PI ** 5 * k ** 4) / (15 * h ** 3 * c ** 2);
    const text = await out("constant", "sigma_SB");
    const m = /^(.*)\[W\/K\^4\/m\^2\]$/.exec(text);
    expect(m).not.toBeNull();
    expect(Math.abs(Number(m?.[1]) / sigma - 1)).toBeLessThan(1e-12);
  });

  test("the exact constants satisfy the relations that define them", async () => {
    const num = async (name: string): Promise<number> =>
      Number((await out("constant", name)).split("[")[0]);
    expect(await num("R_gas")).toBeCloseTo((await num("k_B")) * (await num("N_A")), 12);
    expect(
      Math.abs((await num("F_C")) / ((await num("e_c")) * (await num("N_A"))) - 1),
    ).toBeLessThan(1e-15);
  });
});

describe("options of the run change no op: a quantity names its unit (MD19)", () => {
  const combos: Options[] = [
    {},
    { "math.mode": "approx" },
    { "math.angle": "deg" },
    { "math.mode": "approx", "math.angle": "deg" },
    { "math.complex": false },
  ];
  const cases: [string, string, Record<string, string>, string][] = [
    ["convert", "90[deg]", { to: "rad" }, "1.5707963267948966[rad]"],
    ["convert", "5280[ft]", { to: "mi" }, "1[mi]"],
    ["convert", "100[degC]", { to: "degF" }, "212[degF]"],
    ["base", "90[deg]", {}, "1.5707963267948966"],
    ["arith", "1[m]", { b: "3[s]", op: "div" }, "1/3[m/s]"],
    ["arith", "(3+4i)[ohm]", { b: "2[A]", op: "mul" }, "(6+8i)[A*ohm]"],
    ["arith", "90[deg]", { b: "1[rad]", op: "add" }, "147.29577951308232[deg]"], // 90 + 180/pi
    ["value", "(3+4i)[ohm]", {}, "3+4i"],
    ["constant", "c0", {}, "299792458[m/s]"],
  ];
  test.each(cases)(
    "%s %s gives the same text under every option",
    async (op, input, params, expected) => {
      const results: string[] = [];
      for (const o of combos) results.push(await out(op, input, params, o)); // one run at a time
      for (const r of results) expect(r).toBe(results[0]);
      expect(results[0]).toBe(expected);
    },
  );
});

describe("errors keep the kind's codes and offsets", () => {
  test("a text that is not a quantity is E_COERCE with the offset of the first wrong character", async () => {
    const e = await failure("convert", "2 m", { to: "m" });
    expect(e.code).toBe("E_COERCE");
    expect(e.detail).toMatchObject({ offset: 1, kind: "qty" }); // the space after the 2
    expect(e.message).toMatch(/\[ is expected/);
    // the data input is trimmed first, so a line break after the quantity is no error
    expect(await out("convert", "1[km]\n", { to: "m" })).toBe("1000[m]");
    expect((await failure("base", "5")).code).toBe("E_COERCE");
    const u = await failure("convert", "2[furlong]", { to: "m" });
    expect(u.code).toBe("E_COERCE");
    expect(u.detail).toMatchObject({ offset: 2, symbol: "furlong" }); // the offset is in the trimmed text
    expect((await failure("convert", "\n  2 m\n", { to: "m" })).detail).toMatchObject({
      offset: 1,
    });
  });

  test("a dimension mismatch is E_UNITS with both dimensions in the detail", async () => {
    const e = await failure("arith", "3[m]", { b: "3[s]", op: "add" });
    expect(e.code).toBe("E_UNITS");
    expect(e.detail).toMatchObject({ dimension: { left: "L", right: "T" } });
    const c = await failure("convert", "3[m]", { to: "s" });
    expect(c.code).toBe("E_UNITS");
  });

  test("an offset unit in arithmetic is E_TYPE, with a complex value too; division by zero is E_DIV_ZERO", async () => {
    expect((await failure("arith", "1[degC]", { b: "1[degC]", op: "add" })).code).toBe("E_TYPE");
    expect((await failure("arith", "1[degC]", { b: "2[K]", op: "mul" })).code).toBe("E_TYPE");
    expect((await failure("convert", "(1+2i)[degC]", { to: "K" })).code).toBe("E_TYPE");
    expect((await failure("arith", "1[m]", { b: "0[s]", op: "div" })).code).toBe("E_DIV_ZERO");
  });

  test("an unknown constant or target unit is E_RANGE", async () => {
    expect((await failure("constant", "nope")).code).toBe("E_RANGE");
    expect((await failure("convert", "1[m]", { to: "nope" })).code).toBe("E_RANGE");
  });

  test("a quantity with a limit-breaking unit is E_LIMIT_VALUE", async () => {
    expect((await failure("convert", "1[m^17]", { to: "m^17" })).code).toBe("E_LIMIT_VALUE");
  });

  test("a bad op or as choice is refused before the op runs", async () => {
    const r = await bake("arith", "1[m]", { b: "1[m]", op: "pow" });
    expect(r.ok).toBe(false);
    const s = await bake("convert", "1[m]", { to: "m", as: "binary" });
    expect(s.ok).toBe(false);
  });
});

describe("temperatures and their differences", () => {
  test("a change by the difference gives the temperature back, on any two scales", async () => {
    const temperatures = ["-40[degC]", "71/3[degC]", "451[degF]", "0[K]", "300[K]", "500[degR]"];
    for (const t of temperatures) {
      for (const from of temperatures) {
        const by = await out("temperature-difference", t, { from });
        const back = await out("temperature-change", from, { by });
        const unit = /\[(.*)\]/.exec(from)?.[1] ?? "";
        expect(back, `${from} to ${t}`).toBe(await out("convert", t, { to: unit }));
      }
    }
  });

  test("only a temperature, and a result of absolute zero or more", async () => {
    expect((await failure("temperature-difference", "1[K]", { from: "1[m]" })).code).toBe(
      "E_UNITS",
    );
    expect((await failure("temperature-change", "20[degC]", { by: "5[m]" })).code).toBe("E_UNITS");
    expect(await out("temperature-change", "5[K]", { by: "-5[degC]" })).toBe("0[K]");
    expect((await failure("temperature-change", "5[K]", { by: "-6[K]" })).code).toBe("E_RANGE");
  });
});
