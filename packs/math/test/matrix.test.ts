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
 * The `matrix` kind through a real runtime with the math pack loaded (MATH.md sections 4.2, 5.3 to 5.7 and 6.1): the T3
 * trace exactly, dispatch and the decline rule (a toy unranked kind, a higher toy kind), arithmetic and the product
 * against an independent oracle over fractions and Gaussian fractions on seeded exact matrices (associativity,
 * distributivity, both operand orders), the vector rules, `pow`, the structure words, the words of `vocab/matrix.fth`,
 * the limits (cells, side, untrusted), the nesting depth of `ctx.generic`, the charge, and the options.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { ext, extText, int, list, registerExtKind } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { parseMatrix } from "../src/kinds/matrix/payload.js";
import type { MatrixPayload } from "../src/kinds/matrix/payload.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { low, none, registerToyKinds } from "./helpers/toy-kinds.js";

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
  registerToyKinds();
  // A toy kind with a rank above `matrix`, which every matrix method must decline.
  registerExtKind({
    kind: "tw-top",
    rank: 60,
    equals: (a: unknown, b: unknown) => a === b,
    sizeOf: () => 16,
    toText: (p: unknown) => String(p),
  });
});

interface RunOpts {
  readonly options?: Readonly<Record<string, string | number | boolean>>;
  readonly limits?: Partial<Limits>;
  readonly stack?: readonly Value[];
}

const text = (v: Value): string =>
  v.tag === "ext"
    ? `${v.kind}:${extText(v.kind, v.v)}`
    : v.tag === "list"
      ? `[${v.v.map(text).join(" ")}]`
      : v.tag === "bool"
        ? String(v.v)
        : `${v.tag}:${String(v.v)}`;

async function stackOf(src: string, o: RunOpts = {}): Promise<string> {
  const r = await rt.run(src, o);
  return r.ok ? r.stack.map(text).join(" ") : `error ${r.error.code}`;
}

async function errorOf(src: string, o: RunOpts = {}): Promise<RunResult & { ok: false }> {
  const r = await rt.run(src, o);
  if (r.ok) throw new Error(`expected an error from ${src}, got ${r.stack.map(text).join(" ")}`);
  return r;
}

async function valueOf(src: string, o: RunOpts = {}): Promise<Value> {
  const r = await rt.run(src, o);
  if (!r.ok) throw new Error(`${src}: ${r.error.code} ${r.error.message}`);
  if (r.stack.length !== 1) throw new Error(`${src}: ${r.stack.length} values`);
  return r.stack[0] as Value;
}

/** The matrix text of a program's single result: `[[1, 2], [3, 4]]`. */
async function matrixText(src: string, o: RunOpts = {}): Promise<string> {
  const v = await valueOf(src, o);
  if (v.tag !== "ext" || v.kind !== "matrix") throw new Error(`${src}: not a matrix: ${text(v)}`);
  return extText("matrix", v.v);
}

// ---------------------------------------------------------------------------------------------
// The oracle: Gaussian fractions (pairs of fractions) with bigint arithmetic, independent of the pack
// ---------------------------------------------------------------------------------------------

interface Q {
  readonly n: bigint;
  readonly d: bigint;
}
interface G {
  readonly re: Q;
  readonly im: Q;
}
const gcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
};
const q = (n: bigint, d = 1n): Q => {
  const g = gcd(n, d) || 1n;
  const s = d < 0n ? -1n : 1n;
  return { n: (s * n) / g, d: (s * d) / g };
};
const qAdd = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
const qSub = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
const qMul = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);
const gAdd = (a: G, b: G): G => ({ re: qAdd(a.re, b.re), im: qAdd(a.im, b.im) });
const gMul = (a: G, b: G): G => ({
  re: qSub(qMul(a.re, b.re), qMul(a.im, b.im)),
  im: qAdd(qMul(a.re, b.im), qMul(a.im, b.re)),
});
const zero: G = { re: q(0n), im: q(0n) };
const qText = (a: Q): string => (a.d === 1n ? String(a.n) : `${a.n}/${a.d}`);
/** The text of a Gaussian fraction in the text form of its demoted kind (the pack's own form). */
const gText = (a: G): string => {
  if (a.im.n === 0n) return qText(a.re);
  const mag = (x: Q): string => qText(q(x.n < 0n ? -x.n : x.n, x.d));
  const im = a.im.n === 1n && a.im.d === 1n ? "" : a.im.n === -1n && a.im.d === 1n ? "" : mag(a.im);
  const head = a.re.n === 0n ? "" : qText(a.re);
  return `${head}${a.im.n < 0n ? "-" : head === "" ? "" : "+"}${im}i`;
};
type GM = readonly (readonly G[])[];
const gmMul = (a: GM, b: GM): GM =>
  a.map((row) =>
    (b[0] as readonly G[]).map((_, j) =>
      row.reduce((acc, x, k) => gAdd(acc, gMul(x, (b[k] as readonly G[])[j] as G)), zero),
    ),
  );
