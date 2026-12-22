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
 * The grammar, the canonical form C1' and the limits of the `sym` reader (MATH.md section 6.3), tested on the reader and
 * printer directly: what a text reads as, what it prints back as, the offset of each kind of error, and each limit at its
 * edge and just over.
 */
import { ForgeError, getExtKind, registerExtKind } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { equalNodes, makeEnv, mkEq, mkLambda, mkVal, mkVar } from "../src/kernel/canon.js";
import { parse } from "../src/kernel/parse.js";
import { printNode } from "../src/kernel/print.js";
import { MAX_DEPTH, MAX_NODES, MAX_TEXT } from "../src/kernel/types.js";
import type { SymNode } from "../src/kernel/types.js";
import { symKind } from "../src/kinds/sym/kind.js";
import { defaultOps, parseBindings, parsePayload, symText } from "../src/kinds/sym/payload.js";
import { loadRuntime } from "./helpers/runtime.js";

beforeAll(async () => {
  await loadRuntime();
  if (getExtKind("sym") === undefined) registerExtKind(symKind);
});

/** The canonical text of a text. */
const canon = (text: string): string => symText(parsePayload(text), Infinity);

function fail(text: string): ForgeError {
  try {
    parsePayload(text);
  } catch (e) {
    if (e instanceof ForgeError) return e;
    throw e;
  }
  throw new Error(`expected an error from ${JSON.stringify(text)}`);
}
const offsetOf = (e: ForgeError): unknown => (e.detail as { offset?: number } | undefined)?.offset;

