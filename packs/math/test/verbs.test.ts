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

import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { ext, extText, getExtKind, registerExtKind } from "@forge/lang";
import type { ForgeRuntime, RunResult, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { cplxKind } from "../src/kinds/cplx/kind.js";
import { matrixKind } from "../src/kinds/matrix/kind.js";
import { ratKind } from "../src/kinds/rat/kind.js";
import { VERB_NAMES } from "../src/kinds/rat/verbs.js";
import { createRng } from "./helpers/rng.js";
import { high, low, none, registerToyKinds } from "./helpers/toy-kinds.js";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

/** A toy kind above `matrix` in rank, with no verbs: every kind of the pack must decline it. */
const twTop = {
  kind: "tw-top",
  rank: 100,
  equals: (a: unknown, b: unknown) => a === b,
  sizeOf: () => 16,
  toText: (p: unknown) => String(p),
};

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
  if (getExtKind("tw-top") === undefined) registerExtKind(twTop);
});

type Options = Readonly<Record<string, string | number | boolean>>;
const APPROX: Options = { "math.mode": "approx" };

const text = (v: Value): string =>
  v.tag === "ext"
    ? `${v.kind}:${extText(v.kind, v.v)}`
    : v.tag === "list"
      ? `[${v.v.map(text).join(" ")}]`
      : `${v.tag}:${String(v.v)}`;

async function stackOf(src: string, options?: Options, stack?: readonly Value[]): Promise<string> {
  const r = await rt.run(src, { options, stack });
  return r.ok ? r.stack.map(text).join(" ") : `error ${r.error.code}`;
}

async function errorOf(src: string, options?: Options, stack?: readonly Value[]) {
  const r: RunResult = await rt.run(src, { options, stack });
  if (r.ok) throw new Error(`expected an error from ${src}, got ${r.stack.map(text).join(" ")}`);
  return r.error;
}

async function valueOf(src: string, options?: Options): Promise<Value> {
  const r = await rt.run(src, { options });
  if (!r.ok) throw new Error(`${src}: ${r.error.code} ${r.error.message}`);
  if (r.stack.length !== 1) throw new Error(`${src}: ${r.stack.length} values`);
  return r.stack[0] as Value;
}

/** One case of a table: the program and the stack it leaves. */
const table = (cases: ReadonlyArray<readonly [string, string]>, options?: Options): void => {
  for (const [src, want] of cases) {
    test(`${src}${options === undefined ? "" : " (approx)"}`, async () => {
      expect(await stackOf(src, options)).toBe(want);
    });
  }
};

const BIG = "1" + "0".repeat(400);
/** 10^399, so that `${BIG0}1` is 10^400 + 1. */
const BIG0 = "1" + "0".repeat(399);

describe("plain numbers", () => {
  table([
    ["5 math:>num", "num:5"],
    ["2.5 math:>num", "num:2.5"],
    ["-0.0 math:>num", "num:0"],
    ["5 math:exact?", "bool:true"],
    ["2.5 math:exact?", "bool:false"],
    ["5 math:re", "int:5"],
    ["2.5 math:re", "num:2.5"],
    ["5 math:im", "int:0"],
    ["2.5 math:im", "num:0"],
    ["-7 math:conj", "int:-7"],
    ["-2.5 math:conj", "num:-2.5"],
    ["0 math:arg", "int:0"],
    ["7 math:arg", "int:0"],
    ["2.5 math:arg", "num:0"],
    ["0.0 math:arg", "num:0"],
    ["-7 math:arg", `num:${Math.PI}`],
    ["-2.5 math:arg", `num:${Math.PI}`],
    ["-0.0 math:arg", `num:${Math.PI}`],
  ]);
  test("an int beyond the largest double is E_RANGE", async () => {
    expect((await errorOf(`${BIG} math:>num`)).code).toBe("E_RANGE");
  });
  test("a huge int rounds correctly", async () => {
    expect(await stackOf(`${"9".repeat(30)} math:>num`)).toBe("num:1e+30");
    expect(await stackOf("9007199254740993 math:>num")).toBe("num:9007199254740992");
    expect(await stackOf("9007199254740995 math:>num")).toBe("num:9007199254740996");
  });
  test("plain results do not depend on the options", async () => {
    for (const o of [{}, APPROX, { "math.angle": "deg" }, { "math.complex": false }]) {
      for (const src of ["7 math:arg", "5 math:>num", "5 math:exact?", "2.5 math:conj"]) {
        expect(await stackOf(src, o)).toBe(await stackOf(src));
      }
    }
  });
  test("a non-number is E_TYPE naming the word", async () => {
    for (const w of ["re", "im", "conj", "arg", "exact?", ">num"]) {
      for (const lit of ['"x"', "true"]) {
        const e = await errorOf(`${lit} math:${w}`);
        expect(e.code, `${lit} ${w}`).toBe("E_TYPE");
        expect(e.message).toContain(`math:${w}`);
      }
    }
  });
});

