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
 * The linear algebra words of the `matrix` kind (MATH.md section 6.1, M2.4) through a real runtime: `det`, `inv`, `solve`,
 * `transpose`, `trace`, `dot`, `cross`, `vnorm`, `map` and the negative `pow`. The oracle is independent of the pack:
 * Gaussian fractions in bigint arithmetic, the determinant by cofactor expansion and the inverse by the adjugate.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { extText } from "@forge/lang";
import type { ForgeRuntime, Limits, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";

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

interface RunOpts {
  readonly options?: Readonly<Record<string, string | number | boolean>>;
  readonly limits?: Partial<Limits>;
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

async function errorOf(src: string, o: RunOpts = {}) {
  const r = await rt.run(src, o);
  if (r.ok) throw new Error(`expected an error from ${src}, got ${r.stack.map(text).join(" ")}`);
  return r.error;
}

// ---------------------------------------------------------------------------------------------
// The oracle: Gaussian fractions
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
const qDiv = (a: Q, b: Q): Q => q(a.n * b.d, a.d * b.n);
const gAdd = (a: G, b: G): G => ({ re: qAdd(a.re, b.re), im: qAdd(a.im, b.im) });
const gSub = (a: G, b: G): G => ({ re: qSub(a.re, b.re), im: qSub(a.im, b.im) });
const gMul = (a: G, b: G): G => ({
  re: qSub(qMul(a.re, b.re), qMul(a.im, b.im)),
  im: qAdd(qMul(a.re, b.im), qMul(a.im, b.re)),
});
const gDiv = (a: G, b: G): G => {
  const m = qAdd(qMul(b.re, b.re), qMul(b.im, b.im));
  const num = gMul(a, { re: b.re, im: q(-b.im.n, b.im.d) });
  return { re: qDiv(num.re, m), im: qDiv(num.im, m) };
};
const zero: G = { re: q(0n), im: q(0n) };
const one: G = { re: q(1n), im: q(0n) };
const isZero = (a: G): boolean => a.re.n === 0n && a.im.n === 0n;
const qText = (a: Q): string => (a.d === 1n ? String(a.n) : `${a.n}/${a.d}`);
const gText = (a: G): string => {
  if (a.im.n === 0n) return qText(a.re);
  const mag = (x: Q): string => qText(q(x.n < 0n ? -x.n : x.n, x.d));
  const unit = a.im.d === 1n && (a.im.n === 1n || a.im.n === -1n);
  const head = a.re.n === 0n ? "" : qText(a.re);
  return `${head}${a.im.n < 0n ? "-" : head === "" ? "" : "+"}${unit ? "" : mag(a.im)}i`;
};
type GM = readonly (readonly G[])[];
const gmText = (a: GM): string => `[[${a.map((r) => r.map(gText).join(", ")).join("], [")}]]`;

/** The determinant by cofactor expansion along the first row. */
function oracleDet(m: GM): G {
  if (m.length === 1) return (m[0] as readonly G[])[0] as G;
  let acc = zero;
  for (let j = 0; j < m.length; j++) {
    const minor = m.slice(1).map((r) => r.filter((_, k) => k !== j));
    const t = gMul((m[0] as readonly G[])[j] as G, oracleDet(minor));
    acc = j % 2 === 0 ? gAdd(acc, t) : gSub(acc, t);
  }
  return acc;
}

/** The inverse by the adjugate; `undefined` for a singular matrix. */
function oracleInv(m: GM): GM | undefined {
  const d = oracleDet(m);
  if (isZero(d)) return undefined;
  const n = m.length;
  if (n === 1) return [[gDiv(one, d)]];
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      const minor = m.filter((_r, k) => k !== j).map((r) => r.filter((_c, k) => k !== i));
      const cof = oracleDet(minor);
      return gDiv((i + j) % 2 === 0 ? cof : gSub(zero, cof), d);
    }),
  );
}

function genG(rng: Rng, complex: boolean): G {
  const part = (): Q => q(BigInt(rng.int(-6, 6)), BigInt(rng.pick([1, 1, 2, 3, 4, 6])));
  return { re: part(), im: complex ? part() : q(0n) };
}
const genGM = (rng: Rng, n: number, complex: boolean): GM =>
  Array.from({ length: n }, () => Array.from({ length: n }, () => genG(rng, complex)));