describe("what a text reads as (the canonical text of each)", () => {
  const table: readonly (readonly [string, string])[] = [
    // atoms and the kind of a lone number
    ["2", "2"],
    ["-2", "-2"],
    ["2.0", "2.0"],
    ["1e3", "1000.0"],
    ["1.5e-7", "1.5e-7"],
    ["1e21", "1e+21"],
    ["1/2", "1/2"],
    ["4/2", "2"],
    ["2/4", "1/2"],
    ["x", "x"],
    ["pi", "pi"],
    ["e", "e"],
    ["i", "i"],
    ["2[m]", "2[m]"],
    ["2[1]", "2[1]"],
    ["(1/2)[m]", "(1/2)[m]"],
    ["(3+4i)[ohm]", "(3+4i)[ohm]"],
    ["-2[m]", "-2[m]"],
    // precedence and associativity
    ["2^3^2", "512"],
    ["x^y^z", "x^y^z"],
    ["(x^y)^z", "(x^y)^z"],
    ["-x^2", "-x^2"],
    ["(-x)^2", "(-x)^2"],
    ["2^-3", "1/8"],
    ["x^-1", "x^-1"],
    ["x^-y", "x^(-y)"],
    ["2*x^2", "2*x^2"],
    ["a-b-c", "a-b-c"],
    ["a-(b-c)", "a-(b-c)"],
    ["a/b/c", "a*b^-1*c^-1"],
    ["a/(b*c)", "a*(b*c)^-1"],
    ["--x", "x"],
    ["-(a+b)", "-(a+b)"],
    ["-a-b", "-a-b"],
    ["x - 2*y", "x-2*y"],
    ["x - 1/2*y", "x-1/2*y"],
    ["x^(1/2)", "x^(1/2)"],
    ["(1/2)^x", "(1/2)^x"],
    // C1' rule 1 and 4: flatten, one-argument and empty forms
    ["a+(b+c)", "a+b+c"],
    ["(a*b)*c", "a*b*c"],
    ["x+0", "x"],
    ["1*x", "x"],
    ["x^1", "x"],
    ["x^0", "1"],
    // rule 2: fold the numbers and quantities into the first coefficient; only an exact 0 or 1 is an identity
    ["2*3*x", "6*x"],
    ["x*2*y*3", "6*x*y"],
    ["1+2+x", "3+x"],
    ["x*0", "0"],
    ["0*x", "0"],
    ["0.0*x", "0.0*x"],
    ["1.0*x", "1.0*x"],
    ["x+0.0", "0.0+x"],
    ["2*1.5*x", "3.0*x"],
    ["2/3*x*3", "2*x"],
    ["3[m]*2[s]*x", "6[m*s]*x"],
    ["2[m]*x", "2[m]*x"],
    ["2[m]+x", "2[m]+x"],
    ["2[m]+3[m]+x", "5[m]+x"],
    ["2[m]*3[m]", "6[m^2]"],
    ["2[m]/(2[s])", "1[m/s]"],
    ["x*2[m]*y", "2[m]*x*y"],
    // rule 3: sorted by class, name, then arguments; calls and powers keep the order of their arguments
    ["b+a", "a+b"],
    ["y*x", "x*y"],
    ["x+x", "x+x"],
    ["x*x", "x*x"],
    ["pi+e+x", "e+pi+x"],
    ["sin(x)+x+x^2+2", "2+x+x^2+sin(x)"],
    ["f(b,a)", "f(b,a)"],
    ["y^2*x^3", "x^3*y^2"],
    ["x*y+y*x", "x*y+x*y"],
    ["x^2+3*x", "x^2+3*x"],
    ["3*x+x^2", "x^2+3*x"],
    ["sin(x)^2+cos(x)^2", "cos(x)^2+sin(x)^2"],
    // rule 5: powers of exact numbers fold, others stay
    ["2^10", "1024"],
    ["(1/2)^3", "1/8"],
    ["2^-1", "1/2"],
    ["(-2)^3", "-8"],
    ["2.0^2", "2.0^2"],
    ["2^0.5", "2^0.5"],
    ["0^x", "0^x"],
    ["x/y", "x*y^-1"],
    ["1/x", "x^-1"],
    ["(2[m])^2", "4[m^2]"],
    // equations and calls
    ["x=y", "x=y"],
    ["y+1=x", "1+y=x"],
    ["sin(x)=1/2", "sin(x)=1/2"],
    ["d(x^2,x)", "d(x^2,x)"],
    ["f()", "f()"],
    ["sum(k,k,1,n)", "sum(k,k,1,n)"],
    // whitespace and names
    [" x +\n\t y ", "x+y"],
    ["\u03b1\u03b2+_t1", "_t1+\u03b1\u03b2"],
    ["\u{1d6fc}", "\u{1d6fc}"],
  ];
  test.each(table)("%s reads as %s", (text, expected) => {
    expect(canon(text)).toBe(expected);
  });

  test("a complex quantity keeps its value, and a complex number is not a leaf", () => {
    // `(1+i)[1]` is dimensionless: the quotient of two such quantities is a plain complex number, written re + im*i
    expect(canon("(3+4i)[ohm]/(1+i)[ohm]")).toBe("7/2+1/2*i");
  });

  test("the grammar has no implicit multiplication", () => {
    for (const t of ["2x", "2 x", "x y", "3(4)", "(1)(2)", "x (y)", "2pi", "2[m]x"]) {
      expect(fail(t).code, t).toBe("E_COERCE");
    }
  });

  test("a top-level number keeps the kind it was written in; a computed one is demoted", () => {
    const kindOf = (t: string): string => {
      const r = parsePayload(t).root;
      if (r.t !== "val") return r.t;
      return r.v.tag === "ext" ? r.v.kind : r.v.tag;
    };
    expect(kindOf("2")).toBe("int");
    expect(kindOf("2.0")).toBe("num");
    expect(kindOf("1/2")).toBe("rat");
    expect(kindOf("4/2")).toBe("int");
    expect(kindOf("2[1]")).toBe("qty");
    expect(kindOf("2[m]")).toBe("qty");
    expect(kindOf("-2[1]")).toBe("int");
  });
});