describe("rat", () => {
  table([
    ['rat"1/3" math:>num', `num:${1 / 3}`],
    ['rat"-7/2" math:>num', "num:-3.5"],
    ['rat"1/3" math:exact?', "bool:true"],
    ['rat"1/3" math:re', "rat:1/3"],
    ['rat"1/3" math:im', "int:0"],
    ['rat"-1/3" math:conj', "rat:-1/3"],
    ['rat"1/3" math:arg', "int:0"],
    ['rat"4/2" math:arg', "int:0"],
  ]);
  test("arg of a negative fraction: E_RANGE in exact mode, pi in approx", async () => {
    const e = await errorOf('rat"-1/3" math:arg');
    expect(e.code).toBe("E_RANGE");
    expect(e.message).toContain("math:>num");
    expect(await stackOf('rat"-1/3" math:arg', APPROX)).toBe(`num:${Math.PI}`);
    expect(await stackOf('rat"-1/3" math:>num math:arg')).toBe(`num:${Math.PI}`);
  });
  test(">num is correctly rounded on huge fractions", async () => {
    expect(await stackOf(`rat"${BIG0}1/${BIG}"  math:>num`)).toBe("num:1");
    expect(await stackOf(`rat"${BIG}/3${"0".repeat(399)}" math:>num`)).toBe(`num:${10 / 3}`);
    expect(await stackOf(`rat"-${BIG}/3${"0".repeat(399)}" math:>num`)).toBe(`num:${-10 / 3}`);
    expect(await stackOf(`rat"1/3${"0".repeat(400)}" math:>num`)).toBe("num:0");
    expect(await stackOf(`rat"1/${"9".repeat(30)}" math:>num`)).toBe(`num:${1e-30}`);
  });
  test(">num of a fraction beyond the largest double is E_RANGE", async () => {
    expect((await errorOf(`rat"${BIG}/3" math:>num`)).code).toBe("E_RANGE");
  });
  test(">num agrees with the correctly rounded quotient on seeded fractions", async () => {
    const rng = createRng(0x25);
    for (let i = 0; i < 40; i++) {
      const n = BigInt(Math.floor(rng.float() * 2 ** 52)) + 1n;
      const d = BigInt(Math.floor(rng.float() * 2 ** 52)) + 2n;
      // Both fit a double exactly, and one division of exact doubles is correctly rounded.
      const want = Number(n) / Number(d);
      const got = await valueOf(`rat"${n}/${d}" math:>num`);
      // The fraction may reduce to an int when d divides n; then the program is the int's `>num`.
      expect(got.v, `${n}/${d}`).toBe(want);
    }
  });
});