const lit = (m: GM): string => `matrix"${gmText(m)}"`;

const identityText = (n: number): string =>
  `[[${Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? "1" : "0")).join(", "),
  ).join("], [")}]]`;

// ---------------------------------------------------------------------------------------------
// det, inv, solve against the oracle
// ---------------------------------------------------------------------------------------------

describe("det", () => {
  test("small known determinants, exact", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix:det')).toBe("int:-2");
    expect(await stackOf('matrix"[[5]]" matrix:det')).toBe("int:5");
    expect(await stackOf('matrix"[[1/2, 1/3], [1/4, 1/5]]" matrix:det')).toBe("rat:1/60");
    expect(await stackOf('matrix"[[1+i, 2], [3, 4-i]]" matrix:det')).toBe("cplx:-1+3i");
    expect(await stackOf('matrix"[[0, 1], [1, 0]]" matrix:det')).toBe("int:-1");
  });

  test("equals the cofactor expansion on seeded rat and Gaussian-rational matrices", async () => {
    const rng = createRng(0x24d1);
    for (let c = 0; c < 60; c++) {
      const n = rng.int(1, 4);
      const m = genGM(rng, n, rng.bool());
      const expected = gText(oracleDet(m));
      const got = await stackOf(`${lit(m)} matrix:det`);
      expect(got.slice(got.indexOf(":") + 1), `case ${c}: ${gmText(m)}`).toBe(expected);
    }
  });

  test("the determinant of an integer matrix is an int, and every Bareiss division is exact", async () => {
    const rng = createRng(0x24d2);
    for (let c = 0; c < 40; c++) {
      const n = rng.int(2, 5);
      const cells = Array.from({ length: n }, () =>
        Array.from({ length: n }, () => rng.int(-9, 9)),
      );
      const m = cells.map((r) => r.map((x) => ({ re: q(BigInt(x)), im: q(0n) })));
      const got = await stackOf(`${lit(m)} matrix:det`);
      expect(got.startsWith("int:"), got).toBe(true);
      expect(got).toBe(`int:${gText(oracleDet(m))}`);
    }
  });

  test("a singular matrix has determinant 0 (int for exact cells, 0.0 for floats)", async () => {
    expect(await stackOf('matrix"[[1, 2], [2, 4]]" matrix:det')).toBe("int:0");
    expect(await stackOf('matrix"[[1, 2, 3], [4, 5, 6], [7, 8, 9]]" matrix:det')).toBe("int:0");
    expect(await stackOf('matrix"[[1.0, 2.0], [2.0, 4.0]]" matrix:det')).toBe("num:0");
  });

  test("a zero leading pivot is swapped and the sign kept", async () => {
    expect(await stackOf('matrix"[[0, 2, 1], [1, 0, 0], [0, 0, 3]]" matrix:det')).toBe("int:-6");
  });

  test("not square is E_RANGE, a vector too", async () => {
    const e = await errorOf('matrix"[[1, 2, 3], [4, 5, 6]]" matrix:det');
    expect(e.code).toBe("E_RANGE");
    expect((e.detail as { reason: string }).reason).toBe("not square");
    expect((await errorOf("{ 1 2 3 } matrix:from-list matrix:det")).code).toBe("E_RANGE");
  });

  test("float cells give a float, by partial pivoting", async () => {
    expect(await stackOf('matrix"[[1.0, 2.0], [3.0, 4.0]]" matrix:det')).toBe("num:-2");
    expect(await stackOf('matrix"[[1, 2.5], [3, 4]]" matrix:det')).toBe("num:-3.5");
    expect(await stackOf('matrix"[[1e-20, 1.0], [1.0, 1.0]]" matrix:det')).toBe("num:-1");
  });
});