describe("errors: E_COERCE at the offset of the first character no reading allows", () => {
  const table: readonly (readonly [string, number])[] = [
    ["2x", 1],
    ["x y", 2],
    ["x+", 2],
    ["x+*y", 2],
    ["(x", 0],
    ["((x)", 0],
    ["x)", 1],
    ["x))", 1],
    ["f(x", 0],
    ["f(x,", 4],
    ["f(,x)", 2],
    ["f(x,)", 4],
    ["(,)", 1],
    ["x^", 2],
    ["x^^2", 2],
    ["-", 1],
    ["", 0],
    ["   ", 3],
    ["x=", 2],
    ["x=y=z", 3],
    ["=x", 0],
    ["(x=y)", 2],
    ["f(x=y)", 3],
    ["x|y", 1],
    ["1.5.2", 3],
    ["x # y", 2],
    ["x\u{1f600}", 1],
    ["a\u0000b", 1],
    ["?x", 0],
    ["x+?y", 2],
    ["?", 0],
    ["? x", 0],
    ["2 [m]", 2],
    ["x[m]", 1],
    ["2[m", 3],
    ["2[xyz]", 2],
    ["1+2[m/xyz]", 6],
    ["(1+2)[m]", 4],
    ["1e999", 0],
    ["sin(x,y)", 0],
    ["sin()", 0],
    ["pi(x)", 0],
    ["]", 0],
    ["2^3]", 3],
  ];
  test.each(table)("%j fails at offset %i", (text, offset) => {
    const e = fail(text);
    expect(e.code).toBe("E_COERCE");
    expect(offsetOf(e)).toBe(offset);
  });

  test("a reserved constant is not a variable, a ?name is not a variable", async () => {
    const env = makeEnv(defaultOps(), { nodeCap: MAX_NODES });
    expect(() => mkVar(env, "pi")).toThrow(/reserved/);
    expect(() => mkVar(env, "e")).toThrow(ForgeError);
    expect(() => mkVar(env, "?x")).toThrow(/pattern/);
    expect(() => mkVar(env, "1x")).toThrow(ForgeError);
    expect(() => mkVar(env, "")).toThrow(ForgeError);
  });

  test("pattern variables are read only when the environment allows them (the rules of M4.3)", () => {
    const env = makeEnv(defaultOps(), { nodeCap: MAX_NODES, allowPattern: true });
    const t = parse("?a*?x+?b", env);
    expect(printNode(defaultOps(), t)).toBe("?b+?a*?x");
    expect(() => parse("?", env)).toThrow(ForgeError);
    expect(() => parse("?1", env)).toThrow(ForgeError);
    expect(() => parse("?f(x)", env)).toThrow(ForgeError);
  });

  test("a dimension mismatch, a zero divisor and an exponent over 1000 are their own codes, not E_COERCE", () => {
    expect(fail("2[m]+3[s]").code).toBe("E_UNITS");
    expect(fail("2[m]+3").code).toBe("E_UNITS");
    expect(canon("0^0")).toBe("1"); // as core pow and the math kinds
    expect(fail("1/0").code).toBe("E_DIV_ZERO");
    expect(fail("0^-2").code).toBe("E_DIV_ZERO");
    expect(fail("x^1001").code).toBe("E_LIMIT_VALUE");
    expect(fail("x^-1001").code).toBe("E_LIMIT_VALUE");
    expect(canon("x^1000")).toBe("x^1000");
    expect(canon("x^-1000")).toBe("x^-1000");
  });

  test("a hostile text of every kind ends in an error or a tree, never a hang or a crash", () => {
    const texts = [
      "(".repeat(30_000),
      ")".repeat(30_000),
      "-".repeat(30_000) + "x",
      "x" + "^x".repeat(10_000),
      "[".repeat(10_000),
      "2[".repeat(5_000),
      "f(".repeat(10_000),
      "1,".repeat(10_000),
      "a=".repeat(10_000),
      "\u0000".repeat(1000),
      "x".repeat(65_536),
      "9".repeat(20_000),
      "1e".repeat(20_000),
      "?".repeat(1_000),
    ];
    for (const t of texts) {
      const e = ((): unknown => {
        try {
          return parsePayload(t);
        } catch (err) {
          return err;
        }
      })();
      if (e instanceof ForgeError)
        expect(["E_COERCE", "E_LIMIT_VALUE"], t.slice(0, 8)).toContain(e.code);
    }
  });
});