describe("cplx", () => {
  table([
    ['cplx"1/2+3/4i" math:>num', "cplx:0.5+0.75i"],
    ['cplx"1+2i" math:>num', "cplx:1.0+2.0i"],
    ['cplx"1.5-2.5i" math:>num', "cplx:1.5-2.5i"],
    ['cplx"3+0i" math:>num', "num:3"],
    ['cplx"1/3+1/3i" math:exact?', "bool:true"],
    ['cplx"1.0+2.0i" math:exact?', "bool:false"],
    ['cplx"1/2+3/4i" math:re', "rat:1/2"],
    ['cplx"1/2+3/4i" math:im', "rat:3/4"],
    ['cplx"1+2i" math:re', "int:1"],
    ['cplx"1+2i" math:im', "int:2"],
    ['cplx"1.5-2.5i" math:re', "num:1.5"],
    ['cplx"1.5-2.5i" math:im', "num:-2.5"],
    ['cplx"1+2i" math:conj', "cplx:1-2i"],
    ['cplx"1/2-3/4i" math:conj', "cplx:1/2+3/4i"],
    ['cplx"1.5-2.5i" math:conj', "cplx:1.5+2.5i"],
    ['cplx"3+0i" math:arg', "int:0"],
    ['cplx"0+0i" math:arg', "int:0"],
  ]);
  test("conj of a num -0 imaginary part moves to the upper side and demotes", async () => {
    expect(await stackOf('cplx"-2.0-0.0i" math:conj')).toBe("num:-2");
    expect(await stackOf('cplx"-2.0+0.0i" math:conj')).toBe("cplx:-2.0-0.0i");
  });
  test("im of a num -0 imaginary part keeps its sign", async () => {
    const v = await valueOf('cplx"-2.0-0.0i" math:im');
    expect(Object.is(v.v, -0)).toBe(true);
  });
  test("arg is atan2 in radians, and in degrees in deg mode", async () => {
    const want = Math.atan2(2, 1);
    expect(await stackOf('cplx"1+2i" math:arg', APPROX)).toBe(`num:${want}`);
    expect(await stackOf('cplx"1+2i" math:arg', { ...APPROX, "math.angle": "deg" })).toBe(
      `num:${(want * 180) / Math.PI}`,
    );
    expect(await stackOf('cplx"1.0+2.0i" math:arg')).toBe(`num:${want}`);
    expect(await stackOf('cplx"1.0+2.0i" math:arg', { "math.angle": "deg" })).toBe(
      `num:${(want * 180) / Math.PI}`,
    );
  });
  test("arg in deg mode is exact on the axes and diagonals of exact points, in both modes", async () => {
    const DEG = { "math.angle": "deg" };
    const both = { ...DEG, ...APPROX };
    for (const [lit, want] of [
      ['cplx"3+0i"', "int:0"],
      ['cplx"i"', "int:90"],
      ['cplx"-2i"', "int:-90"],
      ['cplx"-1+0i"', "int:180"],
      ['cplx"1+i"', "int:45"],
      ['cplx"-1+i"', "int:135"],
      ['cplx"-1-i"', "int:-135"],
      ['cplx"1-i"', "int:-45"],
    ] as const) {
      expect(await stackOf(`${lit} math:arg`, DEG), lit).toBe(want);
      expect(await stackOf(`${lit} math:arg`, both), lit).toBe(want);
    }
    expect((await errorOf('cplx"1+2i" math:arg', DEG)).code).toBe("E_RANGE");
    expect(await stackOf('cplx"-1.0+0.0i" math:arg', DEG)).toBe("num:180");
    expect(await stackOf('cplx"-1.0-0.0i" math:arg', DEG)).toBe("num:-180");
  });
  test("arg of a real in deg mode: an exact negative is the int 180, a num is in degrees", async () => {
    const DEG = { "math.angle": "deg" };
    expect(await stackOf("-1 math:arg", DEG)).toBe("int:180");
    expect(await stackOf("7 math:arg", DEG)).toBe("int:0");
    expect(await stackOf('rat"-1/3" math:arg', DEG)).toBe("int:180");
    expect(await stackOf('rat"-1/3" math:arg', { ...DEG, ...APPROX })).toBe("int:180");
    expect(await stackOf('rat"1/3" math:arg', DEG)).toBe("int:0");
    expect(await stackOf("-2.5 math:arg", DEG)).toBe("num:180");
    expect(await stackOf("2.5 math:arg", DEG)).toBe("num:0");
    expect(await stackOf("-1 math:arg")).toBe(`num:${Math.PI}`);
    expect(await stackOf('rat"-1/3" math:arg', APPROX)).toBe(`num:${Math.PI}`);
    expect(await stackOf('matrix"[[-1, 2, -5.0]]" math:arg', DEG)).toBe("matrix:[[180, 0, 180.0]]");
  });
  test("arg of an exact non-real number is E_RANGE in exact mode", async () => {
    const e = await errorOf('cplx"1+2i" math:arg');
    expect(e.code).toBe("E_RANGE");
    expect(e.message).toContain("math:>num");
    expect(await stackOf('cplx"-1+0i" math:arg')).toBe("error E_RANGE");
  });
  test("arg on both sides of the cut", async () => {
    expect(await stackOf('cplx"-1.0+0.0i" math:arg')).toBe(`num:${Math.PI}`);
    expect(await stackOf('cplx"-1.0-0.0i" math:arg')).toBe(`num:${-Math.PI}`);
    expect(await stackOf('cplx"-1+0i" math:arg', APPROX)).toBe(`num:${Math.PI}`);
  });
  test("arg agrees with the imaginary part of ln on seeded points and on the cut", async () => {
    const rng = createRng(0x2a);
    const pts: string[] = [];
    for (let i = 0; i < 40; i++) {
      const re = (rng.float() * 20 - 10).toFixed(3);
      const im = (rng.float() * 20 - 10).toFixed(3);
      pts.push(`${re}${Number(im) < 0 ? "" : "+"}${im}i`);
    }
    pts.push("-3.0+0.0i", "-3.0-0.0i", "2.0+0.0i", "2.0-0.0i", "0.0+1.0i", "0.0-1.0i");
    for (const p of pts) {
      const a = await valueOf(`cplx"${p}" math:arg`);
      const l = await valueOf(`cplx"${p}" ln math:im`);
      expect(Object.is(a.v, l.v), `${p}: arg ${String(a.v)} ln ${String(l.v)}`).toBe(true);
    }
  });
  test(">num of a Gaussian rational with huge parts rounds each part", async () => {
    expect(await stackOf(`cplx"${BIG0}1/${BIG}+1/3i" math:>num`)).toBe(`cplx:1.0+${1 / 3}i`);
    expect((await errorOf(`cplx"${BIG}/3+1i" math:>num`)).code).toBe("E_RANGE");
  });
  test("a cplx is exact until >num", async () => {
    expect(await stackOf('cplx"1/3+1/3i" math:>num math:exact?')).toBe("bool:false");
  });
});