describe("inv", () => {
  test("small known inverses", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix:inv')).toBe(
      "matrix:[[-2, 1], [3/2, -1/2]]",
    );
    expect(await stackOf('matrix"[[2]]" matrix:inv')).toBe("matrix:[[1/2]]");
    expect(await stackOf('matrix"[[1, 1], [0, 1]]" matrix:inv')).toBe("matrix:[[1, -1], [0, 1]]");
  });

  test("an integer matrix with determinant 1 or -1 has int cells", async () => {
    expect(await stackOf('matrix"[[2, 1], [1, 1]]" matrix:inv')).toBe("matrix:[[1, -1], [-1, 2]]");
  });

  test("equals the adjugate inverse and A * inv(A) is the identity, over seeded rat and Gaussian matrices", async () => {
    const rng = createRng(0x24d3);
    let done = 0;
    for (let c = 0; c < 80; c++) {
      const n = rng.int(1, 4);
      const m = genGM(rng, n, rng.bool());
      const inverse = oracleInv(m);
      if (inverse === undefined) continue;
      done++;
      expect(await stackOf(`${lit(m)} matrix:inv`), `case ${c}`).toBe(`matrix:${gmText(inverse)}`);
      expect(await stackOf(`${lit(m)} dup matrix:inv *`), `case ${c}`).toBe(
        `matrix:${identityText(n)}`,
      );
      expect(await stackOf(`${lit(m)} dup matrix:inv swap *`), `case ${c}`).toBe(
        `matrix:${identityText(n)}`,
      );
    }
    expect(done).toBeGreaterThan(40);
  });

  test("a singular matrix is E_RANGE with reason singular", async () => {
    for (const src of [
      'matrix"[[1, 2], [2, 4]]" matrix:inv',
      'matrix"[[0]]" matrix:inv',
      'matrix"[[1/2, 1], [1, 2]]" matrix:inv',
      'matrix"[[1.0, 2.0], [2.0, 4.0]]" matrix:inv',
    ]) {
      const e = await errorOf(src);
      expect(e.code, src).toBe("E_RANGE");
      expect((e.detail as { reason: string }).reason, src).toBe("singular");
    }
  });

  test("not square is E_RANGE", async () => {
    expect((await errorOf('matrix"[[1, 2, 3], [4, 5, 6]]" matrix:inv')).code).toBe("E_RANGE");
  });

  test("float cells: the inverse is a float matrix and the product is the identity within rounding", async () => {
    expect(await stackOf('matrix"[[2.0, 0.0], [0.0, 4.0]]" matrix:inv')).toBe(
      "matrix:[[0.5, 0.0], [0.0, 0.25]]",
    );
    const r = await rt.run('matrix"[[4.0, 3.0], [6.0, 3.0]]" dup matrix:inv * matrix:to-list');
    expect(r.ok).toBe(true);
    if (r.ok) {
      const rows = (r.stack[0] as { v: { v: { v: number | bigint }[] }[] }).v;
      const cell = (i: number, j: number): number =>
        Number((rows[i] as unknown as { v: { v: number }[] }).v[j]?.v);
      expect(Math.abs(cell(0, 0) - 1)).toBeLessThan(1e-12);
      expect(Math.abs(cell(0, 1))).toBeLessThan(1e-12);
      expect(Math.abs(cell(1, 0))).toBeLessThan(1e-12);
      expect(Math.abs(cell(1, 1) - 1)).toBeLessThan(1e-12);
    }
  });

  test("a mixed matrix (one float cell) is a float matrix throughout", async () => {
    const r = await rt.run('matrix"[[1, 2], [3, 4.0]]" matrix:inv matrix:to-list');
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(text(r.stack[0] as Value)).toMatch(/^\[\[num:.* num:.*\] \[num:.* num:.*\]\]$/);
  });
});

