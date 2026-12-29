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
 * The `cplx` kind through a real runtime with the math pack loaded (MATH.md sections 5.3 to 5.7 and 6.1): dispatch and the
 * decline rule (the T3 cells and T5 of section 5.7, a toy kind standing in for `qty`), arithmetic against an independent
 * Gaussian-rational oracle on seeded operands in both orders over int, rat, cplx and num mixes, exact results, the branch
 * cuts of `README.md` through the kind (the exact literal and both signs of a `num` zero), identities, the words, the
 * options, and the charge. The functions on doubles are in `src/kinds/cplx/funcs.test.ts`.
 */
import { fileURLToPath } from "node:url";
import { createPackLoader } from "@forge/packs";
import { assembleRuntime } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { ext, extText, int, num, registerExtKind } from "@forge/lang";
import type { ForgeRuntime, Limits, RunResult, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { cplxKind } from "../src/kinds/cplx/kind.js";
import type { CplxPayload } from "../src/kinds/cplx/kind.js";
import { cplxPayload, parseCplx } from "../src/kinds/cplx/payload.js";
import { keep } from "../src/kinds/cplx/value.js";
import { ratPayloadOf } from "../src/kinds/rat/payload.js";
import { declineAbove } from "@forge/packs/kernel";
import { CUTS } from "./helpers/cuts.js";
import type { Cut } from "./helpers/cuts.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { none, registerToyKinds } from "./helpers/toy-kinds.js";

const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(
  /\/$/,
  "",
);

/** A toy kind standing in for `qty` (rank 30): it multiplies and adds its own kind, and declines a `cplx` (MD13). */
const twQty = {
  kind: "tw-qty",
  rank: 30,
  equals: (a: unknown, b: unknown) => a === b,
  sizeOf: () => 16,
  toText: (p: unknown) => String(p),
  methods: {
    "*": (args: readonly Value[]) =>
      declineAbove(30, args) || args.some((a) => a.tag === "ext" && a.kind === "cplx")
        ? undefined
        : ext("tw-qty", 1),
  },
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
  registerExtKind(twQty);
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
      : `${v.tag}:${String(v.v)}`;

/** The stack of a run as `kind:text` items, or `error CODE`. */
async function stackOf(src: string, o: RunOpts = {}): Promise<string> {
  const r = await rt.run(src, o);
  return r.ok ? r.stack.map(text).join(" ") : `error ${r.error.code}`;
}

async function errorOf(src: string, o: RunOpts = {}): Promise<RunResult & { ok: false }> {
  const r = await rt.run(src, o);
  if (r.ok) throw new Error(`expected an error from ${src}, got ${r.stack.map(text).join(" ")}`);
  return r;
}

/** The single value a program leaves, or a failure. */
async function valueOf(src: string, o: RunOpts = {}): Promise<Value> {
  const r = await rt.run(src, o);
  if (!r.ok) throw new Error(`${src}: ${r.error.code} ${r.error.message}`);
  if (r.stack.length !== 1) throw new Error(`${src}: ${r.stack.length} values`);
  return r.stack[0] as Value;
}

const APPROX = { options: { "math.mode": "approx" } } as const;

/** The parts of a number as doubles, a plain number having the imaginary part `+0`. */
function partsOf(v: Value): { re: number; im: number; cplx: boolean } {
  if (v.tag === "int" || v.tag === "num") return { re: Number(v.v), im: 0, cplx: false };
  if (v.tag === "ext" && v.kind === "cplx") {
    const p = v.v as CplxPayload;
    const n = (x: Value): number =>
      x.tag === "ext"
        ? Number((x.v as { n: bigint; d: bigint }).n) / Number((x.v as { d: bigint }).d)
        : Number(x.v);
    return { re: n(p.re), im: n(p.im), cplx: true };
  }
  throw new Error(`not a number: ${text(v)}`);
}

const close = (
  got: { re: number; im: number },
  want: { re: number; im: number },
  tol: number,
  what: string,
): void => {
  const scale = Math.max(1, Math.hypot(want.re, want.im));
  expect(
    Math.abs(got.re - want.re),
    `${what}: ${got.re}+${got.im}i vs ${want.re}+${want.im}i`,
  ).toBeLessThanOrEqual(tol * scale);
  expect(
    Math.abs(got.im - want.im),
    `${what}: ${got.re}+${got.im}i vs ${want.re}+${want.im}i`,
  ).toBeLessThanOrEqual(tol * scale);
};

// ---------------------------------------------------------------------------------------------
// Literals, demotion and equality
// ---------------------------------------------------------------------------------------------

describe("literals, demotion and equality", () => {
  test("a literal keeps its kind; every result demotes (MATH.md section 5.4)", async () => {
    expect(await stackOf('cplx"3+4i"')).toBe("cplx:3+4i");
    expect(await stackOf('cplx"3+0i"')).toBe("cplx:3");
    expect(await stackOf('cplx"1/2-3/4i"')).toBe("cplx:1/2-3/4i");
    expect(await stackOf('cplx"1+i" cplx"1-i" *')).toBe("int:2");
    expect(await stackOf('cplx"1+i" cplx"1-i" +')).toBe("int:2");
    expect(await stackOf('cplx"1/2+i" cplx"1/2-i" +')).toBe("int:1");
    expect(await stackOf('cplx"1/2+i" cplx"1/2+i" cplx"-1/2-i" +  +')).toBe("cplx:1/2+i");
    expect(await stackOf('cplx"1+2i" cplx"3-2i" +')).toBe("int:4");
    expect(await stackOf('cplx"3+0i" cplx"1+0i" +')).toBe("int:4");
  });

  test("= : equal payloads are equal; a literal with a zero imaginary part is not equal to the int until norm", async () => {
    expect(await stackOf('cplx"1+2i" cplx"1+2i" =')).toBe("bool:true");
    expect(await stackOf('cplx"2/4+2i" cplx"1/2+2i" =')).toBe("bool:true");
    expect(await stackOf('cplx"1+2i" cplx"1+3i" =')).toBe("bool:false");
    expect(await stackOf('cplx"3+0i" 3 =')).toBe("bool:false");
    expect(await stackOf('cplx"3+0i" cplx:norm 3 =')).toBe("bool:true");
    expect(await stackOf('cplx"1+2i" cplx"1.0+2.0i" =')).toBe("bool:false");
    expect(await stackOf('cplx"1.5+0.0i" cplx"1.5-0.0i" =')).toBe("bool:true");
  });

  test("a num -0 imaginary part is kept, a num +0 is demoted, and an exact 0 is demoted", async () => {
    // (1.5 + 2.0i) (1.5 - 2.0i): imaginary part 3 - 3 = +0, so a plain num.
    expect(await stackOf('cplx"1.5+2.0i" cplx"1.5-2.0i" *')).toBe("num:6.25");
    // conj-like: -0.0 imaginary part survives a negation of a positive zero.
    expect(await stackOf('cplx"-1.5+0.0i" neg')).toBe("cplx:1.5-0.0i");
    expect(await stackOf('cplx"1.5+0.0i" neg')).toBe("cplx:-1.5-0.0i");
    expect(await stackOf('cplx"1.5+2.0i" cplx"0.0-2.0i" +')).toBe("num:1.5");
    expect(await stackOf('cplx"1.5+2.0i" cplx"0.0-2.0i" -')).toBe("cplx:1.5+4.0i");
  });

  test("a num part makes both parts num (MATH.md section 5.5)", async () => {
    expect(await stackOf('cplx"1+2i" 0.5 +')).toBe("cplx:1.5+2.0i");
    expect(await stackOf('0.5 cplx"1+2i" +')).toBe("cplx:1.5+2.0i");
    expect(await stackOf('cplx"1/3+2i" 0.5 *')).toBe(`cplx:${(1 / 3) * 0.5}+1.0i`);
    expect(await stackOf('cplx"1+2i" cplx"1.5-1.0i" +')).toBe("cplx:2.5+1.0i");
  });
});

// ---------------------------------------------------------------------------------------------
// Dispatch: the decline rule, T3 cells and T5
// ---------------------------------------------------------------------------------------------

describe("dispatch (MATH.md sections 5.3 and 5.7)", () => {
  const cplx = (src: string): Value => ext("cplx", parseCplx(src));
  const rat = (n: bigint, d: bigint): Value => ext("rat", ratPayloadOf(n, d, 65536));

  test("T3 cells: a cplx times cplx, int, rat, and zero, in both operand orders", async () => {
    const one = cplx("1+i");
    const cells: Array<[Value, string]> = [
      [cplx("1/2+3/4i"), "cplx:-1/4+5/4i"],
      [int(2), "cplx:2+2i"],
      [int(0), "int:0"],
      [rat(1n, 3n), "cplx:1/3+1/3i"],
    ];
    for (const [cell, want] of cells) {
      for (const order of [
        [cell, one],
        [one, cell],
      ]) {
        const r = await rt.run("*", { stack: order });
        expect(r.ok && r.stack.map(text).join(" ")).toBe(want);
      }
    }
  });

  test("T5: a cplx and a higher kind that cannot hold it: both decline, E_TYPE with the word", async () => {
    const q = ext("tw-qty", 1);
    for (const stack of [
      [cplx("1+i"), q],
      [q, cplx("1+i")],
    ]) {
      const r = await errorOf("*", { stack });
      expect(r.error.code).toBe("E_TYPE");
      expect(r.error.detail?.word).toBe("*");
    }
    // The toy qty with a plain number still answers (it is the higher kind and handles it).
    const ok = await rt.run("*", { stack: [q, int(2)] });
    expect(ok.ok && text(ok.stack[0] as Value)).toBe("tw-qty:1");
  });

  test("cplx declines a kind with no rank, a str, a list and a bool: E_TYPE", async () => {
    for (const other of [
      none(1),
      { tag: "str", v: "x" } as Value,
      { tag: "bool", v: true } as Value,
    ]) {
      for (const order of [
        [cplx("1+i"), other],
        [other, cplx("1+i")],
      ]) {
        for (const word of ["+", "-", "*", "/"]) {
          const r = await errorOf(word, { stack: order });
          expect(r.error.code, word).toBe("E_TYPE");
        }
      }
    }
  });

  test("a cplx has no order and no structure: compare, min, max, floor, ceil, round, atan2, len, nth are E_TYPE", async () => {
    for (const src of [
      'cplx"1+i" cplx"2+i" <',
      'cplx"1+i" 2 >',
      '1 cplx"1+i" <=',
      'cplx"1+i" cplx"1+i" >=',
      'cplx"1+i" cplx"2" min',
      'cplx"1+i" 3 max',
      'cplx"1+i" floor',
      'cplx"1+i" ceil',
      'cplx"1+i" round',
      'cplx"1+i" 1 atan2',
      'cplx"1+i" len',
      'cplx"1+i" 0 nth',
      'cplx"1+i" rev',
    ]) {
      expect((await errorOf(src)).error.code, src).toBe("E_TYPE");
    }
  });

  test("a rat or int beside a cplx: the cplx handles it, whatever the order", async () => {
    expect(await stackOf('rat"1/2" cplx"1+i" +')).toBe("cplx:3/2+i");
    expect(await stackOf('cplx"1+i" rat"1/2" -')).toBe("cplx:1/2+i");
    expect(await stackOf('rat"1/2" cplx"1+i" -')).toBe("cplx:-1/2-i");
    expect(await stackOf('3 cplx"1+i" -')).toBe("cplx:2-i");
  });
});

// ---------------------------------------------------------------------------------------------
// The arithmetic against a Gaussian-rational oracle
// ---------------------------------------------------------------------------------------------

interface Q {
  readonly n: bigint;
  readonly d: bigint;
}
interface G {
  readonly re: Q;
  readonly im: Q;
}
const absB = (x: bigint): bigint => (x < 0n ? -x : x);
function gcdB(a: bigint, b: bigint): bigint {
  a = absB(a);
  b = absB(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}
function q(n: bigint, d: bigint): Q {
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcdB(n, d);
  return g === 0n ? { n: 0n, d: 1n } : { n: n / g, d: d / g };
}
const qa = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
const qs = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
const qm = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);
const qd = (a: Q, b: Q): Q => q(a.n * b.d, a.d * b.n);
const gadd = (a: G, b: G): G => ({ re: qa(a.re, b.re), im: qa(a.im, b.im) });
const gsub = (a: G, b: G): G => ({ re: qs(a.re, b.re), im: qs(a.im, b.im) });
const gmul = (a: G, b: G): G => ({
  re: qs(qm(a.re, b.re), qm(a.im, b.im)),
  im: qa(qm(a.re, b.im), qm(a.im, b.re)),
});
function gdiv(a: G, b: G): G {
  const den = qa(qm(b.re, b.re), qm(b.im, b.im));
  const n = gmul(a, { re: b.re, im: qs({ n: 0n, d: 1n }, b.im) });
  return { re: qd(n.re, den), im: qd(n.im, den) };
}
const isZeroG = (g: G): boolean => g.re.n === 0n && g.im.n === 0n;

/** A generated operand: the value to push and its exact meaning. */
interface Opd {
  readonly value: Value;
  readonly g: G;
  readonly label: string;
}

function ratValue(x: Q): Value {
  return x.d === 1n ? int(x.n) : ext("rat", ratPayloadOf(x.n, x.d, 65536));
}

function genExact(rng: Rng): Opd {
  const part = (): Q => q(BigInt(rng.int(-30, 30)), BigInt(rng.int(1, 12)));
  const kind = rng.int(0, 3);
  const zero: Q = { n: 0n, d: 1n };
  if (kind === 0) {
    const x = q(BigInt(rng.int(-30, 30)), 1n);
    return { value: ratValue(x), g: { re: x, im: zero }, label: `int ${x.n}` };
  }
  if (kind === 1) {
    const x = part();
    return { value: ratValue(x), g: { re: x, im: zero }, label: `rat ${x.n}/${x.d}` };
  }
  const re = part();
  const im = kind === 2 ? q(BigInt(rng.int(-30, 30)), 1n) : part();
  return {
    value: keep(cplxPayload(ratValue(re), ratValue(im))),
    g: { re, im },
    label: `cplx ${re.n}/${re.d}+${im.n}/${im.d}i`,
  };
}

/** The meaning of a result: a plain number (int, rat) or a cplx. */
function exactOf(v: Value): { g: G; isCplx: boolean } {
  const toQ = (x: Value): Q =>
    x.tag === "int" ? q(BigInt(x.v), 1n) : q((x.v as { n: bigint }).n, (x.v as { d: bigint }).d);
  if (v.tag === "int" || (v.tag === "ext" && v.kind === "rat")) {
    return { g: { re: toQ(v), im: { n: 0n, d: 1n } }, isCplx: false };
  }
  const p = (v as { v: CplxPayload }).v;
  return { g: { re: toQ(p.re), im: toQ(p.im) }, isCplx: true };
}

const isCplx = (v: Value): boolean => v.tag === "ext" && v.kind === "cplx";

describe("the arithmetic against an independent Gaussian-rational oracle", () => {
  const ops: Array<["+" | "-" | "*" | "/", (a: G, b: G) => G]> = [
    ["+", gadd],
    ["-", gsub],
    ["*", gmul],
    ["/", gdiv],
  ];

  test("seeded exact operands, int, rat and cplx, in both orders: values and demotion agree", async () => {
    const rng = createRng(31);
    let cplxResults = 0;
    for (let i = 0; i < 300; i++) {
      const a = genExact(rng);
      const b = genExact(rng);
      if (!isCplx(a.value) && !isCplx(b.value)) {
        continue; // neither is a cplx: core and rat handle it
      }
      for (const [word, fn] of ops) {
        const r = await rt.run(word, { stack: [a.value, b.value] });
        if (word === "/" && isZeroG(b.g)) {
          expect(!r.ok && r.error.code, `${a.label} / ${b.label}`).toBe("E_DIV_ZERO");
          continue;
        }
        if (!r.ok) throw new Error(`${a.label} ${word} ${b.label}: ${r.error.code}`);
        const want = fn(a.g, b.g);
        const got = exactOf(r.stack[0] as Value);
        const label = `${a.label} ${word} ${b.label}`;
        expect(got.g, label).toEqual(want);
        // Demotion: a cplx result has a non-zero imaginary part, and only then.
        expect(got.isCplx, label).toBe(want.im.n !== 0n);
        if (got.isCplx) cplxResults++;
      }
    }
    expect(cplxResults).toBeGreaterThan(300);
  });

  test("seeded num mixes: + - * are the floating-point formulas, / is within rounding, and the family is num", async () => {
    const rng = createRng(32);
    const f = (): number => rng.int(-4000, 4000) / 64;
    for (let i = 0; i < 200; i++) {
      const [a, b, c, d] = [f(), f(), f(), f()];
      const za = cplxPayload(num(a), num(b));
      const zb = cplxPayload(num(c), num(d));
      const A = keep(za);
      const B = keep(zb);
      const cases: Array<[string, { re: number; im: number }]> = [
        ["+", { re: a + c, im: b + d }],
        ["-", { re: a - c, im: b - d }],
        ["*", { re: a * c - b * d, im: a * d + b * c }],
      ];
      for (const [word, want] of cases) {
        const r = await rt.run(word, { stack: [A, B] });
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        const got = partsOf(r.stack[0] as Value);
        expect(got.re).toBe(want.re);
        expect(got.im).toBe(want.im);
      }
      if (c !== 0 || d !== 0) {
        const r = await rt.run("/", { stack: [A, B] });
        if (!r.ok) throw new Error("division failed");
        const den = c * c + d * d;
        close(
          partsOf(r.stack[0] as Value),
          { re: (a * c + b * d) / den, im: (b * c - a * d) / den },
          1e-13,
          "num /",
        );
      }
      // A real exact operand beside a num cplx: the real converts and the result is num.
      const k = rng.int(-9, 9);
      for (const order of [
        [int(k), A],
        [A, int(k)],
      ]) {
        const r = await rt.run("*", { stack: order });
        expect(r.ok).toBe(true);
        if (r.ok) expect(text(r.stack[0] as Value)).toMatch(/^(cplx|num):/);
      }
    }
  });

  test("a real operand adds to the real part only, so the sign of a zero imaginary part is kept", async () => {
    // (-0.0 imaginary part) + 1 = the same imaginary part; 1 - (that) negates it.
    expect(await stackOf('cplx"2.0-0.0i" 1 +')).toBe("cplx:3.0-0.0i");
    expect(await stackOf('1 cplx"2.0+3.0i" -')).toBe("cplx:-1.0-3.0i");
    expect(await stackOf('1 cplx"2.0-0.0i" -')).toBe("num:-1");
  });

  test("division: by exact zero, by num zero, by a zero cplx is E_DIV_ZERO; by a tiny num it is E_RANGE past the double range", async () => {
    for (const src of [
      'cplx"1+i" 0 /',
      'cplx"1+i" 0.0 /',
      'cplx"1+i" cplx"0" /',
      'cplx"1.5+i" cplx"0.0+0.0i" /',
      '1 cplx"0+0i" /',
      'cplx"1+i" rat"0" /',
    ]) {
      expect((await errorOf(src)).error.code, src).toBe("E_DIV_ZERO");
    }
    expect((await errorOf('cplx"1e300+1e300i" cplx"1e-300+1e-300i" /')).error.code).toBe("E_RANGE");
    expect((await errorOf('cplx"1e300+1e300i" cplx"1e300+1e300i" *')).error.code).toBe("E_RANGE");
  });

  test("exact arithmetic on exact parts: (1+2i)/(3-4i) = -1/5+2/5i", async () => {
    expect(await stackOf('cplx"1+2i" cplx"3-4i" /')).toBe("cplx:-1/5+2/5i");
    expect(await stackOf('cplx"1+2i" 2 /')).toBe("cplx:1/2+i");
    expect(await stackOf('1 cplx"1+i" /')).toBe("cplx:1/2-1/2i");
    expect(await stackOf('cplx"1+i" cplx"1+i" /')).toBe("int:1");
  });
});

// ---------------------------------------------------------------------------------------------
// neg, abs, sqrt, pow
// ---------------------------------------------------------------------------------------------

describe("neg, abs, sqrt and pow", () => {
  test("neg", async () => {
    expect(await stackOf('cplx"1+2i" neg')).toBe("cplx:-1-2i");
    expect(await stackOf('cplx"1/2-i" neg')).toBe("cplx:-1/2+i");
    expect(await stackOf('cplx"1.5+2.5i" neg')).toBe("cplx:-1.5-2.5i");
  });

  test("abs is exact when the sum of squares is a perfect square of a fraction, else per the mode", async () => {
    expect(await stackOf('cplx"3+4i" abs')).toBe("int:5");
    expect(await stackOf('cplx"-5+12i" abs')).toBe("int:13");
    expect(await stackOf('cplx"3/5+4/5i" abs')).toBe("int:1");
    expect(await stackOf('cplx"1/2+3/2i" abs')).toBe("error E_RANGE"); // sqrt(5/2): no exact result
    const r = await errorOf('cplx"1+i" abs');
    expect((r.error.detail as { reason: string }).reason).toBe("no exact result");
    expect(await stackOf('cplx"1+i" abs', APPROX)).toBe(`num:${Math.SQRT2}`);
    expect(await stackOf('cplx"3.0+4.0i" abs')).toBe("num:5");
    expect(await stackOf('cplx"3+0i" abs')).toBe("int:3");
    expect(await stackOf('cplx"-3+0i" abs')).toBe("int:3");
  });

  test("sqrt is exact for the squares of Gaussian rationals, with the root of positive real part, and +i on the cut", async () => {
    expect(await stackOf('cplx"3+4i" sqrt')).toBe("cplx:2+i");
    expect(await stackOf('cplx"3-4i" sqrt')).toBe("cplx:2-i");
    expect(await stackOf('cplx"-3+4i" sqrt')).toBe("cplx:1+2i");
    expect(await stackOf('cplx"-3-4i" sqrt')).toBe("cplx:1-2i");
    expect(await stackOf('cplx"2i" sqrt')).toBe("cplx:1+i");
    expect(await stackOf('cplx"-2i" sqrt')).toBe("cplx:1-i");
    expect(await stackOf('cplx"-4+0i" sqrt')).toBe("cplx:2i");
    expect(await stackOf('cplx"-1/4+0i" sqrt')).toBe("cplx:1/2i");
    expect(await stackOf('cplx"4+0i" sqrt')).toBe("int:2");
    expect(await stackOf('cplx"0" sqrt')).toBe("int:0");
    expect(await stackOf('cplx"-3/4+i" sqrt')).toBe("cplx:1/2+i");
    // Not a square: no exact result in exact mode, a num pair in approx.
    const r = await errorOf('cplx"i" sqrt');
    expect((r.error.detail as { reason: string }).reason).toBe("no exact result");
    expect(await stackOf('cplx"1+i" sqrt')).toBe("error E_RANGE");
    const approx = partsOf(await valueOf('cplx"i" sqrt', APPROX));
    close(approx, { re: Math.SQRT1_2, im: Math.SQRT1_2 }, 1e-15, "sqrt i");
  });

  test("sqrt(z)^2 = z for the exact roots, seeded", async () => {
    const rng = createRng(33);
    for (let i = 0; i < 100; i++) {
      // A Gaussian rational w, its square z: sqrt(z) is w or -w, whichever has the non-negative real part.
      const w = genExact(rng);
      if (w.value.tag !== "ext" || w.value.kind !== "cplx") continue;
      const z = gmul(w.g, w.g);
      const zv = z.im.n === 0n ? ratValue(z.re) : keep(cplxPayload(ratValue(z.re), ratValue(z.im)));
      const r = await rt.run("sqrt", { stack: [zv] });
      if (!r.ok) throw new Error(`sqrt of ${text(zv)}: ${r.error.code}`);
      const got = exactOf(r.stack[0] as Value).g;
      expect(gmul(got, got)).toEqual(z);
      expect(got.re.n >= 0n).toBe(true);
      if (got.re.n === 0n) expect(got.im.n >= 0n).toBe(true);
    }
  });

  test("pow: an exact integer power, negative inverts, zero cases", async () => {
    expect(await stackOf('cplx"1+i" 2 pow')).toBe("cplx:2i");
    expect(await stackOf('cplx"1+i" 8 pow')).toBe("int:16");
    expect(await stackOf('cplx"1+i" -2 pow')).toBe("cplx:-1/2i");
    expect(await stackOf('cplx"i" 4 pow')).toBe("int:1");
    expect(await stackOf('cplx"i" 3 pow')).toBe("cplx:-i");
    expect(await stackOf('cplx"3/5+4/5i" 2 pow')).toBe("cplx:-7/25+24/25i");
    expect(await stackOf('cplx"1+i" 0 pow')).toBe("int:1");
    expect(await stackOf('cplx"0" 0 pow')).toBe("int:1");
    expect(await stackOf('cplx"0" 3 pow')).toBe("int:0");
    expect(await stackOf('cplx"0" -1 pow')).toBe("error E_DIV_ZERO");
    expect(await stackOf('cplx"1+i" rat"3" pow')).toBe("cplx:-2+2i");
    // The exponent must be an integer: a num, a non-integer rat and a cplx are E_TYPE, and so is a real base with a cplx exponent.
    for (const src of [
      'cplx"1+i" 2.0 pow',
      'cplx"1+i" rat"1/2" pow',
      'cplx"1+i" cplx"2" pow',
      '2 cplx"1+i" pow',
    ]) {
      expect((await errorOf(src)).error.code, src).toBe("E_TYPE");
    }
    // num parts: float repeated multiplication.
    close(partsOf(await valueOf('cplx"1.0+1.0i" 4 pow')), { re: -4, im: 0 }, 1e-15, "(1+i)^4 num");
  });

  test("pow is the exponentiation by squaring: the exact power matches repeated multiplication, and a huge one hits the limit", async () => {
    let want = await valueOf('cplx"2/3-1/5i"');
    for (let k = 2; k <= 9; k++) {
      want = await valueOf("*", { stack: [want, ext("cplx", parseCplx("2/3-1/5i"))] });
      expect(await stackOf(`cplx"2/3-1/5i" ${k} pow`), `k = ${k}`).toBe(text(want));
    }
    expect((await errorOf('cplx"3+4i" 100000 pow')).error.code).toBe("E_LIMIT_VALUE");
    expect(await stackOf('cplx"i" 1000000007 pow')).toBe("cplx:-i");
    expect(await stackOf('cplx"-1+0i" 1000000001 pow')).toBe("int:-1");
  });

  test("fpow is the float power, principal branch, and always num; a zero base needs a positive exponent", async () => {
    close(partsOf(await valueOf('cplx"1+i" 2 fpow')), { re: 0, im: 2 }, 1e-15, "(1+i)^2 fpow");
    expect(await stackOf('cplx"1+i" 2 fpow')).toBe("cplx:2.0i");
    close(
      partsOf(await valueOf('cplx"1+i" 0.5 fpow')),
      { re: 1.0986841134678098, im: 0.45508986056222733 },
      1e-14,
      "(1+i)^0.5",
    );
    expect(await stackOf('cplx"0" 0 fpow')).toBe("num:1");
    expect(await stackOf('cplx"0" 2 fpow')).toBe("num:0");
    expect((await errorOf('cplx"0" -1 fpow')).error.code).toBe("E_RANGE");
    expect((await errorOf('cplx"0" cplx"0+i" fpow')).error.code).toBe("E_RANGE");
    // exp(w ln z): i^i = exp(-pi/2).
    close(
      partsOf(await valueOf('cplx"i" cplx"i" fpow')),
      { re: Math.exp(-Math.PI / 2), im: 0 },
      1e-15,
      "i^i",
    );
    // A real base with a cplx exponent: lifted, on the +0 side of the cut.
    close(
      partsOf(await valueOf('-8 cplx"0.3333333333333333+0.0i" fpow')),
      { re: 1, im: Math.sqrt(3) },
      1e-15,
      "(-8)^(1/3)",
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The transcendental words
// ---------------------------------------------------------------------------------------------

describe("the transcendental words: exact mode, approx mode and the trivial exact cases", () => {
  const words = [
    "exp",
    "ln",
    "log2",
    "log10",
    "sin",
    "cos",
    "tan",
    "asin",
    "acos",
    "atan",
    "sinh",
    "cosh",
    "tanh",
  ];

  test("exact mode: an exact operand with no exact result is E_RANGE, naming math:>num", async () => {
    for (const w of words) {
      const r = await errorOf(`cplx"1+2i" ${w}`);
      expect(r.error.code, w).toBe("E_RANGE");
      expect((r.error.detail as { reason: string }).reason, w).toBe("no exact result");
      expect(r.error.message).toContain("math:>num");
    }
  });

  test("the trivially exact cases, in exact mode", async () => {
    const exact: Array<[string, string]> = [
      ['cplx"0" exp', "int:1"],
      ['cplx"0" sin', "int:0"],
      ['cplx"0" cos', "int:1"],
      ['cplx"0" tan', "int:0"],
      ['cplx"0" asin', "int:0"],
      ['cplx"0" atan', "int:0"],
      ['cplx"0" sinh', "int:0"],
      ['cplx"0" cosh', "int:1"],
      ['cplx"0" tanh', "int:0"],
      ['cplx"1" ln', "int:0"],
      ['cplx"1" log2', "int:0"],
      ['cplx"1" log10', "int:0"],
      ['cplx"1" acos', "int:0"],
    ];
    for (const [src, want] of exact) expect(await stackOf(src), src).toBe(want);
  });

  test("poles: ln of 0 and atan of +-i are E_RANGE in both modes", async () => {
    for (const o of [{}, APPROX]) {
      expect((await errorOf('cplx"0" ln', o)).error.code).toBe("E_RANGE");
      expect((await errorOf('cplx"0" log2', o)).error.code).toBe("E_RANGE");
      expect((await errorOf('cplx"0.0+0.0i" log10', o)).error.code).toBe("E_RANGE");
      expect((await errorOf('cplx"i" atan', o)).error.code).toBe("E_RANGE");
      expect((await errorOf('cplx"-i" atan', o)).error.code).toBe("E_RANGE");
    }
  });

  test("a num operand never needs the mode: it is always approximate", async () => {
    for (const w of words) {
      const r = await rt.run(`cplx"0.5+0.25i" ${w}`);
      expect(r.ok, w).toBe(true);
      if (r.ok) expect(r.stack[0]?.tag, w).toBe("ext");
    }
  });

  test("approx values: exp(i pi) = -1, exp(1+i), and ln, sin, cos against the formulas", async () => {
    close(
      partsOf(await valueOf(`cplx"0.0+${Math.PI}i" exp`)),
      { re: -1, im: Math.sin(Math.PI) },
      1e-15,
      "exp(i pi)",
    );
    close(
      partsOf(await valueOf('cplx"1+i" exp', APPROX)),
      { re: Math.E * Math.cos(1), im: Math.E * Math.sin(1) },
      1e-15,
      "exp(1+i)",
    );
    close(
      partsOf(await valueOf('cplx"3+4i" ln', APPROX)),
      { re: Math.log(5), im: Math.atan2(4, 3) },
      1e-15,
      "ln(3+4i)",
    );
    close(
      partsOf(await valueOf('cplx"1+2i" sin', APPROX)),
      { re: Math.sin(1) * Math.cosh(2), im: Math.cos(1) * Math.sinh(2) },
      1e-15,
      "sin(1+2i)",
    );
    close(
      partsOf(await valueOf('cplx"1+2i" cos', APPROX)),
      { re: Math.cos(1) * Math.cosh(2), im: -Math.sin(1) * Math.sinh(2) },
      1e-15,
      "cos(1+2i)",
    );
    close(
      partsOf(await valueOf('cplx"1+i" log2', APPROX)),
      { re: 0.5, im: Math.PI / 4 / Math.LN2 },
      1e-15,
      "log2(1+i)",
    );
    close(
      partsOf(await valueOf('cplx"10+10i" log10', APPROX)),
      { re: Math.log10(Math.hypot(10, 10)), im: Math.PI / 4 / Math.LN10 },
      1e-15,
      "log10(10+10i)",
    );
  });

  test("an exact value is converted with correct rounding: the same number as the num literal gives", async () => {
    const exact = partsOf(await valueOf('cplx"1/3+1/7i" exp', APPROX));
    const viaNum = partsOf(await valueOf(`cplx"${1 / 3}+${1 / 7}i" exp`));
    expect(exact).toEqual(viaNum);
  });

  test("math.angle does not touch a complex argument: sin of a cplx is in radians", async () => {
    const deg = { options: { "math.mode": "approx", "math.angle": "deg" } } as const;
    expect(await stackOf('cplx"1+2i" sin', deg)).toBe(await stackOf('cplx"1+2i" sin', APPROX));
  });

  test("identities on seeded exact points, through the kind: exp(ln z) = z, sqrt(z)^2 = z, sin^2+cos^2 = 1, sin(asin z) = z", async () => {
    const rng = createRng(34);
    const mulv = async (a: Value, b: Value): Promise<Value> =>
      valueOf("*", { stack: [a, b], ...APPROX });
    const run = async (w: string, v: Value): Promise<Value> =>
      valueOf(w, { stack: [v], ...APPROX });
    for (let i = 0; i < 120; i++) {
      const z = keep(
        cplxPayload(num(rng.int(-300, 300) / 64), num(rng.int(-300, 300) / 64 + 0.015625)),
      );
      const want = partsOf(z);
      close(partsOf(await run("exp", await run("ln", z))), want, 1e-12, "exp(ln z)");
      const r = await run("sqrt", z);
      close(partsOf(await mulv(r, r)), want, 1e-12, "sqrt(z)^2");
      const s = await run("sin", z);
      const c = await run("cos", z);
      const sum = partsOf(
        await valueOf("+", { stack: [await mulv(s, s), await mulv(c, c)], ...APPROX }),
      );
      close(sum, { re: 1, im: 0 }, 1e-9, "sin^2 + cos^2");
      close(partsOf(await run("sin", await run("asin", z))), want, 1e-11, "sin(asin z)");
      close(partsOf(await run("cos", await run("acos", z))), want, 1e-11, "cos(acos z)");
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The branch cuts through the kind
// ---------------------------------------------------------------------------------------------

describe("branch cuts through the kind: the exact literal takes the +0 side, a num part its own sign", () => {
  const WORD: Record<string, string> = {
    sqrt: "sqrt",
    ln: "ln",
    log2: "log2",
    log10: "log10",
    asin: "asin",
    acos: "acos",
    atan: "atan",
  };
  const wordOf = (cut: Cut): string =>
    cut.name.startsWith("pow") ? "fpow" : (WORD[cut.name] as string);
  const exponentOf = (cut: Cut): string => (cut.name === "pow w=1/3" ? `${1 / 3}` : "0.5");
  const num = (x: number): string => (Number.isInteger(x) ? `${x}.0` : String(x));

  /** The literal of the point on the cut: `zero` is "+0" or "-0" (a num part), or "exact" for the exact 0. */
  function literal(cut: Cut, zero: "+0" | "-0" | "exact"): string {
    const z = zero === "exact" ? "0" : zero === "+0" ? "0.0" : "-0.0";
    const sign = (s: string): string => (s.startsWith("-") ? s : `+${s}`);
    if (cut.axis === "horizontal") {
      const x = zero === "exact" ? exactText(cut.at) : num(cut.at);
      return `cplx"${x}${sign(z)}i"`;
    }
    const y = zero === "exact" ? exactText(cut.at) : num(cut.at);
    return `cplx"${z}${sign(y)}i"`;
  }
  /** An exact literal part for an integer or a simple fraction; the others have no exact literal. */
  function exactText(x: number): string {
    if (Number.isInteger(x)) return String(x);
    if (x === -0.25) return "-1/4";
    if (x === -0.5) return "-1/2";
    return "";
  }

  for (const cut of CUTS) {
    const label = `${cut.name} at ${cut.axis === "horizontal" ? cut.at : `${cut.at}i`}`;
    const prog = (zero: "+0" | "-0" | "exact"): string => {
      const w = wordOf(cut);
      return w === "fpow"
        ? `${literal(cut, zero)} ${exponentOf(cut)} fpow`
        : `${literal(cut, zero)} ${w}`;
    };

    test(`${label}: the +0 num side, the -0 num side`, async () => {
      close(partsOf(await valueOf(prog("+0"))), cut.plus, 1e-14, `${label} +0`);
      close(partsOf(await valueOf(prog("-0"))), cut.minus, 1e-14, `${label} -0`);
    });

    test(`${label}: an exact operand is the +0 side (continuity from above or from the right), in approx mode`, async () => {
      if (exactText(cut.at) === "") return; // no exact literal for this point
      close(partsOf(await valueOf(prog("exact"), APPROX)), cut.plus, 1e-14, `${label} exact`);
    });
  }

  test("exact roots on the cut: the exact operand -4 gives +2i, and the exact reflection is still exact in exact mode", async () => {
    expect(await stackOf('cplx"-4+0i" sqrt')).toBe("cplx:2i");
    expect(await stackOf('cplx"-4-0.0i" sqrt')).toBe("cplx:-2.0i");
    expect(await stackOf('cplx"-4+0.0i" sqrt')).toBe("cplx:2.0i");
  });

  test("the boundary: asin and acos of +-1 are real with a signed zero imaginary part; branch points sqrt 0", async () => {
    expect(await stackOf('cplx"1+0.0i" asin')).toBe(`num:${Math.PI / 2}`);
    expect(await stackOf('cplx"1-0.0i" asin')).toBe(`cplx:${Math.PI / 2}-0.0i`);
    expect(await stackOf('cplx"-1+0.0i" acos')).toBe(`cplx:${Math.PI}-0.0i`);
    expect(await stackOf('cplx"1+0.0i" acos')).toBe("cplx:-0.0i");
    expect(await stackOf('cplx"0.0+0.0i" sqrt')).toBe("num:0");
    expect(await stackOf('cplx"0.0-0.0i" sqrt')).toBe("cplx:-0.0i");
  });
});

// ---------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------

describe("the words cplx:make, cplx:polar and cplx:norm", () => {
  test("cplx:make builds from two real parts and demotes", async () => {
    expect(await stackOf("3 4 cplx:make")).toBe("cplx:3+4i");
    expect(await stackOf("3 0 cplx:make")).toBe("int:3");
    expect(await stackOf("0 0 cplx:make")).toBe("int:0");
    expect(await stackOf("0 2 cplx:make")).toBe("cplx:2i");
    expect(await stackOf('rat"1/2" -3 cplx:make')).toBe("cplx:1/2-3i");
    expect(await stackOf('1 rat"3/4" cplx:make')).toBe("cplx:1+3/4i");
    expect(await stackOf('rat"4/2" rat"6/2" cplx:make')).toBe("cplx:2+3i");
    expect(await stackOf("1.5 2 cplx:make")).toBe("cplx:1.5+2.0i");
    expect(await stackOf("1.5 0.0 cplx:make")).toBe("num:1.5");
    expect(await stackOf("1.5 -0.0 cplx:make")).toBe("cplx:1.5-0.0i");
    expect(await stackOf('rat"1/3" 0.5 cplx:make')).toBe(`cplx:${1 / 3}+0.5i`);
  });

  test("cplx:make refuses a complex part and a non-number with E_TYPE", async () => {
    for (const src of [
      'cplx"1+i" 2 cplx:make',
      '1 cplx"1+i" cplx:make',
      '"a" 2 cplx:make',
      "1 true cplx:make",
      "1 { 2 } cplx:make",
    ]) {
      expect((await errorOf(src)).error.code, src).toBe("E_TYPE");
    }
  });

  test("cplx:polar: the exact cases are exact, the others per the mode and math.angle", async () => {
    expect(await stackOf("2 0 cplx:polar")).toBe("int:2");
    expect(await stackOf('rat"1/2" 0 cplx:polar')).toBe("rat:1/2");
    const deg = { options: { "math.angle": "deg" } } as const;
    expect(await stackOf("3 90 cplx:polar", deg)).toBe("cplx:3i");
    expect(await stackOf("3 180 cplx:polar", deg)).toBe("int:-3");
    expect(await stackOf("3 270 cplx:polar", deg)).toBe("cplx:-3i");
    expect(await stackOf("3 -90 cplx:polar", deg)).toBe("cplx:-3i");
    expect(await stackOf("3 360 cplx:polar", deg)).toBe("int:3");
    expect(await stackOf('rat"1/2" 450 cplx:polar', deg)).toBe("cplx:1/2i");
    expect(await stackOf("3 90 cplx:polar")).toBe("error E_RANGE"); // 90 radians
    expect(await stackOf("2 1 cplx:polar")).toBe("error E_RANGE");
    const polar = partsOf(await valueOf("2 1 cplx:polar", APPROX));
    close(polar, { re: 2 * Math.cos(1), im: 2 * Math.sin(1) }, 1e-15, "2 at 1 rad");
    close(
      partsOf(
        await valueOf("2 30 cplx:polar", {
          options: { "math.mode": "approx", "math.angle": "deg" },
        }),
      ),
      { re: Math.sqrt(3), im: 1 },
      1e-15,
      "2 at 30 deg",
    );
    // A num operand needs no mode; a plain real result when the argument is 0.0.
    close(
      partsOf(await valueOf("2.0 0.5 cplx:polar")),
      { re: 2 * Math.cos(0.5), im: 2 * Math.sin(0.5) },
      1e-15,
      "num polar",
    );
    expect(await stackOf("-2.0 0.0 cplx:polar")).toBe("num:-2");
  });

  test("cplx:polar and abs/arg are inverse: the modulus and argument of the result", async () => {
    const rng = createRng(35);
    for (let i = 0; i < 60; i++) {
      const r = rng.int(1, 40) / 4;
      const t = (rng.int(-300, 300) / 100) * 1.0;
      const v = await valueOf(`${r.toFixed(2)} ${t.toFixed(2)} cplx:polar`);
      const p = partsOf(v);
      expect(Math.abs(Math.hypot(p.re, p.im) - r)).toBeLessThan(1e-13);
      expect(Math.abs(Math.atan2(p.im, p.re) - t)).toBeLessThan(1e-13);
    }
  });

  test("cplx:polar refuses a complex operand and a non-number", async () => {
    for (const src of ['cplx"1+i" 1 cplx:polar', '1 cplx"1+i" cplx:polar', '"a" 1 cplx:polar']) {
      expect((await errorOf(src)).error.code, src).toBe("E_TYPE");
    }
  });

  test("cplx:norm demotes a literal; anything else is returned as it is", async () => {
    expect(await stackOf('cplx"3+0i" cplx:norm')).toBe("int:3");
    expect(await stackOf('cplx"1.5+0.0i" cplx:norm')).toBe("num:1.5");
    expect(await stackOf('cplx"1.5-0.0i" cplx:norm')).toBe("cplx:1.5-0.0i");
    expect(await stackOf('cplx"1+i" cplx:norm')).toBe("cplx:1+i");
    expect(await stackOf("5 cplx:norm")).toBe("int:5");
    expect(await stackOf('"s" cplx:norm')).toBe("str:s");
  });
});

// ---------------------------------------------------------------------------------------------
// Options, plain numbers, charge and limits
// ---------------------------------------------------------------------------------------------

describe("options never change what a core word does on plain numbers", () => {
  test("a battery of plain-number programs gives the same stack under every option set", async () => {
    const programs = [
      "2 sqrt",
      "-4 sqrt",
      "-0.5 ln",
      "0.5 sin",
      "90 sin",
      "0 cos",
      "2 asin",
      "1 3 /",
      "2.5 round",
      "2 0.5 fpow",
      "-8 0.5 fpow",
      "1 1 atan2",
      "3 2 pow",
      "0.1 0.2 +",
      "1 2 <",
      "7 2 min",
    ];
    const sets: RunOpts[] = [
      {},
      { options: { "math.complex": false } },
      { options: { "math.complex": true } },
      { options: { "math.mode": "approx" } },
      { options: { "math.angle": "deg" } },
      { options: { "math.mode": "approx", "math.angle": "deg", "math.complex": false } },
    ];
    for (const src of programs) {
      const base = await stackOf(src);
      for (const o of sets)
        expect(await stackOf(src, o), `${src} under ${JSON.stringify(o.options)}`).toBe(base);
    }
  });

  test("math.complex does not change a cplx operand's result", async () => {
    for (const o of [
      { options: { "math.complex": false } },
      { options: { "math.complex": true } },
    ]) {
      expect(await stackOf('cplx"-4+0i" sqrt', o)).toBe("cplx:2i");
      expect(await stackOf('cplx"-1.0+0.0i" ln', o)).toBe(`cplx:${Math.PI}i`);
    }
  });
});

describe("charge and limits as the VM sees them", () => {
  test("steps are deterministic, and grow with the size of exact parts", async () => {
    const big = `${"9".repeat(3000)}`;
    const small = await rt.run('cplx"3+4i" cplx"1+2i" *');
    const again = await rt.run('cplx"3+4i" cplx"1+2i" *');
    const large = await rt.run(`cplx"${big}+${big}i" cplx"${big}+${big}i" *`);
    expect(small.ok && again.ok && large.ok).toBe(true);
    expect(again.steps).toBe(small.steps);
    expect(large.steps).toBeGreaterThan(small.steps + 100);
    const fn1 = await rt.run('cplx"1.5+2i" sin');
    const fn2 = await rt.run('cplx"1.5+2i" sin');
    expect(fn2.steps).toBe(fn1.steps);
    expect(fn1.steps).toBeGreaterThan(16);
  });

  test("a hot loop of complex multiplication stops at maxSteps with E_LIMIT_STEPS", async () => {
    const r = await errorOf('cplx"3/5+4/5i" 1000000 [ cplx"3/5+4/5i" * ] times', {
      limits: { maxSteps: 2000 },
    });
    expect(r.error.code).toBe("E_LIMIT_STEPS");
  });

  test("a part past maxIntBits is E_LIMIT_VALUE", async () => {
    const r = await errorOf('cplx"3+4i" 41 pow', { limits: { maxIntBits: 64 } });
    expect(r.error.code).toBe("E_LIMIT_VALUE");
    expect(await stackOf('cplx"3+4i" 20 pow', { limits: { maxIntBits: 64 } })).toMatch(/^cplx:/);
  });

  test("the pack's payloads are immutable and the stack values round trip through their text", async () => {
    const v = await valueOf('cplx"1/2-3/4i" cplx"2+i" *');
    const p = (v as { v: CplxPayload }).v;
    expect(Object.isFrozen(p)).toBe(true);
    expect(cplxKind.equals(p, parseCplx(extText("cplx", p)))).toBe(true);
  });
});

// A seeded smoke over every word and kind pair, so that a decline never becomes a crash.
describe("no combination crashes", () => {
  test("every unary word on seeded cplx, rat and int operands gives a value or a ForgeError", async () => {
    const words = [
      "neg",
      "abs",
      "sqrt",
      "exp",
      "ln",
      "log2",
      "log10",
      "sin",
      "cos",
      "tan",
      "asin",
      "acos",
      "atan",
      "sinh",
      "cosh",
      "tanh",
    ];
    const rng = createRng(36);
    for (let i = 0; i < 40; i++) {
      const o = genExact(rng);
      for (const w of words) {
        for (const opts of [{}, APPROX]) {
          const r = await rt.run(w, { stack: [o.value], ...opts });
          if (!r.ok)
            expect(
              ["E_RANGE", "E_TYPE", "E_DIV_ZERO"],
              `${w} ${o.label}: ${r.error.code}`,
            ).toContain(r.error.code);
        }
      }
    }
  });
});

describe("atan near its poles", () => {
  test.each([
    ['cplx"0.0-1.0000001i"', 1.5707963267948966, -8.405621440467199],
    ['cplx"1.0e-300+1.0i"', 0.7853981633974483, 345.73433753938684],
    ['cplx"1.0e-18-1.0i"', 0.7853981633974483, -21.069839427226384],
    ['cplx"0.0-1.0000000000000002i"', 1.5707963267948966, -18.36840028483855],
  ])("%s atan is finite and accurate", async (z, re, im) => {
    const got = partsOf(await valueOf(`${z} atan`));
    expect(Math.abs(got.re / re - 1)).toBeLessThan(1e-15);
    expect(Math.abs(got.im / im - 1)).toBeLessThan(1e-15);
  });
});

describe("fpow that underflows", () => {
  test('cplx"-1.0e+300-0.0i" -3.0 fpow is a signed zero', async () => {
    expect(await stackOf('cplx"-1.0e+300-0.0i" -3.0 fpow')).toBe("cplx:-0.0-0.0i");
    expect(await stackOf('cplx"-1.0e+103+0.0i" -3.0 fpow math:re')).toBe("num:-1e-309");
  });
});