const gmAdd = (a: GM, b: GM): GM =>
  a.map((row, i) => row.map((x, j) => gAdd(x, (b[i] as readonly G[])[j] as G)));
const gmText = (a: GM): string => `[[${a.map((r) => r.map(gText).join(", ")).join("], [")}]]`;

function genG(rng: Rng, complex: boolean): G {
  const part = (): Q => q(BigInt(rng.int(-6, 6)), BigInt(rng.pick([1, 1, 2, 3, 4, 6])));
  return { re: part(), im: complex ? part() : q(0n) };
}
const genGM = (rng: Rng, r: number, c: number, complex: boolean): GM =>
  Array.from({ length: r }, () => Array.from({ length: c }, () => genG(rng, complex)));

/** The `matrix` value of an oracle matrix, built through the text form. */
const toValue = (m: GM): Value => ext("matrix", parseMatrix(gmText(m)));

// ---------------------------------------------------------------------------------------------
// Trace T3 and the literal
// ---------------------------------------------------------------------------------------------

describe("trace T3 of MATH.md section 5.7", () => {
  test("a matrix of cplx with rat parts times a cplx scalar", async () => {
    const src = 'matrix"[[1/2+3/4i, 2], [0, 1/3]]" cplx"1+i" *';
    expect(await matrixText(src)).toBe("[[-1/4+5/4i, 2+2i], [0, 1/3+1/3i]]");
    const v = (await valueOf(src)).v as MatrixPayload;
    // The cell kinds: cplx, cplx, the demoted int 0, cplx.
    expect(v.cells.map((c) => (c.tag === "ext" ? c.kind : c.tag))).toEqual([
      "cplx",
      "cplx",
      "int",
      "cplx",
    ]);
    expect(v.cells[2]).toEqual(int(0));
    expect(v.rows).toBe(2);
    expect(v.cols).toBe(2);
  });

  test("the scalar on the left gives the same cells, and a matrix is never demoted (1x1)", async () => {
    expect(await matrixText('cplx"1+i" matrix"[[1/2+3/4i, 2], [0, 1/3]]" *')).toBe(
      "[[-1/4+5/4i, 2+2i], [0, 1/3+1/3i]]",
    );
    expect(await stackOf('matrix"[[2]]" 3 *')).toBe("matrix:[[6]]");
    expect(await stackOf('matrix"[[2]]" matrix"[[3]]" *')).toBe("matrix:[[6]]");
  });

  test("the chain of dispatches stays inside the nesting cap of 32 (matrix, cplx, rat is depth 3)", async () => {
    const r = await rt.run('matrix"[[1/2+3/4i, 2], [0, 1/3]]" cplx"1+i" *');
    expect(r.ok).toBe(true);
    // 4 cells: one generic call per cell and, inside cplx, one per part operation; deterministic and small.
    expect(r.steps).toBeGreaterThan(4);
  });
});