describe("solve", () => {
  test("a vector right-hand side gives a vector", async () => {
    expect(await stackOf('matrix"[[2, 1], [1, 3]]" { 3 5 } matrix:from-list matrix:solve')).toBe(
      "matrix:[4/5 7/5]",
    );
  });

  test("a matrix right-hand side gives an n by p matrix", async () => {
    expect(await stackOf('matrix"[[2, 0], [0, 4]]" matrix"[[2, 4], [4, 8]]" matrix:solve')).toBe(
      "matrix:[[1, 2], [1, 2]]",
    );
  });

  test("the residual a x - b is exactly zero over seeded exact systems", async () => {
    const rng = createRng(0x24d4);
    let done = 0;
    for (let c = 0; c < 60; c++) {
      const n = rng.int(1, 4);
      const m = genGM(rng, n, rng.bool());
      if (oracleInv(m) === undefined) continue;
      done++;
      const b = Array.from({ length: n }, () => genG(rng, false));
      const bv = `matrix"[${b.map(gText).join(" ")}]"`;
      const got = await stackOf(`${lit(m)} dup ${bv} matrix:solve * ${bv} -`);
      // a * x is a vector (a vector on the right is a column): the difference is the zero vector.
      expect(got, `case ${c}`).toBe(`matrix:[${Array.from({ length: n }, () => "0").join(" ")}]`);
    }
    expect(done).toBeGreaterThan(30);
  });

  test("float cells: the residual is small", async () => {
    const r = await rt.run(
      'matrix"[[3.0, 1.0], [1.0, 2.0]]" dup { 9.0 8.0 } matrix:from-list matrix:solve * matrix:to-list',
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      const cells = (r.stack[0] as { v: { v: number }[] }).v.map((c) => Number(c.v));
      expect(Math.abs((cells[0] as number) - 9)).toBeLessThan(1e-12);
      expect(Math.abs((cells[1] as number) - 8)).toBeLessThan(1e-12);
    }
  });

  test("singular, inconsistent and misfit systems are E_RANGE", async () => {
    const reason = async (src: string): Promise<string> => {
      const e = await errorOf(src);
      expect(e.code, src).toBe("E_RANGE");
      return (e.detail as { reason: string }).reason;
    };
    expect(await reason('matrix"[[1, 2], [2, 4]]" { 3 6 } matrix:from-list matrix:solve')).toBe(
      "singular",
    );
    expect(await reason('matrix"[[1, 2], [2, 4]]" { 3 7 } matrix:from-list matrix:solve')).toBe(
      "inconsistent",
    );
    // Three equations, two unknowns: consistent gives the solution, contradictory is inconsistent.
    expect(
      await stackOf('matrix"[[1, 0], [0, 1], [1, 1]]" { 1 2 3 } matrix:from-list matrix:solve'),
    ).toBe("matrix:[1 2]");
    expect(
      await reason('matrix"[[1, 0], [0, 1], [1, 1]]" { 1 2 4 } matrix:from-list matrix:solve'),
    ).toBe("inconsistent");
    expect(
      await reason('matrix"[[1, 2, 3], [4, 5, 6]]" { 1 2 } matrix:from-list matrix:solve'),
    ).toBe("singular");
    expect(await reason('matrix"[[1, 2], [3, 4]]" { 1 2 3 } matrix:from-list matrix:solve')).toBe(
      "shape mismatch",
    );
  });
});

// ---------------------------------------------------------------------------------------------
// the null space
// ---------------------------------------------------------------------------------------------