describe("limits (MATH.md section 10), each at its edge and just over", () => {
  const limitOf = (e: ForgeError): { limit?: number; value?: number; what?: string } =>
    (e.detail ?? {}) as { limit?: number; value?: number; what?: string };

  test("text: 65536 code units are read, 65537 are E_LIMIT_VALUE before anything is read", () => {
    expect(canon(" ".repeat(MAX_TEXT - 1) + "x")).toBe("x");
    const e = fail(" ".repeat(MAX_TEXT) + "x");
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: MAX_TEXT, value: MAX_TEXT + 1 });
  });

  test("nodes: 20000 are read, 20001 are E_LIMIT_VALUE", () => {
    const sum = (k: number): string => Array.from({ length: k }, () => "x").join("+");
    // a sum of k terms is k + 1 nodes
    expect(parsePayload(sum(MAX_NODES - 1)).nodes).toBe(MAX_NODES);
    const e = fail(sum(MAX_NODES));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: MAX_NODES, what: "nodes" });
  });

  test("depth: 500 levels are read, 501 are E_LIMIT_VALUE (a leaf is depth 1)", () => {
    const nested = (k: number): string => "f(".repeat(k) + "x" + ")".repeat(k);
    expect(parsePayload(nested(MAX_DEPTH - 1)).depth).toBe(MAX_DEPTH);
    const e = fail(nested(MAX_DEPTH));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: MAX_DEPTH });
    // the same through powers, which an iterative parser builds from the right
    const chain = (k: number): string => "x" + "^y".repeat(k);
    expect(parsePayload(chain(MAX_DEPTH - 1)).depth).toBe(MAX_DEPTH);
    expect(fail(chain(MAX_DEPTH)).code).toBe("E_LIMIT_VALUE");
    // parentheses that add no level to the tree are still bounded, so the operator stack is
    expect(canon("(".repeat(MAX_DEPTH) + "x" + ")".repeat(MAX_DEPTH))).toBe("x");
    expect(fail("(".repeat(MAX_DEPTH + 1) + "x" + ")".repeat(MAX_DEPTH + 1)).code).toBe(
      "E_LIMIT_VALUE",
    );
  });

  test("names: 64 code points are read, 65 are E_LIMIT_VALUE", () => {
    expect(canon("a".repeat(64))).toBe("a".repeat(64));
    expect(canon("\u{1d6fc}".repeat(64))).toBe("\u{1d6fc}".repeat(64));
    const e = fail("a".repeat(65));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: 64, value: 65 });
    expect(fail("f".repeat(65) + "(x)").code).toBe("E_LIMIT_VALUE");
    expect(fail("\u{1d6fc}".repeat(65)).code).toBe("E_LIMIT_VALUE");
  });

  test("integers: the default maxIntBits applies to a literal and to a fold", () => {
    expect(canon("9".repeat(100) + "*x")).toBe("9".repeat(100) + "*x");
    expect(fail("9".repeat(20_000)).code).toBe("E_LIMIT_VALUE");
    // a power over the size limit stays a node instead of being computed
    expect(canon("10^1000")).toBe("1" + "0".repeat(1000));
    expect(canon("(10^1000)^1000")).toBe("1" + "0".repeat(1000) + "^1000");
  });

  test("the trees that are built hold the caps: a built node over the cap is refused too", () => {
    const env = makeEnv(defaultOps(), { nodeCap: 5 });
    const x = mkVar(env, "x");
    const sum = (n: number): SymNode => {
      let t: SymNode = x;
      for (let i = 0; i < n; i++)
        t = parse(`${printNode(defaultOps(), t)}+y`, makeEnv(defaultOps(), { nodeCap: 5 }));
      return t;
    };
    expect(sum(3).n).toBe(5);
    expect(() => sum(4)).toThrow(/limit/);
    expect(() => mkEq(env, mkVal(env, defaultOps().intOf(1n)), x)).not.toThrow();
  });
});