describe("the literal, equality and the text form through the language", () => {
  test("the literal builds a matrix or a vector, = compares by shape, flag and cells", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]"')).toBe("matrix:[[1, 2], [3, 4]]");
    expect(await stackOf('matrix"[1 2 3]"')).toBe("matrix:[1 2 3]");
    expect(await stackOf('matrix"[[1,2],[3,4]]" matrix"[[1 2], [3 4]]" =')).toBe("true");
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix"[[1, 2], [3, 5]]" =')).toBe("false");
    expect(await stackOf('matrix"[1 2 3]" matrix"[[1, 2, 3]]" =')).toBe("false");
    expect(await stackOf('matrix"[[1]]" 1 =')).toBe("false");
    expect(await stackOf('matrix"[[1.0]]" matrix"[[1]]" =')).toBe("false");
  });

  test("a bad literal is E_SYNTAX at compile time, as for rat and cplx (the kind's E_COERCE is in the unit tests)", async () => {
    for (const bad of ["[[1, 2], [3]]", "[]", "[[]]", "[[1, [2]]]", "[[1, x]]", "1 2"]) {
      const r = await errorOf(`matrix"${bad}"`);
      expect(r.error.code, bad).toBe("E_SYNTAX");
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Arithmetic against the oracle
// ---------------------------------------------------------------------------------------------

describe("arithmetic against an independent oracle over fractions and Gaussian fractions", () => {
  test("the product of seeded exact matrices, real and complex, equals the oracle", async () => {
    const rng = createRng(2301);
    for (let t = 0; t < 40; t++) {
      const complex = t % 2 === 1;
      const [r, n, c] = [rng.int(1, 4), rng.int(1, 4), rng.int(1, 4)];
      const a = genGM(rng, r, n, complex);
      const b = genGM(rng, n, c, complex);
      const got = await rt.run("*", { stack: [toValue(a), toValue(b)] });
      expect(got.ok, `case ${t}`).toBe(true);
      if (!got.ok) continue;
      expect(text(got.stack[0] as Value), `case ${t}`).toBe(`matrix:${gmText(gmMul(a, b))}`);
    }
  });

  test("associativity and distributivity hold exactly", async () => {
    const rng = createRng(2302);
    for (let t = 0; t < 25; t++) {
      const complex = t % 3 === 0;
      const [p, q2, r, s] = [rng.int(1, 3), rng.int(1, 3), rng.int(1, 3), rng.int(1, 3)];
      const a = genGM(rng, p, q2, complex);
      const b = genGM(rng, q2, r, complex);
      const c = genGM(rng, r, s, complex);
      const ab = await valueOf("*", { stack: [toValue(a), toValue(b)] });
      const bc = await valueOf("*", { stack: [toValue(b), toValue(c)] });
      const left = await valueOf("*", { stack: [ab, toValue(c)] });
      const right = await valueOf("*", { stack: [toValue(a), bc] });
      expect(text(left), `assoc ${t}`).toBe(text(right));
      expect(text(left), `oracle ${t}`).toBe(`matrix:${gmText(gmMul(gmMul(a, b), c))}`);
      // A (B + C') = A B + A C' with C' of the shape of B.
      const c2 = genGM(rng, q2, r, complex);
      const sum = await valueOf("+", { stack: [toValue(b), toValue(c2)] });
      const l = await valueOf("*", { stack: [toValue(a), sum] });
      const ac = await valueOf("*", { stack: [toValue(a), toValue(c2)] });
      const rr = await valueOf("+", { stack: [ab, ac] });
      expect(text(l), `distrib ${t}`).toBe(text(rr));
      expect(text(l)).toBe(`matrix:${gmText(gmMul(a, gmAdd(b, c2)))}`);
    }
  });

  test("+, -, neg elementwise, with mixed cell kinds", async () => {
    expect(await stackOf('matrix"[[1, 1/2], [2+i, 0.5]]" matrix"[[2, 1/2], [1-i, 0.5]]" +')).toBe(
      "matrix:[[3, 1], [3, 1.0]]",
    );
    expect(await stackOf('matrix"[[1, 1/2], [2+i, 0.5]]" matrix"[[2, 1/2], [1-i, 0.5]]" -')).toBe(
      "matrix:[[-1, 0], [1+2i, 0.0]]",
    );
    expect(await stackOf('matrix"[[1, -1/2], [2+i, 0.5]]" neg')).toBe(
      "matrix:[[-1, 1/2], [-2-i, -0.5]]",
    );
    expect(await stackOf('matrix"[1 2 3]" matrix"[3 2 1]" +')).toBe("matrix:[4 4 4]");
  });

  test("a scalar broadcasts for * and /, on either side; + and - decline it", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" 2 *')).toBe("matrix:[[2, 4], [6, 8]]");
    expect(await stackOf('2 matrix"[[1, 2], [3, 4]]" *')).toBe("matrix:[[2, 4], [6, 8]]");
    expect(await stackOf('matrix"[[1/2, 2]]" rat"2/3" *')).toBe("matrix:[[1/3, 4/3]]");
    expect(await stackOf('matrix"[[1.5, 2]]" 2 *')).toBe("matrix:[[3.0, 4]]");
    expect(await stackOf('matrix"[[1/2, 2]]" 2 /')).toBe("matrix:[[1/4, 1.0]]");
    expect(await stackOf('matrix"[[1, 2]]" 2 +')).toBe("error E_TYPE");
    expect(await stackOf('2 matrix"[[1, 2]]" -')).toBe("error E_TYPE");
    expect(await stackOf('matrix"[[1, 2]]" 0 /')).toBe("error E_DIV_ZERO");
  });

  test("a matrix divisor is E_TYPE with a hint to solve and inv", async () => {
    for (const src of [
      'matrix"[[1, 2]]" matrix"[[1, 2]]" /',
      '2 matrix"[[1, 2]]" /',
      'matrix"[[1, 2]]" matrix"[1 2]" /',
    ]) {
      const r = await errorOf(src);
      expect(r.error.code, src).toBe("E_TYPE");
      expect(r.error.message, src).toContain("matrix:solve");
    }
  });

  test("a shape mismatch is E_RANGE with detail.shape", async () => {
    const r = await errorOf('matrix"[[1, 2], [3, 4]]" matrix"[[1, 2, 3]]" +');
    expect(r.error.code).toBe("E_RANGE");
    expect(r.error.detail).toMatchObject({ shape: { left: [2, 2], right: [1, 3] } });
    const p = await errorOf('matrix"[[1, 2], [3, 4]]" matrix"[[1, 2, 3]]" *');
    expect(p.error.code).toBe("E_RANGE");
    expect(p.error.detail).toMatchObject({ shape: { left: [2, 2], right: [1, 3] } });
    expect((await errorOf('matrix"[1 2 3]" matrix"[[1, 2, 3]]" +')).error.code).toBe("E_RANGE");
  });

  test("cells of every lower kind work: int, num, rat, cplx (a num part makes the sum num)", async () => {
    // 1*1 + 1/2*2 + 1.5*3 + (2+i)*4 = 14.5 + 4i, both parts num.
    expect(await stackOf('matrix"[[1, 1/2, 1.5, 2+i]]" matrix"[[1], [2], [3], [4]]" *')).toBe(
      "matrix:[[14.5+4.0i]]",
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Vectors
// ---------------------------------------------------------------------------------------------

describe("vectors (MD7, a flag on the matrix)", () => {
  test("a vector times a matrix is a vector (a row), a matrix times a vector is a vector (a column)", async () => {
    expect(await stackOf('matrix"[1 2]" matrix"[[1, 2, 3], [4, 5, 6]]" *')).toBe(
      "matrix:[9 12 15]",
    );
    expect(await stackOf('matrix"[[1, 2], [3, 4], [5, 6]]" matrix"[1 1]" *')).toBe(
      "matrix:[3 7 11]",
    );
  });

  test("a vector times a vector is E_TYPE with a hint to matrix:dot, so * stays associative", async () => {
    const r = await errorOf('matrix"[1 2 3]" matrix"[1 2 3]" *');
    expect(r.error.code).toBe("E_TYPE");
    expect(r.error.message).toContain("matrix:dot");
  });

  test("* of vectors and matrices is associative on seeded exact data", async () => {
    const rng = createRng(2303);
    for (let t = 0; t < 20; t++) {
      const n = rng.int(1, 4);
      const m = rng.int(1, 4);
      const k = rng.int(1, 4);
      const vec = ext(
        "matrix",
        parseMatrix(`[${Array.from({ length: n }, () => String(rng.int(-5, 5))).join(" ")}]`),
      );
      const a = toValue(genGM(rng, n, m, false));
      const b = toValue(genGM(rng, m, k, false));
      const ab = await valueOf("*", { stack: [a, b] });
      const left = await valueOf("*", { stack: [await valueOf("*", { stack: [vec, a] }), b] });
      const right = await valueOf("*", { stack: [vec, ab] });
      expect(text(left), `case ${t}`).toBe(text(right));
    }
  });

  test("scalar broadcast keeps the vector flag", async () => {
    expect(await stackOf('matrix"[1 2 3]" 2 *')).toBe("matrix:[2 4 6]");
    expect(await stackOf('matrix"[1 2 3]" neg')).toBe("matrix:[-1 -2 -3]");
  });
});

// ---------------------------------------------------------------------------------------------
// pow
// ---------------------------------------------------------------------------------------------

describe("pow", () => {
  test("a non-negative int exponent by repeated squaring equals repeated multiplication", async () => {
    const rng = createRng(2304);
    for (let t = 0; t < 12; t++) {
      const n = rng.int(1, 3);
      const a = genGM(rng, n, n, t % 2 === 1);
      const e = rng.int(0, 9);
      let want: GM = Array.from({ length: n }, (_, i) =>
        Array.from({ length: n }, (_, j) => ({ re: q(i === j ? 1n : 0n), im: q(0n) })),
      );
      for (let k = 0; k < e; k++) want = gmMul(want, a);
      const got = await valueOf("pow", { stack: [toValue(a), int(e)] });
      expect(text(got), `case ${t}, e=${e}`).toBe(`matrix:${gmText(want)}`);
    }
  });

  test("exponent 0 is the identity of int cells, a 1x1 stays a matrix", async () => {
    expect(await stackOf('matrix"[[2, 3], [4, 5]]" 0 pow')).toBe("matrix:[[1, 0], [0, 1]]");
    expect(await stackOf('matrix"[[1/2]]" 0 pow')).toBe("matrix:[[1]]");
    expect(await stackOf('matrix"[[1, 1], [1, 0]]" 10 pow')).toBe("matrix:[[89, 55], [55, 34]]");
  });

  test("a non-square matrix is E_RANGE, a negative exponent is the inverse (M2.4), a non-int exponent is E_TYPE", async () => {
    expect((await errorOf('matrix"[[1, 2, 3]]" 2 pow')).error.code).toBe("E_RANGE");
    expect((await errorOf('matrix"[1 2 3]" 2 pow')).error.code).toBe("E_RANGE");
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" -1 pow')).toBe("matrix:[[-2, 1], [3/2, -1/2]]");
    const sing = await errorOf('matrix"[[1, 2], [2, 4]]" -1 pow');
    expect(sing.error.detail).toMatchObject({ reason: "singular" });
    expect((await errorOf('matrix"[[1, 2], [3, 4]]" 0.5 pow')).error.code).toBe("E_TYPE");
    expect((await errorOf('2 matrix"[[1, 2], [3, 4]]" pow')).error.code).toBe("E_TYPE");
  });

  test("a power with a huge exponent is stopped by maxSteps, not by a hang", async () => {
    const r = await errorOf('matrix"[[1, 1], [1, 0]]" 100000 pow', { limits: { maxSteps: 5000 } });
    expect(["E_LIMIT_STEPS", "E_LIMIT_VALUE"]).toContain(r.error.code);
  });
});

// ---------------------------------------------------------------------------------------------
// Structure words
// ---------------------------------------------------------------------------------------------

describe("len nth cat slice rev, on rows (on elements for a vector)", () => {
  const M = 'matrix"[[1, 2], [3, 4], [5, 6]]"';
  test("len is the number of rows or of elements", async () => {
    expect(await stackOf(`${M} len`)).toBe("int:3");
    expect(await stackOf('matrix"[7 8 9 10]" len')).toBe("int:4");
  });

  test("nth is a row as a vector, an element of a vector; 0-based, E_RANGE past the end", async () => {
    expect(await stackOf(`${M} 1 nth`)).toBe("matrix:[3 4]");
    expect(await stackOf(`${M} 1 nth 1 nth`)).toBe("int:4");
    expect(await stackOf('matrix"[7 8 9]" 2 nth')).toBe("int:9");
    expect((await errorOf(`${M} 3 nth`)).error.code).toBe("E_RANGE");
    expect((await errorOf(`${M} -1 nth`)).error.code).toBe("E_RANGE");
  });

  test("slice takes rows [from, to); an empty slice and bad bounds are E_RANGE", async () => {
    expect(await stackOf(`${M} 1 3 slice`)).toBe("matrix:[[3, 4], [5, 6]]");
    expect(await stackOf('matrix"[7 8 9]" 0 2 slice')).toBe("matrix:[7 8]");
    expect((await errorOf(`${M} 1 1 slice`)).error.detail).toMatchObject({
      reason: "empty matrix",
    });
    expect((await errorOf(`${M} 2 5 slice`)).error.code).toBe("E_RANGE");
    expect((await errorOf(`${M} 2 1 slice`)).error.code).toBe("E_RANGE");
  });

  test("rev reverses the rows or the elements", async () => {
    expect(await stackOf(`${M} rev`)).toBe("matrix:[[5, 6], [3, 4], [1, 2]]");
    expect(await stackOf('matrix"[7 8 9]" rev')).toBe("matrix:[9 8 7]");
  });

  test("cat joins rows, needs equal column counts; two vectors give a longer vector", async () => {
    expect(await stackOf(`${M} matrix"[[7, 8]]" cat`)).toBe(
      "matrix:[[1, 2], [3, 4], [5, 6], [7, 8]]",
    );
    expect(await stackOf(`${M} matrix"[7 8]" cat`)).toBe("matrix:[[1, 2], [3, 4], [5, 6], [7, 8]]");
    expect(await stackOf(`matrix"[7 8]" ${M} cat`)).toBe("matrix:[[7, 8], [1, 2], [3, 4], [5, 6]]");
    expect(await stackOf('matrix"[1 2]" matrix"[3]" cat')).toBe("matrix:[1 2 3]");
    const r = await errorOf(`${M} matrix"[[1, 2, 3]]" cat`);
    expect(r.error.code).toBe("E_RANGE");
    expect(r.error.detail).toMatchObject({ shape: { left: [3, 2], right: [1, 3] } });
    expect((await errorOf(`${M} 5 cat`)).error.code).toBe("E_TYPE");
  });

  test("a matrix cell result of a structure word is not demoted: a one-row slice stays a matrix", async () => {
    expect(await stackOf(`${M} 0 1 slice`)).toBe("matrix:[[1, 2]]");
  });
});

// ---------------------------------------------------------------------------------------------
// Decline rule
// ---------------------------------------------------------------------------------------------

describe("the decline rule (MATH.md section 5.3)", () => {
  test("an unranked kind, a str, a list and a bool decline: E_TYPE from the dispatcher, never a crash", async () => {
    const m = 'matrix"[[1, 2]]"';
    for (const other of [none(1)]) {
      for (const w of ["+", "-", "*", "/"]) {
        expect((await rt.run(w, { stack: [parseV(m), other] })).ok, w).toBe(false);
        expect((await rt.run(w, { stack: [other, parseV(m)] })).ok, w).toBe(false);
      }
    }
    for (const other of ['"s"', "{ 1 2 }", "true"]) {
      for (const w of ["+", "*"]) {
        expect(await stackOf(`${m} ${other} ${w}`), `${other} ${w}`).toBe("error E_TYPE");
      }
    }
  });

  test("a kind of a higher rank handles the operation; the matrix declines", async () => {
    const top = ext("tw-top", 7);
    const r = await rt.run("*", { stack: [parseV('matrix"[[1, 2]]"'), top] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("E_TYPE");
    const r2 = await rt.run("+", { stack: [top, parseV('matrix"[[1, 2]]"')] });
    expect(r2.ok).toBe(false);
  });

  test("a ranked toy kind below matrix is a scalar for * (its own method decides)", async () => {
    const r = await rt.run("*", { stack: [parseV('matrix"[[1, 2]]"'), low(3)] });
    // tw-low multiplies ints: the cell product is a tw-low value, which a matrix accepts as a cell.
    expect(r.ok).toBe(true);
    if (r.ok) expect(text(r.stack[0] as Value)).toBe("matrix:[[3, 6]]");
  });

  test("words with no matrix method are E_TYPE", async () => {
    for (const w of ["abs", "sqrt", "ln", "sin", "floor"]) {
      expect(await stackOf(`matrix"[[1, 2]]" ${w}`), w).toBe("error E_TYPE");
    }
    expect(await stackOf('matrix"[[1, 2]]" matrix"[[1, 2]]" min')).toBe("error E_TYPE");
    expect(await stackOf('matrix"[[1, 2]]" matrix"[[1, 2]]" <')).toBe("error E_TYPE");
  });
});

/** A matrix value of a literal text, for a test that passes values on the stack. */
function parseV(src: string): Value {
  const m = /matrix"(.*)"/.exec(src);
  return ext("matrix", parseMatrix((m as RegExpExecArray)[1] as string));
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

describe("the words of vocab/matrix.fth", () => {
  test("from-list builds a matrix from rows and a vector from a flat list", async () => {
    expect(await stackOf("{ { 1 2 } { 3 4 } } matrix:from-list")).toBe("matrix:[[1, 2], [3, 4]]");
    expect(await stackOf("{ 1 2 3 } matrix:from-list")).toBe("matrix:[1 2 3]");
    expect(await stackOf("{ { 1.5 } } matrix:from-list")).toBe("matrix:[[1.5]]");
    expect(await stackOf('{ { rat"1/2" cplx"1+i" } } matrix:from-list')).toBe(
      "matrix:[[1/2, 1+i]]",
    );
  });

  test("from-list refuses an empty list, an empty row, ragged rows, a mix and a bad cell", async () => {
    expect((await errorOf("{ } matrix:from-list")).error.code).toBe("E_RANGE");
    expect((await errorOf("{ { } } matrix:from-list")).error.code).toBe("E_RANGE");
    const ragged = await errorOf("{ { 1 2 } { 3 } } matrix:from-list");
    expect(ragged.error.code).toBe("E_RANGE");
    expect(ragged.error.detail).toMatchObject({ reason: "ragged" });
    expect((await errorOf("{ { 1 2 } 3 } matrix:from-list")).error.code).toBe("E_TYPE");
    expect((await errorOf('{ { 1 "a" } } matrix:from-list')).error.code).toBe("E_TYPE");
    expect((await errorOf("{ { 1 { 2 } } } matrix:from-list")).error.code).toBe("E_TYPE");
    expect((await errorOf('{ matrix"[[1]]" } matrix:from-list')).error.code).toBe("E_TYPE");
  });

  test("identity, rows, cols, at, to-list", async () => {
    expect(await stackOf("3 matrix:identity")).toBe("matrix:[[1, 0, 0], [0, 1, 0], [0, 0, 1]]");
    expect(await stackOf("1 matrix:identity")).toBe("matrix:[[1]]");
    expect(await stackOf('matrix"[[1, 2, 3], [4, 5, 6]]" matrix:rows')).toBe("int:2");
    expect(await stackOf('matrix"[[1, 2, 3], [4, 5, 6]]" matrix:cols')).toBe("int:3");
    expect(await stackOf('matrix"[7 8 9]" matrix:rows matrix"[7 8 9]" matrix:cols')).toBe(
      "int:1 int:3",
    );
    expect(await stackOf('matrix"[[1, 2, 3], [4, 5, 6]]" 1 2 matrix:at')).toBe("int:6");
    expect(await stackOf('matrix"[7 8 9]" 0 2 matrix:at')).toBe("int:9");
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix:to-list')).toBe(
      "[[int:1 int:2] [int:3 int:4]]",
    );
    expect(await stackOf('matrix"[7 8 9]" matrix:to-list')).toBe("[int:7 int:8 int:9]");
  });

  test("to-list then from-list is the identity on matrices and vectors", async () => {
    for (const src of ['matrix"[[1, 1/2], [2+i, 0.5]]"', 'matrix"[1 2/3 4]"', 'matrix"[[7]]"']) {
      expect(await stackOf(`${src} dup matrix:to-list matrix:from-list =`), src).toBe("true");
    }
  });

  test("at outside the shape is E_RANGE; a non-matrix is E_TYPE; identity of 0 or 257 is refused", async () => {
    expect((await errorOf('matrix"[[1, 2]]" 1 0 matrix:at')).error.code).toBe("E_RANGE");
    expect((await errorOf('matrix"[[1, 2]]" 0 2 matrix:at')).error.code).toBe("E_RANGE");
    expect((await errorOf('matrix"[[1, 2]]" -1 0 matrix:at')).error.code).toBe("E_RANGE");
    expect((await errorOf('matrix"[1 2]" 1 0 matrix:at')).error.code).toBe("E_RANGE");
    expect((await errorOf("5 matrix:rows")).error.code).toBe("E_TYPE");
    expect((await rt.run("0 matrix:identity")).ok).toBe(false);
    expect((await rt.run("257 matrix:identity")).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------------------------

describe("limits (MATH.md section 5.6)", () => {
  const row = (n: number): string => `{ ${Array.from({ length: n }, () => "1").join(" ")} }`;

  test("a 64x64 matrix (4096 cells) is allowed; one cell more is E_LIMIT_VALUE", async () => {
    expect((await rt.run("64 matrix:identity")).ok).toBe(true);
    const r = await errorOf("0 65 range [ drop 0 64 range [ drop 1 ] map ] map matrix:from-list");
    expect(r.error.code).toBe("E_LIMIT_VALUE");
    expect(r.error.detail).toMatchObject({ limit: 4096, what: "cells" });
  });

  test("more than 256 per side is E_LIMIT_VALUE", async () => {
    const tall = await errorOf("0 257 range [ drop { 1 } ] map matrix:from-list");
    expect(tall.error.code).toBe("E_LIMIT_VALUE");
    expect(tall.error.detail).toMatchObject({ what: "rows" });
    const wide = await errorOf(`${row(257)} matrix:from-list`);
    expect(wide.error.code).toBe("E_LIMIT_VALUE");
    expect(wide.error.detail).toMatchObject({ what: "columns" });
  });

  test("an untrusted run (the tighter maxValueBytes) is held to 1024 cells", async () => {
    const untrusted = { maxValueBytes: 16 * 1024 * 1024 };
    expect((await rt.run("32 matrix:identity", { limits: untrusted })).ok).toBe(true);
    const r = await errorOf("33 matrix:identity", { limits: untrusted });
    expect(r.error.code).toBe("E_LIMIT_VALUE");
    expect(r.error.detail).toMatchObject({ limit: 1024, what: "cells" });
    expect((await rt.run("33 matrix:identity")).ok).toBe(true);
    // A product whose result would exceed the cap is refused before any cell is computed.
    const col = await valueOf("0 33 range [ drop { 1 } ] map matrix:from-list");
    const rowV = await valueOf("{ 0 33 range [ drop 1 ] map } matrix:from-list");
    const refused = await errorOf("*", { stack: [col, rowV], limits: untrusted });
    expect(refused.error.code).toBe("E_LIMIT_VALUE");
    expect(refused.steps).toBeLessThan(10);
  });

  test("a cell past maxIntBits is E_LIMIT_VALUE through the cell's own method", async () => {
    const r = await errorOf('matrix"[[3, 4], [5, 6]]" 41 pow', { limits: { maxIntBits: 64 } });
    expect(r.error.code).toBe("E_LIMIT_VALUE");
  });

  test("a matrix that holds a matrix cannot be built", async () => {
    const inner = await valueOf('matrix"[[1]]"');
    const r = await errorOf("matrix:from-list", { stack: [list([list([inner])])] });
    expect(r.error.code).toBe("E_TYPE");
  });
});

// ---------------------------------------------------------------------------------------------
// Charge, nesting, options, immutability
// ---------------------------------------------------------------------------------------------

describe("charge, depth and options", () => {
  test("steps are deterministic and grow with the number of cell operations", async () => {
    const a = await rt.run('matrix"[[1, 2], [3, 4]]" matrix"[[5, 6], [7, 8]]" *');
    const b = await rt.run('matrix"[[1, 2], [3, 4]]" matrix"[[5, 6], [7, 8]]" *');
    const c = await rt.run(
      'matrix"[[1, 2, 3], [4, 5, 6], [7, 8, 9]]" matrix"[[1, 2, 3], [4, 5, 6], [7, 8, 9]]" *',
    );
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(b.steps).toBe(a.steps);
    expect(c.steps).toBeGreaterThan(a.steps);
  });

  test("each cell operation is one generic call: a 2x2 product is 12 calls (8 products, 4 sums)", async () => {
    const empty = await rt.run('matrix"[[1, 2], [3, 4]]" matrix"[[5, 6], [7, 8]]" drop2');
    const prod = await rt.run('matrix"[[1, 2], [3, 4]]" matrix"[[5, 6], [7, 8]]" *');
    expect(prod.ok && empty.ok).toBe(true);
    // The word itself is a step; the 12 generic calls charge 1 each on top.
    expect(prod.steps - empty.steps).toBeGreaterThanOrEqual(12);
    expect(prod.steps - empty.steps).toBeLessThanOrEqual(16);
  });

  test("a hot loop of matrix products stops at maxSteps", async () => {
    const r = await errorOf(
      'matrix"[[1, 1], [1, 0]]" 1000000 [ matrix"[[1, 1], [1, 0]]" * ] times',
      {
        limits: { maxSteps: 3000 },
      },
    );
    expect(r.error.code).toBe("E_LIMIT_STEPS");
  });

  test("options never change a result on plain numbers or on a matrix of exact cells", async () => {
    const sets: RunOpts[] = [
      {},
      { options: { "math.mode": "approx" } },
      { options: { "math.angle": "deg" } },
      { options: { "math.complex": false } },
    ];
    for (const src of ["2 3 *", "0.5 2 pow", "7 2 -"]) {
      const base = await stackOf(src);
      for (const o of sets) expect(await stackOf(src, o)).toBe(base);
    }
    const m = 'matrix"[[1/2, 2], [3, 1/3]]" matrix"[[1, 1/2], [2, 3]]" *';
    const base = await stackOf(m);
    for (const o of sets) expect(await stackOf(m, o)).toBe(base);
  });

  test("a result is frozen and its text parses back to an equal matrix", async () => {
    const v = await valueOf('matrix"[[1/2+3/4i, 2], [0, 1/3]]" cplx"1+i" *');
    const p = v.v as MatrixPayload;
    expect(Object.isFrozen(p)).toBe(true);
    expect(Object.isFrozen(p.cells)).toBe(true);
    const again = parseMatrix(extText("matrix", p));
    expect(again.cells.length).toBe(4);
    expect(text(ext("matrix", again))).toBe(text(v));
  });
});