describe("null-space", () => {
  /** The printed list of vectors of a matrix text. */
  const nullSpace = async (m: string): Promise<number[][]> => {
    const r = await rt.run(`matrix"${m}" matrix:null-space value:to-text .`, {});
    if (!r.ok) throw new Error(r.error.code);
    return JSON.parse(r.output) as number[][];
  };

  /** The rank of a matrix of small whole numbers, by elimination in floats. */
  const rankOf = (m: number[][]): number => {
    const a = m.map((r) => [...r]);
    let rank = 0;
    for (let c = 0; c < (a[0]?.length ?? 0); c++) {
      const at = a.findIndex((r, i) => i >= rank && Math.abs(r[c] ?? 0) > 1e-9);
      if (at < 0) continue;
      const pivot = a.splice(at, 1)[0] ?? [];
      a.splice(rank++, 0, pivot);
      for (let i = rank; i < a.length; i++) {
        const k = (a[i]?.[c] ?? 0) / (pivot[c] ?? 1);
        a[i] = (a[i] ?? []).map((x, j) => x - k * (pivot[j] ?? 0));
      }
    }
    return rank;
  };

  test("known bases, in whole numbers with no common factor", async () => {
    expect(await nullSpace("[[1, 2], [2, 4]]")).toEqual([[-2, 1]]);
    expect(await nullSpace("[[1, 2], [3, 4]]")).toEqual([]);
    expect(await nullSpace("[1, 1/2]")).toEqual([[-1, 2]]);
    expect(await nullSpace("[0, 0]")).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  test("200 random matrices: every vector solves m x = 0, and there are as many as columns less rank", async () => {
    const rng = createRng(11);
    for (let turn = 0; turn < 200; turn++) {
      const rows = rng.int(1, 4);
      const cols = rng.int(1, 6);
      const m = Array.from({ length: rows }, () =>
        Array.from({ length: cols }, () => rng.int(-3, 3)),
      );
      const text = `[${m.map((r) => `[${r.join(", ")}]`).join(", ")}]`;
      const found = await nullSpace(text);
      for (const v of found) {
        expect(v, text).toHaveLength(cols);
        expect(v.some((x) => x !== 0)).toBe(true);
        for (const r of m)
          expect(
            r.reduce((sum, x, j) => sum + x * (v[j] ?? 0), 0),
            text,
          ).toBe(0);
      }
      expect(found, text).toHaveLength(cols - rankOf(m));
      if (found.length > 0) expect(rankOf(found), text).toBe(found.length);
    }
  });

  test("a decimal or complex cell is refused", async () => {
    await expect(nullSpace("[1.5, 2]")).rejects.toThrow("E_RANGE");
    await expect(nullSpace("[1+i, 2]")).rejects.toThrow("E_RANGE");
  });
});

// ---------------------------------------------------------------------------------------------
// transpose, trace, dot, cross, vnorm, map
// ---------------------------------------------------------------------------------------------

describe("transpose and trace", () => {
  test("transpose of matrices, vectors and columns", async () => {
    expect(await stackOf('matrix"[[1, 2, 3], [4, 5, 6]]" matrix:transpose')).toBe(
      "matrix:[[1, 4], [2, 5], [3, 6]]",
    );
    // A vector is a row: its transpose is the n by 1 matrix, which is not a vector.
    expect(await stackOf("{ 1 2 3 } matrix:from-list matrix:transpose")).toBe(
      "matrix:[[1], [2], [3]]",
    );
    expect(await stackOf("{ 1 2 3 } matrix:from-list matrix:transpose matrix:transpose")).toBe(
      "matrix:[[1, 2, 3]]",
    );
    expect(await stackOf('matrix"[[1/2, 1+i]]" matrix:transpose')).toBe("matrix:[[1/2], [1+i]]");
  });

  test("transpose twice is the identity on seeded matrices", async () => {
    const rng = createRng(0x24d5);
    for (let c = 0; c < 20; c++) {
      const m = genGM(rng, rng.int(1, 4), rng.bool());
      expect(await stackOf(`${lit(m)} matrix:transpose matrix:transpose`)).toBe(
        `matrix:${gmText(m)}`,
      );
    }
  });

  test("trace sums the diagonal, in the cells' arithmetic", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix:trace')).toBe("int:5");
    expect(await stackOf('matrix"[[1/2, 2], [3, 1/2]]" matrix:trace')).toBe("int:1");
    expect(await stackOf('matrix"[[1+i, 2], [3, 1-2i]]" matrix:trace')).toBe(
      "int:2-i".replace("int", "cplx"),
    );
    expect(await stackOf('matrix"[[2.5]]" matrix:trace')).toBe("num:2.5");
    expect((await errorOf('matrix"[[1, 2, 3], [4, 5, 6]]" matrix:trace')).code).toBe("E_RANGE");
    expect((await errorOf("{ 1 2 } matrix:from-list matrix:trace")).code).toBe("E_RANGE");
  });
});

describe("dot, cross and vnorm", () => {
  test("dot of exact vectors", async () => {
    expect(await stackOf("{ 1 2 3 } matrix:from-list { 4 5 6 } matrix:from-list matrix:dot")).toBe(
      "int:32",
    );
    expect(await stackOf('matrix"[1/2, 1/3]" matrix"[2, 3]" matrix:dot')).toBe("int:2");
    expect(await stackOf("{ 1.5 2.0 } matrix:from-list { 2 4 } matrix:from-list matrix:dot")).toBe(
      "num:11",
    );
  });

  test("dot of complex vectors is the plain bilinear sum (no conjugation)", async () => {
    // (1+i)(1+i) + 2*3 = 2i + 6
    expect(await stackOf('matrix"[1+i, 2]" matrix"[1+i, 3]" matrix:dot')).toBe("cplx:6+2i");
  });

  test("dot errors: unequal length is E_RANGE, a matrix operand is E_TYPE", async () => {
    expect(
      (await errorOf("{ 1 2 } matrix:from-list { 1 2 3 } matrix:from-list matrix:dot")).code,
    ).toBe("E_RANGE");
    expect((await errorOf('matrix"[[1, 2]]" { 1 2 } matrix:from-list matrix:dot')).code).toBe(
      "E_TYPE",
    );
    expect((await errorOf("{ 1 2 } matrix:from-list 3 matrix:dot")).code).toBe("E_TYPE");
  });

  test("cross of 3-vectors, anticommutative, and the length check", async () => {
    expect(
      await stackOf("{ 1 0 0 } matrix:from-list { 0 1 0 } matrix:from-list matrix:cross"),
    ).toBe("matrix:[0 0 1]");
    expect(
      await stackOf("{ 0 1 0 } matrix:from-list { 1 0 0 } matrix:from-list matrix:cross"),
    ).toBe("matrix:[0 0 -1]");
    expect(await stackOf('matrix"[1/2, 2, 3]" matrix"[4, 5, 6]" matrix:cross')).toBe(
      "matrix:[-3 9 -11/2]",
    );
    expect(await stackOf("{ 1 2 3 } matrix:from-list dup matrix:cross")).toBe("matrix:[0 0 0]");
    expect(
      (await errorOf("{ 1 2 } matrix:from-list { 3 4 } matrix:from-list matrix:cross")).code,
    ).toBe("E_RANGE");
  });

  test("vnorm: exact when the root is exact, else a float, a fraction by math.mode", async () => {
    expect(await stackOf("{ 3 4 } matrix:from-list matrix:vnorm")).toBe("int:5");
    expect(await stackOf('matrix"[3/5, 4/5]" matrix:vnorm')).toBe("int:1");
    expect(await stackOf('matrix"[3i, 4]" matrix:vnorm')).toBe("int:5");
    expect(await stackOf('matrix"[1+i, 1-i]" matrix:vnorm')).toBe("int:2");
    expect(await stackOf("{ 1 1 } matrix:from-list matrix:vnorm")).toBe("num:1.4142135623730951");
    expect(await stackOf("{ 3.0 4.0 } matrix:from-list matrix:vnorm")).toBe("num:5");
    expect(await stackOf('matrix"[1/2, 1/2]" matrix:vnorm')).toBe("error E_RANGE");
    expect(
      await stackOf('matrix"[1/2, 1/2]" matrix:vnorm', { options: { "math.mode": "approx" } }),
    ).toBe("num:0.7071067811865476");
  });
});

describe("map", () => {
  test("a quotation over every cell kind, keeping the shape and the vector flag", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" [ 2 * ] matrix:map')).toBe(
      "matrix:[[2, 4], [6, 8]]",
    );
    expect(await stackOf("{ 1 2 3 } matrix:from-list [ 1 + ] matrix:map matrix:rows")).toBe(
      "int:1",
    );
    expect(await stackOf("{ 1 2 3 } matrix:from-list [ 1 + ] matrix:map")).toBe("matrix:[2 3 4]");
    expect(await stackOf('matrix"[[1/2, 1/3]]" [ 2 * ] matrix:map')).toBe("matrix:[[1, 2/3]]");
    expect(await stackOf('matrix"[[1+i, 2]]" [ dup * ] matrix:map')).toBe("matrix:[[2i, 4]]");
    expect(await stackOf('matrix"[[1.5, 2.5]]" [ 2 * ] matrix:map')).toBe("matrix:[[3.0, 5.0]]");
    // A 1 by n matrix keeps its two dimensions (it is not a vector).
    expect(await stackOf('matrix"[[1, 2]]" [ 1 + ] matrix:map')).toBe("matrix:[[2, 3]]");
  });

  test("a non-scalar result is E_TYPE", async () => {
    expect((await errorOf('matrix"[[1, 2]]" [ drop "x" ] matrix:map')).code).toBe("E_TYPE");
  });
});