describe("matrix", () => {
  table([
    ['matrix"[[1, 2], [3, 4]]" math:exact?', "bool:true"],
    ['matrix"[[1, 2.0], [3, 4]]" math:exact?', "bool:false"],
    ['matrix"[[1, 1/2], [3i, 4]]" math:exact?', "bool:true"],
    ['matrix"[[1, 1/2], [3.0i, 4]]" math:exact?', "bool:false"],
    ['matrix"[[1, 1/2], [3, 4]]" math:>num', "matrix:[[1.0, 0.5], [3.0, 4.0]]"],
    ['matrix"[1 1/2 2i]" math:>num', "matrix:[1.0 0.5 2.0i]"],
    ['matrix"[[1, 2i], [3, 4]]" math:re', "matrix:[[1, 0], [3, 4]]"],
    ['matrix"[[1, 2i], [3, 4]]" math:im', "matrix:[[0, 2], [0, 0]]"],
    ['matrix"[[1, 2i], [3, 4.5]]" math:im', "matrix:[[0, 2], [0, 0.0]]"],
    ['matrix"[[1, 2i], [3, 4]]" math:conj', "matrix:[[1, -2i], [3, 4]]"],
    ['matrix"[1 2i 1/2]" math:conj', "matrix:[1 -2i 1/2]"],
    ['matrix"[[1, 2], [3, 4]]" math:arg', "matrix:[[0, 0], [0, 0]]"],
    ['matrix"[[-1, 2.0]]" math:arg', `matrix:[[${Math.PI}, 0.0]]`],
  ]);
  test("shape and vector flag are kept", async () => {
    const m = await valueOf('matrix"[[1, 2, 3], [4, 5, 6]]" math:>num');
    const p = (m as { v: { rows: number; cols: number; vector: boolean } }).v;
    expect([p.rows, p.cols, p.vector]).toEqual([2, 3, false]);
    const v = await valueOf('matrix"[1 2 3]" math:conj');
    const q = (v as { v: { rows: number; cols: number; vector: boolean } }).v;
    expect([q.rows, q.cols, q.vector]).toEqual([1, 3, true]);
  });
  test("arg of a matrix with a negative exact cell follows the mode", async () => {
    expect(await stackOf('matrix"[[1, -1/2]]" math:arg')).toBe("error E_RANGE");
    expect(await stackOf('matrix"[[1, -1/2]]" math:arg', APPROX)).toBe(`matrix:[[0, ${Math.PI}]]`);
  });
  test("a matrix cell beyond the largest double is E_RANGE in >num", async () => {
    expect(await stackOf(`matrix"[[1, ${BIG}/3]]" math:>num`)).toBe("error E_RANGE");
  });
  test("a matrix of complex cells: >num then exact? is false", async () => {
    expect(await stackOf('matrix"[[1/2+1/3i]]" math:>num math:exact?')).toBe("bool:false");
  });
});

