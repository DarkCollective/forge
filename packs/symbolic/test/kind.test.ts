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
 * The `sym` kind as a registered kind: conformance, equality and hash, the cached sizes, the order of C1' rule 3, and a
 * property test over trees built by the constructors (as M4.2 builds them) rather than read from text.
 */
import { ForgeError, getExtKind, kindConformance, registerExtKind } from "@forge/lang";
import type { Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import {
  canonicalise,
  compareNodes,
  equalNodes,
  makeEnv,
  mkAdd,
  mkConst,
  mkEq,
  mkFn,
  mkMul,
  mkNeg,
  mkPow,
  mkVal,
  mkVar,
} from "../src/kernel/canon.js";
import { NODE_BYTES } from "../src/kernel/types.js";
import type { SymNode } from "../src/kernel/types.js";
import { MAX_NODES } from "../src/kernel/types.js";
import { symKind, symTag } from "../src/kinds/sym/kind.js";
import {
  defaultOps,
  envFor,
  liftValue,
  parsePayload,
  payloadOf,
  symText,
} from "../src/kinds/sym/payload.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { loadRuntime } from "./helpers/runtime.js";

beforeAll(async () => {
  await loadRuntime();
  if (getExtKind("sym") === undefined) registerExtKind(symKind);
});

describe("the kind", () => {
  test("has the name, the rank and the tag of the manifest; it has the methods and verbs of M4.2", () => {
    expect(symKind.kind).toBe("sym");
    expect(symKind.rank).toBe(40);
    expect(symTag).toMatchObject({ tag: "sym", kind: "sym" });
    expect(Object.keys(symKind.methods ?? {})).toContain("+");
    expect(Object.keys(symKind.verbs ?? {}).sort()).toEqual([
      ">num",
      "arg",
      "conj",
      "exact?",
      "im",
      "re",
    ]);
    expect(Object.isFrozen(parsePayload("x+1"))).toBe(true);
  });

  test("passes kindConformance with a small and a 15000-node sample", () => {
    const e = envFor(undefined);
    const big = payloadOf(
      mkAdd(
        e,
        Array.from({ length: 15_000 }, (_, i) => mkVar(e, `v${i}`)),
      ),
    );
    const problems = kindConformance(symKind, {
      small: parsePayload("x^2+1"),
      large: big,
      other: parsePayload("x^2+2"),
      minBytes: (p) => p.nodes,
      text: "y^2+2[m]*x",
    });
    expect(problems).toEqual([]);
  });

  test("the payload caches the hash, the node count, the depth and the byte size", () => {
    const p = parsePayload("x^2+3*x");
    expect(p.hash).toBe(p.root.h);
    expect(p.nodes).toBe(p.root.n);
    expect(p.nodes).toBe(7); // add[pow[x, 2], mul[3, x]]
    expect(p.depth).toBe(3);
    expect(symKind.sizeOf(p)).toBe(p.bytes);
    expect(p.bytes).toBeGreaterThan(p.nodes * NODE_BYTES);
    // sizeOf grows with the tree and is read, not computed
    expect(symKind.sizeOf(parsePayload("x+1"))).toBeLessThan(symKind.sizeOf(p));
  });

  test("equals is syntactic on the canonical form; equal trees have equal hashes", () => {
    const eq = (a: string, b: string): boolean => symKind.equals(parsePayload(a), parsePayload(b));
    expect(eq("x+y", "y+x")).toBe(true);
    expect(eq("2*x*3", "6*x")).toBe(true);
    expect(eq("x-x", "x-x")).toBe(true);
    expect(eq("x+x", "2*x")).toBe(false);
    expect(eq("2", "2.0")).toBe(false);
    expect(eq("0.0", "-0.0")).toBe(false);
    expect(eq("1/2", "0.5")).toBe(false);
    expect(eq("f(a,b)", "f(b,a)")).toBe(false);
    expect(eq("a=b", "b=a")).toBe(false);
    expect(eq("2[m]", "2[1*m]")).toBe(true);
    expect(eq("1000[m]", "1[km]")).toBe(false);
    for (const t of ["x+y", "x*y", "f(x)", "2[m]*x", "x=1", "1/3*x^-2"]) {
      expect(parsePayload(t).hash).toBe(parsePayload(` ${t} `).hash);
    }
    expect(parsePayload("x+y").hash).not.toBe(parsePayload("x*y").hash);
  });

  test("the hash is a fixed function of the tree (the same in every engine)", () => {
    // FNV-1a over the node kind, the name or leaf text and the child hashes, 32 bits
    expect(parsePayload("x").hash).toBe(parsePayload("x").hash);
    const known = [parsePayload("x").hash, parsePayload("2").hash, parsePayload("x^2+3*x").hash];
    expect(known.every((h) => Number.isInteger(h) && h >= 0 && h < 2 ** 32)).toBe(true);
    expect(known).toEqual([3076490589, 4251571970, 956520815]);
  });

  test("toText respects max and the literal tag parses like fromText", () => {
    const p = parsePayload("a1+a2+a3+a4+a5+a6");
    expect(symKind.toText(p, 5)).toBe("a1...");
    expect(symKind.toText(p, 1000)).toBe("a1+a2+a3+a4+a5+a6");
    expect(symTag.parse("x+1")).toEqual(symKind.fromText?.("x+1"));
    expect(() => symKind.fromText?.("x+")).toThrow(ForgeError);
  });
});

describe("the order of C1' rule 3", () => {
  const env = makeEnv(defaultOps(), { nodeCap: MAX_NODES });
  const node = (t: string): SymNode => parsePayload(t).root;

  test("classes: numbers, constants, variables, then pow, fn, mul, add (a quantity folds into the coefficient)", () => {
    expect(symText(parsePayload("sin(x)+x+x^2+pi+x*y+(a+b)*c"), Infinity)).toBe(
      "pi+x+x^2+sin(x)+c*(a+b)+x*y",
    );
    expect(symText(parsePayload("(a+b)*(c+d)*e*f(x)*y^2"), Infinity)).toBe(
      "e*y^2*f(x)*(a+b)*(c+d)",
    );
  });

  test("within a class: names by code point, then the argument count, then the arguments", () => {
    expect(symText(parsePayload("b+a+B+_c+\u00e9+\u{1d6fc}+\uff41"), Infinity)).toBe(
      "B+_c+a+b+\u00e9+\uff41+\u{1d6fc}",
    );
    expect(symText(parsePayload("f(x,y)+f(x)+g(a)+f(a,b)"), Infinity)).toBe(
      "f(x)+f(a,b)+f(x,y)+g(a)",
    );
    expect(symText(parsePayload("x^3+x^2+y^2+x^-1"), Infinity)).toBe("x^-1+x^2+x^3+y^2");
  });

  test("numbers order by value, then by kind; compareNodes is a total order that agrees with equality", () => {
    const leaves = ["-3", "-1/2", "-0.5", "0", "0.0", "1/2", "0.5", "1", "1.0", "2", "1e+21"].map(
      node,
    );
    for (const a of leaves) {
      for (const b of leaves) {
        const ab = compareNodes(env, a, b);
        expect(ab).toBe(0 - compareNodes(env, b, a));
        expect(ab === 0).toBe(equalNodes(defaultOps(), a, b));
      }
    }
    const sorted = [...leaves]
      .sort((a, b) => compareNodes(env, a, b))
      .map((n) => symText(payloadOf(n), Infinity));
    // equal values order int, then fraction, then float
    expect(sorted).toEqual([
      "-3",
      "-1/2",
      "-0.5",
      "0",
      "0.0",
      "1/2",
      "0.5",
      "1",
      "1.0",
      "2",
      "1e+21",
    ]);
  });

  test("the order is the same however the sum was written", () => {
    const a = node("x*y+sin(z)+2+x^2+w");
    const b = node("w+x^2+2+sin(z)+y*x");
    expect(equalNodes(defaultOps(), a, b)).toBe(true);
    expect(a.h).toBe(b.h);
  });
});

describe("the constructors, as M4.2 will use them", () => {
  const env = (): ReturnType<typeof envFor> => envFor(undefined);

  test("every constructor canonicalises: flatten, fold, sort, identities", () => {
    const e = env();
    const x = mkVar(e, "x");
    const y = mkVar(e, "y");
    const two = mkVal(e, e.ops.intOf(2n));
    expect(symText(payloadOf(mkAdd(e, [y, mkAdd(e, [x, two]), two])), Infinity)).toBe("4+x+y");
    expect(symText(payloadOf(mkMul(e, [mkNeg(e, x), mkNeg(e, y)])), Infinity)).toBe("x*y");
    expect(symText(payloadOf(mkPow(e, mkAdd(e, [x, y]), two)), Infinity)).toBe("(x+y)^2");
    expect(symText(payloadOf(mkAdd(e, [])), Infinity)).toBe("0");
    expect(symText(payloadOf(mkMul(e, [])), Infinity)).toBe("1");
    expect(symText(payloadOf(mkMul(e, [x])), Infinity)).toBe("x");
    expect(symText(payloadOf(mkFn(e, "sin", [x])), Infinity)).toBe("sin(x)");
    expect(symText(payloadOf(mkEq(e, x, y)), Infinity)).toBe("x=y");
    expect(symText(payloadOf(mkConst(e, "pi")), Infinity)).toBe("pi");
  });

  test("an equation is never an argument, a built-in takes one argument, a name is checked", () => {
    const e = env();
    const x = mkVar(e, "x");
    const q = mkEq(e, x, x);
    expect(() => mkAdd(e, [q, x])).toThrow(ForgeError);
    expect(() => mkFn(e, "sin", [q])).toThrow(ForgeError);
    expect(() => mkFn(e, "sin", [x, x])).toThrow(/exactly one/);
    expect(() => mkFn(e, "pi", [x])).toThrow(ForgeError);
    expect(() => mkFn(e, "d", [])).toThrow(/at least one/);
    expect(() => mkEq(e, q, x)).toThrow(ForgeError);
  });

  test("lifting a value: a fraction with a denominator of 1 is an int, a complex number is re + im*i", async () => {
    const e = env();
    const rt = await loadRuntime();
    const rat = (await rt.run('rat"4/2"')).stack[0] as Value;
    expect(symText(payloadOf(liftValue(e, rat)), Infinity)).toBe("2");
    const c = (await rt.run('cplx"0+1i"')).stack[0] as Value;
    expect(symText(payloadOf(liftValue(e, c)), Infinity)).toBe("i");
    const d = (await rt.run('cplx"1.5-2.5i"')).stack[0] as Value;
    expect(symText(payloadOf(liftValue(e, d)), Infinity)).toBe("1.5-2.5*i");
    expect(() => liftValue(e, { tag: "str", v: "x" })).toThrow(ForgeError);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Trees built by the constructors (the way the methods of M4.2 will make them), not read from text
// ---------------------------------------------------------------------------------------------------------------------

function leaf(r: Rng, e: ReturnType<typeof envFor>): SymNode {
  switch (r.int(0, 8)) {
    case 0:
    case 1:
    case 2:
      return mkVar(e, r.pick(["x", "y", "z", "t", "\u03b1"]));
    case 3:
      return mkConst(e, r.pick(["pi", "e", "i"]));
    case 4:
      return mkVal(e, e.ops.intOf(r.bigInt(80)));
    case 5:
      return mkVal(e, e.ops.numOf(r.int(-1000, 1000) / r.pick([1, 8, 10, 3, 1024])));
    case 6:
      return mkVal(e, e.ops.readQty(`${r.int(-9, 9)}[${r.pick(["m", "s", "kg", "m/s"])}]`));
    case 7:
      return liftValue(e, {
        tag: "ext",
        kind: "rat",
        v: getExtKind("rat")?.fromText?.(`${r.int(-9, 9)}/${r.int(1, 9)}`),
      } as Value);
    default:
      return mkVal(e, e.ops.intOf(BigInt(r.int(-5, 5))));
  }
}

function build(r: Rng, e: ReturnType<typeof envFor>, depth: number): SymNode {
  if (depth <= 0 || r.int(0, 9) === 0) return leaf(r, e);
  const sub = (): SymNode => build(r, e, depth - 1);
  switch (r.int(0, 7)) {
    case 0:
      return mkAdd(e, Array.from({ length: r.int(2, 4) }, sub));
    case 1:
      return mkMul(e, Array.from({ length: r.int(2, 4) }, sub));
    case 2:
      return mkPow(e, sub(), mkVal(e, e.ops.intOf(BigInt(r.int(-4, 5)))));
    case 3:
      return mkPow(e, sub(), sub());
    case 4:
      return mkNeg(e, sub());
    case 5:
      return mkFn(e, r.pick(["sin", "cos", "exp", "ln", "sqrt", "abs"]), [sub()]);
    case 6:
      return mkFn(e, r.pick(["f", "g", "d"]), [sub(), sub()]);
    default:
      return mkAdd(e, [sub(), mkMul(e, [leaf(r, e), sub()])]);
  }
}

describe("random trees from the constructors", () => {
  test("20000 seeded trees: the text reads back to the same tree, canonicalise is the identity", () => {
    const rng = createRng(77);
    const ops = defaultOps();
    let built = 0;
    let refused = 0;
    for (let i = 0; i < 20_000; i++) {
      const e = envFor(undefined);
      let root: SymNode;
      try {
        root = build(rng, e, rng.int(0, 6));
        if (rng.int(0, 5) === 0) root = mkEq(e, root, build(rng, e, 2));
      } catch (err) {
        if (
          err instanceof ForgeError &&
          ["E_UNITS", "E_DIV_ZERO", "E_RANGE", "E_LIMIT_VALUE", "E_TYPE"].includes(err.code)
        ) {
          refused++;
          continue;
        }
        throw err;
      }
      const text = symText(payloadOf(root), Infinity);
      const back = parsePayload(text);
      if (!equalNodes(ops, root, back.root)) {
        throw new Error(
          `tree ${i} (seed 77) did not round-trip\n  text ${text}\n  back ${symText(back, Infinity)}`,
        );
      }
      expect(back.hash).toBe(root.h);
      expect(equalNodes(ops, canonicalise(makeEnv(ops, { nodeCap: MAX_NODES }), root), root)).toBe(
        true,
      );
      built++;
    }
    expect(built).toBeGreaterThan(15_000);
    expect(refused).toBeLessThan(5000);
  });
});