// ---------------------------------------------------------------------------------------------
// Negative pow
// ---------------------------------------------------------------------------------------------

describe("pow with a negative exponent", () => {
  test("is the inverse to the power", async () => {
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" -1 pow')).toBe("matrix:[[-2, 1], [3/2, -1/2]]");
    expect(await stackOf('matrix"[[1, 1], [0, 1]]" -3 pow')).toBe("matrix:[[1, -3], [0, 1]]");
  });

  test("A^-k * A^k is the identity over seeded matrices, including complex", async () => {
    const rng = createRng(0x24d6);
    let done = 0;
    for (let c = 0; c < 30; c++) {
      const n = rng.int(1, 3);
      const m = genGM(rng, n, rng.bool());
      if (oracleInv(m) === undefined) continue;
      done++;
      const k = rng.int(1, 5);
      expect(await stackOf(`${lit(m)} -${k} pow ${lit(m)} ${k} pow *`), `case ${c}`).toBe(
        `matrix:${identityText(n)}`,
      );
    }
    expect(done).toBeGreaterThan(15);
  });

  test("a singular matrix is E_RANGE singular, and -0 is the identity", async () => {
    const e = await errorOf('matrix"[[1, 2], [2, 4]]" -2 pow');
    expect(e.code).toBe("E_RANGE");
    expect((e.detail as { reason: string }).reason).toBe("singular");
    expect(await stackOf('matrix"[[1, 2], [3, 4]]" 0 pow')).toBe("matrix:[[1, 0], [0, 1]]");
  });
});