describe("mode words", () => {
  for (const mode of ["exact", "approx"]) {
    for (const angle of ["rad", "deg"]) {
      for (const complex of [true, false]) {
        test(`${mode} ${angle} ${String(complex)}`, async () => {
          const o = { "math.mode": mode, "math.angle": angle, "math.complex": complex };
          expect(await stackOf("math:mode math:angle math:complex?", o)).toBe(
            `str:${mode} str:${angle} bool:${String(complex)}`,
          );
        });
      }
    }
  }
  test("the defaults", async () => {
    expect(await stackOf("math:mode math:angle math:complex?")).toBe("str:exact str:rad bool:true");
  });
});

describe("decline", () => {
  const verbs = (k: { verbs?: Record<string, unknown> }) =>
    k.verbs as Record<string, (a: Value[], c: never) => unknown>;
  const kinds = [ratKind, cplxKind, matrixKind] as const;
  for (const k of kinds) {
    test(`${k.kind} declines a higher-rank and an unranked operand`, () => {
      for (const name of VERB_NAMES) {
        const f = verbs(k)[name] as (a: Value[], c: never) => unknown;
        for (const other of [ext("tw-top", 1), none(1), high(1)]) {
          if (k.kind === "matrix") {
            // matrix verbs take their own kind only
            expect(f([other], undefined as never), `${k.kind} ${name}`).toBeUndefined();
          } else if (
            k.rank !== undefined &&
            (getExtKind((other as { kind: string }).kind)?.rank ?? Infinity) > k.rank
          ) {
            expect(f([other], undefined as never), `${k.kind} ${name}`).toBeUndefined();
          }
        }
      }
    });
    test(`${k.kind} has every verb`, () => {
      expect(Object.keys(k.verbs ?? {}).sort()).toEqual([...VERB_NAMES].sort());
    });
  }
  test("a kind above every math kind is E_TYPE through the public words", async () => {
    for (const w of ["re", "im", "conj", "arg", "exact?", ">num"]) {
      for (const top of [ext("tw-top", 1), none(1), low(1)]) {
        expect((await errorOf(`math:${w}`, undefined, [top])).code).toBe("E_TYPE");
      }
    }
  });
});