describe("bindings (expr | x = 1, y = 2) are read on request, for the words of M4.2", () => {
  test("parseBindings reads the expression and the bindings in order", () => {
    const r = parseBindings("x^2+y | x = 1, y = 2*z");
    expect(symText({ ...parsePayload("x"), root: r.root } as never, Infinity)).toBe("y+x^2");
    expect(r.bindings.map(([n]) => n)).toEqual(["x", "y"]);
    expect(printNode(defaultOps(), r.bindings[1]?.[1] as SymNode)).toBe("2*z");
  });

  test("an equation can be bound; a binding value is an expression, not an equation", () => {
    const r = parseBindings("x=y | y = 3");
    expect(r.root.t).toBe("eq");
    expect(() => parseBindings("x | y = 1 = 2")).toThrow(ForgeError);
  });

  test("bad bindings are E_COERCE at the offset: a missing name, a missing =, a repeat, a constant, too many", () => {
    const bad = (t: string): ForgeError => {
      try {
        parseBindings(t);
      } catch (e) {
        return e as ForgeError;
      }
      throw new Error(`expected an error from ${t}`);
    };
    expect(offsetOf(bad("x |"))).toBe(3);
    expect(offsetOf(bad("x | 1 = 2"))).toBe(4);
    expect(offsetOf(bad("x | y"))).toBe(5);
    expect(offsetOf(bad("x | y = 1, y = 2"))).toBe(11);
    expect(offsetOf(bad("x | pi = 3"))).toBe(4);
    expect(offsetOf(bad("x | y = 1,"))).toBe(10);
    expect(bad("x | y = ").code).toBe("E_COERCE");
    expect(bad("x | y = 1 | z = 2").code).toBe("E_COERCE");
    const many = Array.from({ length: 257 }, (_, i) => `v${i} = ${i}`).join(", ");
    expect(bad(`x | ${many}`).code).toBe("E_LIMIT_VALUE");
    expect(parseBindings(`x | ${many.slice(0, many.lastIndexOf(","))}`).bindings).toHaveLength(256);
  });

  test("a | in a plain expression is refused (sym:parse and fromText take no bindings)", () => {
    expect(offsetOf(fail("x | y = 1"))).toBe(2);
  });
});

describe("the printer", () => {
  test("a text is stable: printing the reading of a printed text gives the same text", () => {
    for (const t of [
      "x^2+3*x",
      "-(a+b)*c",
      "a-b*c^-2",
      "2[m]*x^(1/2)+1/2",
      "f(a,g(b))=sin(x)^2",
      "-x*y+z",
    ]) {
      const once = canon(t);
      expect(canon(once)).toBe(once);
    }
  });

  test("a num is written by the language's float rule and reads back as a num", () => {
    for (const [t, p] of [
      ["4.0", "4.0"],
      ["1e21", "1e+21"],
      ["0.1", "0.1"],
      ["100.0", "100.0"],
      ["1e-7", "1e-7"],
    ] as const) {
      expect(canon(t)).toBe(p);
      expect(parsePayload(p).root).toMatchObject({ t: "val", v: { tag: "num" } });
    }
  });

  test("a cut text ends in ... and stays within max", () => {
    const p = parsePayload(Array.from({ length: 200 }, (_, i) => `v${i}`).join("+"));
    const cut = symText(p, 50);
    expect(cut.length).toBe(50);
    expect(cut.endsWith("...")).toBe(true);
    expect(symText(p, 1_000_000).endsWith("v99")).toBe(true);
  });

  test("a lambda root and a rebuilt tree print without error (the shapes M4.2 adds)", () => {
    const env = makeEnv(defaultOps(), { nodeCap: MAX_NODES });
    const body = parse("x^2+y", env);
    const l = mkLambda(env, ["x", "y"], body);
    expect(printNode(defaultOps(), l)).toBe("(x,y)->y+x^2");
    expect(() => mkLambda(env, ["x", "x"], body)).toThrow(/repeated/);
    expect(() => mkLambda(env, ["pi"], body)).toThrow(ForgeError);
    expect(equalNodes(defaultOps(), body, parse("x^2+y", env))).toBe(true);
  });
});