// ---------------------------------------------------------------------------------------------
// Limits and options
// ---------------------------------------------------------------------------------------------

describe("limits and options", () => {
  const big = (n: number): string =>
    `matrix"[[${Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => String(((i * 7 + j * 3) % 11) + (i === j ? 20 : 1))).join(
        ", ",
      ),
    ).join("], [")}]]"`;

  test("a large elimination stops at maxSteps deterministically, for det, inv and solve", async () => {
    for (const word of ["matrix:det", "matrix:inv"]) {
      const a = await rt.run(`${big(30)} ${word}`, { limits: { maxSteps: 4000 } });
      const b = await rt.run(`${big(30)} ${word}`, { limits: { maxSteps: 4000 } });
      expect(a.ok, word).toBe(false);
      expect(b.ok, word).toBe(false);
      if (!a.ok && !b.ok) {
        expect(a.error.code).toBe("E_LIMIT_STEPS");
        expect(b.error.code).toBe("E_LIMIT_STEPS");
        expect(a.steps).toBe(b.steps);
      }
    }
    const s = await errorOf(`${big(30)} ${big(30)} matrix:solve`, { limits: { maxSteps: 4000 } });
    expect(s.code).toBe("E_LIMIT_STEPS");
  });

  test("the same elimination succeeds with the default budget", async () => {
    expect((await rt.run(`${big(8)} matrix:det`)).ok).toBe(true);
    expect((await rt.run(`${big(8)} matrix:inv`)).ok).toBe(true);
  });

  test("a 64 by 64 matrix (the cell cap) is accepted and stops under a small maxSteps", async () => {
    const e = await errorOf(`${big(64)} matrix:det`, { limits: { maxSteps: 100000 } });
    expect(e.code).toBe("E_LIMIT_STEPS");
  });

  test("options never change plain-number results", async () => {
    const settings: Record<string, string | number | boolean>[] = [
      { "math.mode": "approx" },
      { "math.mode": "exact" },
      { "math.complex": true },
      { "math.complex": false },
    ];
    for (const o of settings) {
      expect(await stackOf("3 4 + 2 pow", { options: o })).toBe(await stackOf("3 4 + 2 pow"));
      expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix:det', { options: o })).toBe("int:-2");
      expect(await stackOf('matrix"[[1, 2], [3, 4]]" matrix:inv', { options: o })).toBe(
        "matrix:[[-2, 1], [3/2, -1/2]]",
      );
    }
  });
});
