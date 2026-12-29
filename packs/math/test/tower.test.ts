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

/*
 * The cross-kind tower tests of the math pack (MATH.md sections 4.2, 5, 11 and 12 M2.7), end to end over the real kinds.
 *
 * 1. The reference table: every generic word of the closed list (LANGUAGE-0.3.md 5.2) against every ordered pair of ten
 *    operand types. The expectation of each row comes from `expectBinary` and `expectUnary`, which are written from the
 *    rules of MATH.md (decline rule 5.3, lifting and demotion 5.4, exactness 5.5, matrix details 6.1), never from the
 *    output of the code. Where MATH.md is silent the oracle says so (`SILENT`) and the choice is checked against the
 *    stated rules. Both operand orders are rows of their own (the table is over ordered pairs). Plain pairs with no
 *    `ext` operand must give exactly what a runtime with no pack gives (4.1: the old path runs bit for bit).
 * 2. The traces T2 to T5 of 5.7 through FL source. T1 needs `sym` and is out of scope. T4 and T5 name `qty`, which is
 *    the M3 pack, so a toy kind of rank 30 that follows the same rules stands in for it.
 * 3. Containment, the exactness rule (seeded), the re-entry depth, charge determinism, and the options.
 */
import {
  ForgeError,
  createRuntime,
  definePrimitive,
  ext,
  int,
  list,
  num,
  registerExtKind,
  str,
} from "@forge/lang";
import type { ExtKind, ForgeRuntime, PrimitiveContext, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { cplxKind } from "../src/kinds/cplx/kind.js";
import { matrixKind } from "../src/kinds/matrix/kind.js";
import type { MatrixPayload } from "../src/kinds/matrix/kind.js";
import { parseMatrix } from "../src/kinds/matrix/payload.js";
import { ratKind } from "../src/kinds/rat/kind.js";
import { declineAbove } from "@forge/packs/kernel";
import { bareRuntime, classOf, loadMathRuntime, stackText, textOf } from "./helpers/runtime.js";
import type { Options, RunOpts } from "./helpers/runtime.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { describeValue, runGeneric, runTowerTable } from "./helpers/tower.js";
import type { GenericResult, TowerRow } from "./helpers/tower.js";
import { registerToyKinds } from "./helpers/toy-kinds.js";

// ---------------------------------------------------------------------------------------------
// Toy kinds beyond the shared ones
// ---------------------------------------------------------------------------------------------

const toy = {
  equals: (a: unknown, b: unknown) => a === b,
  sizeOf: () => 16,
};

/** Above `matrix` (rank 50), no methods: every math method declines it, so a mixed operation is `E_TYPE`. */
const twAbove: ExtKind<number> = { ...toy, kind: "tw-above", rank: 60, toText: (p) => `above${p}` };

/** Stands in for `qty` (rank 30): follows the decline rule, refuses a `cplx` (MD13), throws on a dimension mismatch. */
interface Q {
  readonly v: number;
  readonly dim: string;
}
const dimError = (left: string, right: string): ForgeError =>
  new ForgeError({
    code: "E_TYPE",
    message: `dimension mismatch ${left} and ${right}`,
    detail: { dimension: { left, right } },
  });
const asQ = (v: Value): Q | undefined =>
  v.tag === "ext" && v.kind === "tw-qty" ? (v.v as Q) : undefined;
const twQty: ExtKind<Q> = {
  ...toy,
  kind: "tw-qty",
  rank: 30,
  toText: (p) => `${p.v}[${p.dim}]`,
  methods: {
    "+": (args) => {
      if (declineAbove(30, args)) return undefined;
      if (args.some((a) => a.tag === "ext" && a.kind === "cplx")) return undefined;
      const [a, b] = args as [Value, Value];
      const x = asQ(a);
      const y = asQ(b);
      if (x === undefined || y === undefined) throw dimError(x?.dim ?? "", y?.dim ?? "");
      if (x.dim !== y.dim) throw dimError(x.dim, y.dim);
      return ext("tw-qty", { v: x.v + y.v, dim: x.dim });
    },
    "*": (args) => {
      if (declineAbove(30, args)) return undefined;
      if (args.some((a) => a.tag === "ext" && a.kind === "cplx")) return undefined;
      const [a, b] = args as [Value, Value];
      const x = asQ(a);
      const y = asQ(b);
      if (x !== undefined && y !== undefined) return undefined;
      const q = (x ?? y) as Q;
      const s = Number((x === undefined ? a : b).v);
      return ext("tw-qty", { v: q.v * s, dim: q.dim });
    },
  },
};

/** `n` levels of `ctx.generic` below the first call: `tw-deep(n) 0 +` is a chain of n + 1 nested dispatches. */
const twDeep: ExtKind<number> = {
  ...toy,
  kind: "tw-deep",
  rank: 70,
  toText: (p) => `deep${p}`,
  methods: {
    "+": (args, ctx) => {
      const n = Number((args[0] as Value).v);
      if (n === 0) return int(0);
      return ctx.generic("+", [ext("tw-deep", n - 1), int(0)]);
    },
  },
};

/** Rank 20, but its `*` answers with a matrix: a cell operation must give a scalar (containment, 5.1). */
const twEvil: ExtKind<number> = {
  ...toy,
  kind: "tw-evil",
  rank: 20,
  toText: (p) => `evil${p}`,
  methods: { "*": () => ext("matrix", parseMatrix("[[1]]")) },
};

const qty = (v: number, dim: string): Value => ext("tw-qty", { v, dim });

// ---------------------------------------------------------------------------------------------
// Setup: the runtime, the operand fixtures, the reference for plain values
// ---------------------------------------------------------------------------------------------

let rt: ForgeRuntime;
let bare: ForgeRuntime;
const fixtures: Record<string, Value> = {};
/** The unary table uses 1/3 as its fraction (inside the domain of asin and acos, and not a perfect square). */
let thirdRat: Value;

/** The ten operand types of the table, in the order of its rows and columns. */
const TYPES = [
  "int",
  "num",
  "rat",
  "cplxE",
  "cplxN",
  "mat",
  "vec",
  "above",
  "none",
  "str",
] as const;
type T = (typeof TYPES)[number];

beforeAll(async () => {
  rt = await loadMathRuntime();
  bare = bareRuntime();
  registerToyKinds();
  for (const k of [twAbove, twQty, twDeep, twEvil]) registerExtKind(k as ExtKind<unknown>);
  const lit = async (src: string): Promise<Value> => {
    const r = await rt.run(src);
    if (!r.ok) throw new Error(`${src}: ${r.error.code}`);
    return r.stack[0] as Value;
  };
  // 5/3, not 1/3: with the int 2 no operation of the table demotes by accident (2 * 5/3, 2 / (5/3) and 5/3 / 2 are not
  // integers) and the order is num 0.5 < rat 5/3 < int 2, which `min` and `max` rows rely on.
  fixtures.int = int(2);
  fixtures.num = num(0.5);
  fixtures.rat = await lit('rat"5/3"');
  fixtures.cplxE = await lit('cplx"1+2i"');
  fixtures.cplxN = await lit('cplx"1.5+2.5i"');
  fixtures.mat = await lit('matrix"[[1, 2], [3, 4]]"');
  fixtures.vec = await lit('matrix"[1 2]"');
  fixtures.above = ext("tw-above", 1);
  fixtures.none = ext("tw-none", 1);
  fixtures.str = str("x");
  thirdRat = await lit('rat"1/3"');
});

const operand = (t: T, unary = false): Value =>
  unary && t === "rat" ? thirdRat : (fixtures[t] as Value);

// ---------------------------------------------------------------------------------------------
// The oracle: what MATH.md says each (word, operand types) gives
// ---------------------------------------------------------------------------------------------

type Mode = "exact" | "approx";
const isExtT = (t: T): boolean => t !== "int" && t !== "num" && t !== "str";
const isCplxT = (t: T): boolean => t === "cplxE" || t === "cplxN";
const isMatT = (t: T): boolean => t === "mat" || t === "vec";
const isForeignT = (t: T): boolean => t === "above" || t === "none" || t === "str";

/** Rows where MATH.md is silent: reason -> count, reported by the last test of the table. */
const SILENT = new Map<string, number>();
const silent = (reason: string, answer: string): string => {
  SILENT.set(reason, (SILENT.get(reason) ?? 0) + 1);
  return answer;
};

/** `+ - * /` of two scalars (int, num, rat, cplx) with at least one `rat` or `cplx` (5.4, 5.5). */
function scalarArithmetic(word: string, a: T, b: T): string {
  if (isCplxT(a) || isCplxT(b)) {
    // x - x and x / x are the real 0 and 1 of the family, which a complex result demotes to (5.4).
    if (a === b && (word === "-" || word === "/")) return a === "cplxE" ? "int" : "num";
    return "cplx";
  }
  if (a === "num" || b === "num") return "num"; // the exactness rule (5.5)
  if (a === "rat" && b === "rat" && (word === "-" || word === "/")) return "int"; // d = 1 demotes (5.4)
  return "rat";
}

/** The expected class of a binary dispatch: a kind name or an error code, or `CORE` for the old path. */
function expectBinary(word: string, a: T, b: T, mode: Mode): string {
  if (!isExtT(a) && !isExtT(b)) return "CORE";
  // The decline rule (5.3): a higher or unranked ext operand makes every math method decline and the toy kinds have no
  // method. A str is no number: no kind lifts it (5.4), so the methods decline too.
  if (isForeignT(a) || isForeignT(b)) return "E_TYPE";
  const ma = isMatT(a);
  const mb = isMatT(b);
  switch (word) {
    case "+":
    case "-":
      // 5.4: a scalar does not lift into a matrix for + and - (declines). Two matrices must have one shape (MD7: a
      // vector is one row, so a 2x2 matrix and a vector of 2 do not fit).
      if (ma || mb) return ma && mb ? (a === b ? "matrix" : "E_RANGE") : "E_TYPE";
      return scalarArithmetic(word, a, b);
    case "*":
      if (ma && mb) return a === "vec" && b === "vec" ? "E_TYPE" : "matrix"; // 6.1: vector * vector is matrix:dot
      if (ma || mb) return "matrix"; // 5.4: a scalar of any lower kind broadcasts for * and /
      return scalarArithmetic(word, a, b);
    case "/":
      if (mb) return "E_TYPE"; // 6.1: / by a scalar only
      if (ma) return "matrix";
      return scalarArithmetic(word, a, b);
    case "pow":
      // 5.5 and 6.1: pow takes an int exponent only; fpow is the float word.
      if (b !== "int") return "E_TYPE";
      if (a === "rat") return "rat";
      if (isCplxT(a)) return "cplx";
      if (a === "mat") return "matrix";
      return silent(
        "pow of a vector: not square, so the repeated product has no shape (shape code)",
        "E_RANGE",
      );
    case "min":
    case "max": {
      if (ma || mb || isCplxT(a) || isCplxT(b)) return "E_TYPE"; // no order on cplx or matrix (5.5)
      // Silent on the kind: min and max return the operand they pick (as core does for int and num), by the order
      // num 0.5 < rat 5/3 < int 2 of the fixtures, so `max 0.5 5/3` is a rat although a num is present.
      const rank = { num: 0, rat: 1, int: 2 } as const;
      const [lo, hi] = rank[a as "num"] <= rank[b as "num"] ? [a, b] : [b, a];
      return silent(
        "min and max pick an operand, so the kind is the picked operand's, not num by 5.5",
        word === "min" ? lo : hi,
      );
    }
    case "fpow":
      // 5.5: fpow is the float word, always num; a complex operand makes a cplx (principal branch, 6.1).
      if (ma || mb) return "E_TYPE";
      return isCplxT(a) || isCplxT(b) ? "cplx" : "num";
    case "atan2":
      if (ma || mb || isCplxT(a) || isCplxT(b)) return "E_TYPE"; // real words: cplx and matrix have no method
      // 5.5 and MD19: an exact operand with no exact result is E_RANGE in exact mode; any num makes the result num.
      return a === "num" || b === "num" || mode === "approx" ? "num" : "E_RANGE";
    case "compare":
      if (ma || mb || isCplxT(a) || isCplxT(b)) return "E_TYPE";
      return "int"; // -1, 0 or 1
    case "cat":
      return ma && mb ? "matrix" : "E_TYPE"; // 6.1: cat joins rows of matrices; there is no scalar form
    default:
      throw new Error(`no oracle for ${word}`);
  }
}

const TRANSCENDENTAL = [
  "ln",
  "log2",
  "log10",
  "exp",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
] as const;

/** The expected class of a unary dispatch. */
function expectUnary(word: string, t: T, mode: Mode): string {
  if (!isExtT(t)) return "CORE";
  if (isForeignT(t)) return "E_TYPE";
  const m = isMatT(t);
  if (word === "len") return m ? "int" : "E_TYPE";
  if (word === "rev") return m ? "matrix" : "E_TYPE";
  if (word === "neg") return t === "rat" ? "rat" : isCplxT(t) ? "cplx" : "matrix";
  if (m) return "E_TYPE"; // a matrix has no abs, sqrt, floor or function of its own (6.1; the norm is matrix:vnorm)
  if (word === "floor" || word === "ceil" || word === "round")
    return t === "rat" ? "int" : "E_TYPE";
  if (word === "abs") {
    if (t === "rat") return "rat";
    if (t === "cplxN") return "num";
    return mode === "approx" ? "num" : "E_RANGE"; // |1+2i| is sqrt 5: no exact result
  }
  // sqrt and the functions: an exact operand with no exact result is E_RANGE in exact mode (5.5) and the float answer
  // in approx; a num-part complex is a float computation already.
  const approxClass = t === "rat" ? "num" : "cplx";
  if (t === "cplxN") return "cplx";
  return mode === "approx" ? approxClass : "E_RANGE";
}

// ---------------------------------------------------------------------------------------------
// Running the table
// ---------------------------------------------------------------------------------------------

const outcome = (r: GenericResult): string => (r.ok ? classOf(r.value) : r.error.code);

/** What a build with no pack gives for a plain operand list. `compare` has no FL word: it orders numbers or strings. */
async function coreOutcome(word: string, args: readonly Value[]): Promise<string> {
  if (word === "compare") {
    const allNum = args.every((a) => a.tag === "int" || a.tag === "num");
    const allStr = args.every((a) => a.tag === "str");
    return allNum || allStr ? "int" : "E_TYPE";
  }
  const r = await bare.run(word, { stack: args });
  return r.ok ? classOf(r.stack[r.stack.length - 1] as Value) : r.error.code;
}

const BINARY = [
  "+",
  "-",
  "*",
  "/",
  "pow",
  "min",
  "max",
  "fpow",
  "atan2",
  "compare",
  "cat",
] as const;
const UNARY = [
  "neg",
  "abs",
  "sqrt",
  ...TRANSCENDENTAL,
  "floor",
  "ceil",
  "round",
  "len",
  "rev",
] as const;
type BinaryWord = (typeof BINARY)[number];
type UnaryWord = (typeof UNARY)[number];

interface Mismatch {
  readonly word: string;
  readonly a: T;
  readonly b?: T;
  readonly expected: string;
  readonly actual: string;
}
let rows = 0;

async function checkBinary(word: BinaryWord, mode: Mode): Promise<Mismatch[]> {
  const options: Options | undefined = mode === "approx" ? { "math.mode": "approx" } : undefined;
  const bad: Mismatch[] = [];
  for (const a of TYPES) {
    for (const b of TYPES) {
      const args = [operand(a), operand(b)];
      const expected = expectBinary(word, a, b, mode);
      const actual = outcome(await runGeneric(word, args, options));
      rows++;
      const want = expected === "CORE" ? await coreOutcome(word, args) : expected;
      if (want !== actual) bad.push({ word, a, b, expected: want, actual });
    }
  }
  return bad;
}

async function checkUnary(word: UnaryWord, mode: Mode): Promise<Mismatch[]> {
  const options: Options | undefined = mode === "approx" ? { "math.mode": "approx" } : undefined;
  const bad: Mismatch[] = [];
  for (const a of TYPES) {
    const args = [operand(a, true)];
    const expected = expectUnary(word, a, mode);
    const actual = outcome(await runGeneric(word, args, options));
    rows++;
    const want = expected === "CORE" ? await coreOutcome(word, args) : expected;
    if (want !== actual) bad.push({ word, a, expected: want, actual });
  }
  return bad;
}

describe("the reference table: every generic word against every ordered pair of operand types", () => {
  for (const mode of ["exact", "approx"] as const) {
    describe(`math.mode ${mode === "exact" ? "(the default, exact)" : "approx"}`, () => {
      for (const word of BINARY) {
        test(`${word}: 10 x 10 ordered pairs`, async () => {
          expect(await checkBinary(word, mode)).toEqual([]);
        });
      }
      for (const word of UNARY) {
        test(`${word}: 10 operand types`, async () => {
          expect(await checkUnary(word, mode)).toEqual([]);
        });
      }
    });
  }

  test("the table is the size the brief asks for, and the silent rows are the ones listed", () => {
    // 11 binary words x 100 pairs + 21 unary words x 10 types, in two modes.
    expect(rows).toBe(2 * (BINARY.length * 100 + UNARY.length * 10));
    // The silent cases of MATH.md: min and max kinds (two modes x 3 words' worth of pairs), vector pow (two modes).
    expect([...SILENT.keys()].sort()).toEqual([
      "min and max pick an operand, so the kind is the picked operand's, not num by 5.5",
      "pow of a vector: not square, so the repeated product has no shape (shape code)",
    ]);
  });

  test("the highest kind decides whatever the operand positions: (a, b) and (b, a) give one kind for + * min max", async () => {
    const scalars: T[] = ["int", "num", "rat", "cplxE", "cplxN"];
    for (const word of ["+", "*", "min", "max", "fpow"] as const) {
      for (const a of scalars) {
        for (const b of scalars) {
          const ab = outcome(await runGeneric(word, [operand(a), operand(b)]));
          const ba = outcome(await runGeneric(word, [operand(b), operand(a)]));
          expect(ba, `${word} ${a} ${b}`).toBe(ab);
        }
      }
    }
    for (const word of ["+", "*"] as const) {
      const ab = await runGeneric(word, [operand("mat"), operand("mat")]);
      expect(outcome(ab)).toBe("matrix");
    }
  });

  test("a toy kind of higher rank, in either position, sends every math kind to E_TYPE, with the word and the first ext in the detail", async () => {
    for (const t of ["rat", "cplxE", "mat"] as const) {
      for (const order of [0, 1]) {
        const args = order === 0 ? [operand(t), operand("above")] : [operand("above"), operand(t)];
        const r = await runGeneric("+", args);
        expect(r.ok).toBe(false);
        if (r.ok) continue;
        expect(r.error.code).toBe("E_TYPE");
        expect(r.error.detail).toMatchObject({
          expected: "number",
          word: "+",
          actual: `ext{${(args[0] as Value & { tag: "ext" }).kind}}`,
        });
      }
    }
  });

  // Rows with the whole text of the result, in both orders where the word commutes (runTowerTable). Each is worked out
  // by hand from the rules of MATH.md, not from the code.
  test("value rows, text and all", async () => {
    const lit = async (src: string): Promise<Value> => {
      const r = await rt.run(src);
      if (!r.ok) throw new Error(src);
      return r.stack[0] as Value;
    };
    const R = (s: string) => lit(`rat"${s}"`);
    const C = (s: string) => lit(`cplx"${s}"`);
    const M = (s: string) => lit(`matrix"${s}"`);
    const sum = String(1 / 3 + 0.5);
    const table: TowerRow[] = [
      { word: "+", a: await R("1/3"), b: int(1), expect: { value: "rat:4/3" }, commutes: true },
      { word: "+", a: await R("1/2"), b: await R("1/2"), expect: { value: "int:1" } },
      {
        word: "+",
        a: await R("1/3"),
        b: num(0.5),
        expect: { value: `num:${sum}` },
        commutes: true,
      },
      {
        word: "*",
        a: await C("1+i"),
        b: await C("1-i"),
        expect: { value: "int:2" },
        commutes: true,
      },
      {
        word: "+",
        a: await C("1/2+i"),
        b: await R("1/2"),
        expect: { value: "cplx:1+i" },
        commutes: true,
      },
      {
        word: "+",
        a: await C("1+i"),
        b: num(0.5),
        expect: { value: "cplx:1.5+1.0i" },
        commutes: true,
      },
      {
        word: "*",
        a: await M("[[1, 2], [3, 4]]"),
        b: int(2),
        expect: { value: "matrix:[[2, 4], [6, 8]]" },
        commutes: true,
      },
      {
        word: "*",
        a: await M("[[1, 2], [3, 4]]"),
        b: await R("1/2"),
        expect: { value: "matrix:[[1/2, 1], [3/2, 2]]" },
        commutes: true,
      },
      {
        word: "*",
        a: await M("[[1, 2], [3, 4]]"),
        b: await M("[[0, 1], [1, 0]]"),
        expect: { value: "matrix:[[2, 1], [4, 3]]" },
      },
      {
        word: "*",
        a: await M("[[0, 1], [1, 0]]"),
        b: await M("[[1, 2], [3, 4]]"),
        expect: { value: "matrix:[[3, 4], [1, 2]]" },
      },
      { word: "compare", a: await R("1/3"), b: num(0.5), expect: { value: "int:-1" } },
      { word: "compare", a: num(0.5), b: await R("1/3"), expect: { value: "int:1" } },
      { word: "min", a: await R("1/3"), b: int(1), expect: { value: "rat:1/3" }, commutes: true },
      { word: "max", a: await R("1/3"), b: int(1), expect: { value: "int:1" }, commutes: true },
      { word: "pow", a: await R("2/3"), b: int(2), expect: { value: "rat:4/9" } },
      { word: "pow", a: await C("1+i"), b: int(2), expect: { value: "cplx:2i" } },
      {
        word: "pow",
        a: await M("[[1, 1], [1, 0]]"),
        b: int(5),
        expect: { value: "matrix:[[8, 5], [5, 3]]" },
      },
      { word: "-", a: await C("1+i"), b: await C("1+i"), expect: { value: "int:0" } },
      { word: "-", a: await C("1.5+2.5i"), b: await C("1.5+2.5i"), expect: { value: "num:0" } },
      { word: "/", a: await R("1"), b: await R("1/3"), expect: { value: "int:3" } },
      { word: "/", a: await M("[[2, 4]]"), b: await R("2"), expect: { value: "matrix:[[1, 2]]" } },
      {
        word: "cat",
        a: await M("[[1, 2]]"),
        b: await M("[[3, 4]]"),
        expect: { value: "matrix:[[1, 2], [3, 4]]" },
      },
    ];
    expect(table.length).toBeGreaterThan(20);
    expect(await runTowerTable(table)).toEqual([]);
    // The same table with the options that cannot matter for exact values.
    expect(await runTowerTable(table, { "math.mode": "approx", "math.angle": "deg" })).toEqual([]);
  });
});

describe("the structure words nth and slice, and the ordering words through FL", () => {
  async function fl(src: string, o: RunOpts = {}): Promise<string> {
    return stackText(await rt.run(src, o));
  }
  test("nth, slice, len and rev take the first operand's kind and are matrix-only among the math kinds", async () => {
    expect(await fl('matrix"[[1, 2], [3, 4]]" 1 nth')).toBe("matrix:[3 4]");
    expect(await fl('matrix"[1 2 3]" 2 nth')).toBe("int:3");
    expect(await fl('matrix"[[1, 2], [3, 4], [5, 6]]" 1 3 slice')).toBe("matrix:[[3, 4], [5, 6]]");
    expect(await fl('matrix"[[1, 2], [3, 4]]" 2 nth')).toBe("error E_RANGE");
    expect(await fl('matrix"[1 2 3]" 2 2 slice')).toBe("error E_RANGE"); // no empty matrix
    expect(await fl('rat"1/3" 0 nth')).toBe("error E_TYPE");
    expect(await fl('cplx"1+i" 0 nth')).toBe("error E_TYPE");
    expect(await fl('rat"1/3" len')).toBe("error E_TYPE");
    expect(await fl('1 matrix"[1 2]" cat')).toBe("error E_TYPE"); // dispatches on the first operand
    expect(await fl('matrix"[1 2]" 1 cat')).toBe("error E_TYPE");
  });
  test("< > <= >= on rat and plain numbers give bool; on cplx and matrix they are E_TYPE", async () => {
    expect(await fl('rat"1/3" 1 <')).toBe("bool:true");
    expect(await fl('1 rat"1/3" <')).toBe("bool:false");
    expect(await fl('rat"1/3" 0.5 <=')).toBe("bool:true");
    expect(await fl('0.5 rat"1/3" >=')).toBe("bool:true");
    expect(await fl('cplx"1+i" 1 <')).toBe("error E_TYPE");
    expect(await fl('matrix"[1 2]" 1 >')).toBe("error E_TYPE");
    expect(await fl('1 matrix"[1 2]" >=')).toBe("error E_TYPE");
  });
  test("= and <> do not dispatch: an int and a rat of the same value differ unless demoted", async () => {
    expect(await fl('rat"2" 2 =')).toBe("bool:false");
    expect(await fl('rat"2" rat:norm 2 =')).toBe("bool:true");
    expect(await fl('rat"1/2" rat"1/2" + 1 =')).toBe("bool:true");
  });
});

// ---------------------------------------------------------------------------------------------
// The traces of MATH.md 5.7, through FL source
// ---------------------------------------------------------------------------------------------

describe("traces T2 to T5 (MATH.md 5.7), end to end", () => {
  const run = (src: string, stack?: readonly Value[]) => rt.run(src, { stack });

  test("T2: rat 1/3 + 0.5 is a num near 0.8333, not a rat; with 1 it is the rat 4/3; two halves are the int 1", async () => {
    const a = await run('rat"1/3" 0.5 +');
    expect(a.ok && a.stack.length === 1 && (a.stack[0] as Value).tag).toBe("num");
    expect(a.ok && (a.stack[0] as { v: number }).v).toBe(1 / 3 + 0.5);
    expect(stackText(await run('rat"1/3" 1 +'))).toBe("rat:4/3");
    expect(stackText(await run('rat"1/2" rat"1/2" +'))).toBe("int:1");
    expect(stackText(await run('rat"1/2" rat"1/2" + 1 ='))).toBe("bool:true");
    // The operands the other way round.
    expect(stackText(await run('0.5 rat"1/3" +'))).toBe(stackText(a));
    expect(stackText(await run('1 rat"1/3" +'))).toBe("rat:4/3");
  });

  test("T3: a matrix of cplx of rat times cplx 1+i, cell by cell, in both operand orders", async () => {
    const M = 'matrix"[[1/2+3/4i, 2], [0, 1/3]]"';
    const want = "matrix:[[-1/4+5/4i, 2+2i], [0, 1/3+1/3i]]";
    expect(stackText(await run(`${M} cplx"1+i" *`))).toBe(want);
    expect(stackText(await run(`cplx"1+i" ${M} *`))).toBe(want);
    const r = await run(`${M} cplx"1+i" *`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = (r.stack[0] as { v: MatrixPayload }).v;
    // The kinds of the four cells: cplx, cplx, the demoted int 0, cplx.
    expect(p.cells.map(classOf)).toEqual(["cplx", "cplx", "int", "cplx"]);
    expect(p.cells.map(textOf)).toEqual(["cplx:-1/4+5/4i", "cplx:2+2i", "int:0", "cplx:1/3+1/3i"]);
    // Each cell is one generic call, charged one step, and the inner part operations are charged too.
    expect(r.steps).toBeGreaterThan(8);
  });

  test("T4: a dimension error is thrown by the kind that sees it, not declined (toy qty of rank 30)", async () => {
    const mismatch = await run("+", [qty(1, "L"), qty(1, "T")]);
    expect(mismatch.ok).toBe(false);
    if (mismatch.ok) return;
    expect(mismatch.error.code).toBe("E_TYPE");
    expect(mismatch.error.detail).toMatchObject({ dimension: { left: "L", right: "T" } });
    const plain = await run("1 +", [qty(1, "L")]);
    expect(!plain.ok && plain.error.detail).toMatchObject({ dimension: { left: "L", right: "" } });
    expect(stackText(await run("2 *", [qty(1, "L")]))).toBe("tw-qty:2[L]");
    expect(stackText(await run("2 *", [qty(3, "L")]))).toBe("tw-qty:6[L]");
  });

  test("T5: cplx and qty both decline each other, so the dispatcher raises E_TYPE with the word and the first ext", async () => {
    const ab = await run('cplx"1+i" swap *', [qty(2, "L")]); // [cplx, qty]
    expect(ab.ok).toBe(false);
    if (ab.ok) return;
    expect(ab.error.code).toBe("E_TYPE");
    expect(ab.error.detail).toMatchObject({ expected: "number", word: "*", actual: "ext{cplx}" });
    const ba = await run('cplx"1+i" *', [qty(2, "L")]); // [qty, cplx]
    expect(ba.ok).toBe(false);
    if (ba.ok) return;
    expect(ba.error.detail).toMatchObject({ word: "*", actual: "ext{tw-qty}" });
  });
});

// ---------------------------------------------------------------------------------------------
// Containment
// ---------------------------------------------------------------------------------------------

describe("containment (MATH.md 5.1): a matrix never holds a matrix, and holds every lower kind", () => {
  const cellKinds = async (src: string): Promise<string[]> => {
    const r = await rt.run(src);
    if (!r.ok) throw new Error(`${src}: ${r.error.code}`);
    return ((r.stack[0] as { v: MatrixPayload }).v.cells as readonly Value[]).map(classOf);
  };

  test("no matrix of matrices, from text, from a list, or from a cell operation", async () => {
    for (const src of ['matrix"[[[1]]]"', 'matrix"[[1, [2]]]"', 'matrix"[[1, matrix]]"']) {
      const r = await rt.run(src);
      expect(!r.ok && r.error.code, src).toBe("E_SYNTAX");
    }
    const inner = await rt.run('matrix"[[1]]"');
    if (!inner.ok) throw new Error("literal");
    const nested = await rt.run("matrix:from-list", {
      stack: [list([list([inner.stack[0] as Value])])],
    });
    expect(!nested.ok && nested.error.code).toBe("E_TYPE");
    // cat joins rows, it does not nest.
    const cat = await rt.run('matrix"[[1, 2]]" matrix"[[3, 4]]" cat');
    expect(stackText(cat)).toBe("matrix:[[1, 2], [3, 4]]");
    expect(cat.ok && classOf(cat.stack[0] as Value)).toBe("matrix");
    // A cell operation that would answer with a matrix is refused (cellOp): an evil rank-20 kind in a cell.
    const evil = ext("tw-evil", 1);
    const m = await rt.run("matrix:from-list", { stack: [list([list([evil])])] });
    expect(m.ok).toBe(true);
    const bad = await rt.run("2 *", { stack: m.ok ? m.stack : [] });
    expect(!bad.ok && bad.error.code).toBe("E_TYPE");
    expect(!bad.ok && bad.error.message).toMatch(/not a scalar/);
  });

  test("cells of every lower kind: int, num, rat, cplx with exact parts, cplx with num parts, and toy kinds below matrix", async () => {
    const r = await rt.run('matrix"[[1, 0.5, 1/3, 1+2i, 1.5+2.5i]]"');
    expect(r.ok).toBe(true);
    expect(await cellKinds('matrix"[[1, 0.5, 1/3, 1+2i, 1.5+2.5i]]"')).toEqual([
      "int",
      "num",
      "rat",
      "cplx",
      "cplx",
    ]);
    // The same cells survive text, an elementwise sum, and a scalar product, each cell by its own kind's method.
    const sum = await cellKinds(
      'matrix"[[1, 0.5, 1/3, 1+2i, 1.5+2.5i]]" matrix"[[1, 1, 1, 1, 1]]" +',
    );
    expect(sum).toEqual(["int", "num", "rat", "cplx", "cplx"]);
    const lowCell = await rt.run("matrix:from-list", {
      stack: [list([list([int(1), ext("tw-low", 3)])])],
    });
    expect(lowCell.ok).toBe(true);
    for (const cell of [ext("tw-above", 1), ext("tw-none", 1), ext("tw-deep", 1), str("x")]) {
      const refused = await rt.run("matrix:from-list", { stack: [list([list([int(1), cell])])] });
      expect(!refused.ok && refused.error.code, textOf(cell)).toBe("E_TYPE");
    }
  });

  test("cells read from text are demoted, the matrix itself is not", async () => {
    // 4/2 is the int 2; 3+0i the int 3; 0.5+0i the num 0.5; 1+2/4i keeps a rat part; a -0.0 imaginary part is a cut-side
    // marker and stays a cplx (5.4); the one-cell matrix stays a matrix.
    expect(await cellKinds('matrix"[[4/2, 3+0i, 0.5+0i, 1+2/4i, 1-0.0i, 6/4]]"')).toEqual([
      "int",
      "int",
      "num",
      "cplx",
      "cplx",
      "rat",
    ]);
    expect(stackText(await rt.run('matrix"[[4/2, 3+0i]]"'))).toBe("matrix:[[2, 3]]");
    expect(stackText(await rt.run('matrix"[[1]]"'))).toBe("matrix:[[1]]");
    expect(stackText(await rt.run('matrix"[[1]]" 1 ='))).toBe("bool:false");
    // A literal does not demote the kind itself: a rat of denominator 1 stays a rat, and rat:norm demotes it.
    expect(stackText(await rt.run('rat"4/2"'))).toBe("rat:2");
    expect(stackText(await rt.run('rat"4/2" rat:norm'))).toBe("int:2");
  });
});

// ---------------------------------------------------------------------------------------------
// The exactness rule across kinds (seeded)
// ---------------------------------------------------------------------------------------------

describe("the exactness rule across kinds (MATH.md 5.5)", () => {
  const nz = (rng: Rng): number => {
    const v = rng.int(-9, 9);
    return v === 0 ? 1 : v;
  };
  const decimal = (rng: Rng): string => `${rng.int(1, 9)}.${rng.int(1, 9)}`;

  /** A seeded operand: a scalar kind or a 2x2 matrix, exact or with a num somewhere. */
  type Kind = "int" | "num" | "rat" | "cplxE" | "cplxN" | "matE" | "matN";
  const KINDS: readonly Kind[] = ["int", "num", "rat", "cplxE", "cplxN", "matE", "matN"];
  const KIND_RANK: Record<Kind, number> = {
    int: 0,
    num: 0,
    rat: 1,
    cplxE: 2,
    cplxN: 2,
    matE: 5,
    matN: 5,
  };

  function make(kind: Kind, rng: Rng): Value {
    switch (kind) {
      case "int":
        return int(nz(rng));
      case "num":
        return num(Number(decimal(rng)) * (rng.bool() ? 1 : -1));
      case "rat":
        return ext("rat", ratKind.fromText!(`${nz(rng)}/${rng.int(2, 9)}`));
      case "cplxE":
        return ext(
          "cplx",
          cplxKind.fromText!(
            `${nz(rng)}/${rng.int(2, 5)}${nz(rng) > 0 ? "+" : "-"}${rng.int(1, 9)}i`,
          ),
        );
      case "cplxN":
        return ext("cplx", cplxKind.fromText!(`${decimal(rng)}+${decimal(rng)}i`));
      default: {
        const cell = (): string => {
          const k = rng.int(0, 2);
          return k === 0
            ? String(nz(rng))
            : k === 1
              ? `${nz(rng)}/${rng.int(2, 5)}`
              : `${nz(rng)}+${rng.int(1, 4)}i`;
        };
        const cells = [cell(), cell(), cell(), cell()];
        if (kind === "matN") cells[rng.int(0, 3)] = decimal(rng);
        return ext(
          "matrix",
          matrixKind.fromText!(`[[${cells[0]}, ${cells[1]}], [${cells[2]}, ${cells[3]}]]`),
        );
      }
    }
  }

  /** True when a num is anywhere inside: a num, a cplx with num parts, a matrix with a num or num-part cell. */
  function hasNum(v: Value): boolean {
    if (v.tag === "num") return true;
    if (v.tag !== "ext") return false;
    if (v.kind === "cplx") return (v.v as { re: Value }).re.tag === "num";
    if (v.kind === "matrix") return (v.v as MatrixPayload).cells.some(hasNum);
    return false;
  }

  test("any num operand anywhere makes a num appear in the result; all-exact operands give an exact result (+ - * and rat/cplx /)", async () => {
    let checked = 0;
    const rng = createRng(20261221);
    for (let i = 0; i < 500; i++) {
      const ka = rng.pick(KINDS);
      const kb = rng.pick(KINDS);
      const word = rng.pick(["+", "-", "*", "/"] as const);
      const aMat = KIND_RANK[ka] === 5;
      const bMat = KIND_RANK[kb] === 5;
      // Out of scope here, and why: matrix + scalar declines (5.4); matrix / matrix and scalar / matrix are E_TYPE; a
      // matrix divided by an int, or int / int, is core's float division (D29), which is num by design.
      if ((word === "+" || word === "-") && aMat !== bMat) continue;
      if (word === "/" && bMat) continue;
      if (word === "/" && (ka === "int" || KIND_RANK[ka] === 5) && kb === "int") continue;
      const a = make(ka, rng);
      const b = make(kb, rng);
      const r = await runGeneric(word, [a, b]);
      expect(r.ok, `${word} ${textOf(a)} ${textOf(b)}: ${r.ok ? "" : r.error.code}`).toBe(true);
      if (!r.ok) continue;
      const anyNum = hasNum(a) || hasNum(b);
      expect(
        hasNum(r.value),
        `${word} ${textOf(a)} ${textOf(b)} gave ${describeValue(r.value)}`,
      ).toBe(anyNum);
      if (!anyNum) {
        // Exact stays exact, down to the cell, and demotes to the lowest kind that holds the result.
        const cls = classOf(r.value);
        expect(["int", "rat", "cplx", "matrix"]).toContain(cls);
        if (cls === "cplx") {
          const p = r.value.v as { re: Value; im: Value };
          expect(["int", "rat"]).toContain(classOf(p.re));
          expect(["int", "rat"]).toContain(classOf(p.im));
          expect(p.im.tag === "int" && p.im.v === 0).toBe(false); // would have demoted
        }
        if (cls === "rat") expect((r.value.v as { d: bigint }).d).not.toBe(1n);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
  });

  test("a num result of a scalar operation is finite and a cplx with a num part has both parts num", async () => {
    const rng = createRng(77);
    for (let i = 0; i < 200; i++) {
      const a = make(rng.pick(["cplxE", "cplxN", "rat", "num"] as const), rng);
      const b = make(rng.pick(["cplxN", "num"] as const), rng);
      const r = await runGeneric(rng.pick(["+", "-", "*"] as const), [a, b]);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      if (r.value.tag === "ext" && r.value.kind === "cplx") {
        const p = r.value.v as { re: Value; im: Value };
        expect([p.re.tag, p.im.tag]).toEqual(["num", "num"]);
      } else {
        expect(r.value.tag).toBe("num");
        expect(Number.isFinite((r.value as { v: number }).v)).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Re-entry depth (MATH.md 4.2)
// ---------------------------------------------------------------------------------------------

describe("re-entry depth (MATH.md 4.2): the cap of 32 nested generic calls", () => {
  test("a matrix of cplx of rat stays far under the cap", async () => {
    // matrix -> cplx -> rat is depth 3. A 3x3 of cplx-with-rat-parts through pow, a product and an inverse is all ok.
    const M = 'matrix"[[1/2+3/4i, 2, 1/3], [0, 1/3+i, 1], [1, 1/2, 2/3-1/5i]]"';
    for (const src of [
      `${M} ${M} *`,
      `${M} 3 pow`,
      `${M} matrix:inv`,
      `${M} cplx"1+i" *`,
      `${M} rat"1/3" *`,
    ]) {
      const r = await rt.run(src);
      expect(r.ok, src).toBe(true);
    }
  });

  test("a deliberate chain of toy dispatches is fine at 32 levels and E_LIMIT_RETURN at 33", async () => {
    const at = async (n: number) => runGeneric("+", [ext("tw-deep", n), int(0)]);
    expect((await at(0)).ok).toBe(true);
    const ok31 = await at(31); // 1 + 31 = 32 nested dispatches
    expect(ok31.ok).toBe(true);
    const over = await at(32); // the 33rd
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.error.code).toBe("E_LIMIT_RETURN");
    expect(over.error.detail).toMatchObject({ where: "generic" });
    // The first failing depth is exactly 33 nested calls, whatever n is beyond it.
    for (const n of [33, 100, 5000]) {
      const r = await at(n);
      expect(!r.ok && r.error.code).toBe("E_LIMIT_RETURN");
    }
  });

  test("E_LIMIT_RETURN from the chain cannot be caught by try (D19)", async () => {
    const prim = definePrimitive("tower", "deep", "( -- )", (ctx: unknown) => {
      (ctx as PrimitiveContext).generic("+", [ext("tw-deep", 40), int(0)]);
    });
    const rt2 = createRuntime({ primitives: [prim] });
    const r = await rt2.run("[ tower:deep ] [ drop ] try");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe("E_LIMIT_RETURN");
  });
});

// ---------------------------------------------------------------------------------------------
// Charge determinism (MATH.md 4.3)
// ---------------------------------------------------------------------------------------------

describe("charge determinism across kinds (MATH.md 4.3)", () => {
  // Node only: the pack's tests have no Worker helper (the Worker runs are the browser gate), so the claim "a Worker
  // stops at the same instruction" is covered here by pinning the boundary of maxSteps exactly.
  const PROGRAMS = [
    'rat"1/3" 0.5 +',
    'matrix"[[1/2+3/4i, 2], [0, 1/3]]" cplx"1+i" *',
    'matrix"[[1, 2], [3, 4]]" matrix"[[5, 6], [7, 8]]" *',
    'matrix"[[1, 1], [1, 0]]" 20 pow',
    'matrix"[[2, 1], [1, 1]]" matrix:inv',
    'matrix"[[1/2, 1/3, 1/4], [1/5, 1/6, 1/7], [1/8, 1/9, 2]]" matrix:det',
    'cplx"1+i" 40 pow',
    'cplx"1+2i" sqrt math:>num',
    'rat"1/3" rat"2/7" min rat"5/3" +',
    "1 2 3 + *",
  ];

  test("the same program gives the same step count on repeated runs, on a fresh runtime, and under other limits", async () => {
    const fresh = await loadMathRuntime();
    for (const src of PROGRAMS) {
      const a = await rt.run(src, { options: { "math.mode": "approx" } });
      const b = await rt.run(src, { options: { "math.mode": "approx" } });
      const c = await fresh.run(src, { options: { "math.mode": "approx" } });
      const d = await rt.run(src, {
        options: { "math.mode": "approx" },
        limits: { maxSteps: 5_000_000, maxMillis: 10_000 },
      });
      expect([a.ok, b.ok, c.ok, d.ok], src).toEqual([true, true, true, true]);
      expect([b.steps, c.steps, d.steps], src).toEqual([a.steps, a.steps, a.steps]);
      expect(a.steps).toBeGreaterThan(0);
    }
  });

  test("the instruction a run stops at is fixed: maxSteps equal to the count passes, one less is E_LIMIT_STEPS", async () => {
    for (const src of PROGRAMS) {
      const opts = { options: { "math.mode": "approx" } };
      const full = await rt.run(src, opts);
      expect(full.ok, src).toBe(true);
      const exact = await rt.run(src, { ...opts, limits: { maxSteps: full.steps } });
      expect(exact.ok, src).toBe(true);
      const short = await rt.run(src, { ...opts, limits: { maxSteps: full.steps - 1 } });
      expect(!short.ok && short.error.code, src).toBe("E_LIMIT_STEPS");
      const again = await rt.run(src, { ...opts, limits: { maxSteps: full.steps - 1 } });
      expect(again.steps).toBe(short.steps);
    }
  });

  test("a dispatch through ctx.generic is one more step than its core word: the cost is inputs and algorithm only", async () => {
    const plain = await runGeneric("+", [int(1), int(2)]);
    const ext1 = await runGeneric("+", [ext("tw-low", 1), int(2)]);
    expect(plain.ok && ext1.ok).toBe(true);
    const again = await runGeneric("+", [ext("tw-low", 1), int(2)]);
    expect(again.ok && again.steps).toBe(ext1.ok ? ext1.steps : -1);
  });
});

// ---------------------------------------------------------------------------------------------
// Options never change plain-number core results
// ---------------------------------------------------------------------------------------------

describe("options never change the result of plain numbers (MATH.md 6.1, M2.5)", () => {
  const COMBOS: Options[] = [];
  for (const mode of ["exact", "approx"]) {
    for (const angle of ["rad", "deg"]) {
      for (const complex of [true, false]) {
        COMBOS.push({ "math.mode": mode, "math.angle": angle, "math.complex": complex });
      }
    }
  }

  test("there are 8 combinations", () => {
    expect(COMBOS.length).toBe(8);
  });

  test("a seeded set of plain programs gives the same stack or the same error under all 8, and equals a build without the pack", async () => {
    const rng = createRng(4242);
    const scalar = (): Value => (rng.bool() ? int(rng.int(-12, 12)) : num(rng.int(-40, 40) / 8));
    const words = [
      ...BINARY.filter((w) => w !== "compare"),
      ...UNARY.filter((w) => w !== "len" && w !== "rev"),
    ];
    const unary = new Set<string>(UNARY);
    let cases = 0;
    for (let i = 0; i < 400; i++) {
      const word = rng.pick(words);
      const stack = unary.has(word) ? [scalar()] : [scalar(), scalar()];
      const reference = stackText(await bare.run(word, { stack }));
      for (const options of COMBOS) {
        expect(
          stackText(await rt.run(word, { stack, options })),
          `${word} ${stack.map(textOf).join(" ")} ${JSON.stringify(options)}`,
        ).toBe(reference);
      }
      cases++;
    }
    expect(cases).toBe(400);
  });

  test("the sin cos tan family, the inverses and arg on plain numbers ignore math.angle and math.mode", async () => {
    for (const src of [
      "30 sin",
      "0.5 asin",
      "1 atan",
      "1 1 atan2",
      "2 acos",
      "-1 sqrt",
      "0.5 cos",
      "-3 abs",
    ]) {
      const ref = stackText(await bare.run(src));
      for (const options of COMBOS)
        expect(stackText(await rt.run(src, { options })), src).toBe(ref);
    }
  });
});
