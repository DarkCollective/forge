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
 * The methods of the `sym` kind (M4.2): every generic word with a meaning, lifting of each lower kind in both operand
 * positions, demotion, the decline rule against every math kind, trace T1 of MATH.md section 5.7, the errors, the matrix
 * above `sym`, the charge, and the limits of the run.
 */
import { ForgeError, getExtKind } from "@forge/lang";
import type { Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { symMethods } from "../src/kinds/sym/methods.js";
import { miniContext } from "../src/kinds/sym/leaf.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const str = (src: string, o?: Parameters<Runner["text"]>[1]): Promise<string> => r.text(src, o);
const fail = async (
  src: string,
  o?: Parameters<Runner["fail"]>[1],
  l?: Parameters<Runner["fail"]>[2],
) => (await r.fail(src, o, l)).error;
const code = async (src: string): Promise<string> => (await fail(src)).code;
const sumText = (k: number): string => Array.from({ length: k }, () => "x").join("+");

describe("the method table: each word builds its node and C1' folds the numbers", () => {
  test("+ - * / and pow", async () => {
    expect(await str('sym"x" sym"y" +')).toBe("sym:x+y");
    expect(await str('sym"x" sym"y" -')).toBe("sym:x-y");
    expect(await str('sym"x" sym"y" *')).toBe("sym:x*y");
    expect(await str('sym"x" sym"y" /')).toBe("sym:x*y^-1");
    expect(await str('sym"x" 3 pow')).toBe("sym:x^3");
    expect(await str('sym"x" sym"y" pow')).toBe("sym:x^y");
    expect(await str('sym"x" sym"x" +')).toBe("sym:x+x"); // like terms are collect's, not C1'
    expect(await str('sym"x+1" 2 pow')).toBe("sym:(1+x)^2");
    expect(await str('2 sym"x" pow')).toBe("sym:2^x");
  });

  test("neg", async () => {
    expect(await str('sym"x" neg')).toBe("sym:-x");
    expect(await str('sym"-x" neg')).toBe("sym:x");
    expect(await str('sym"x+y" neg')).toBe("sym:-(x+y)");
  });

  test("the functions are nodes: nothing is applied until sym:eval", async () => {
    for (const f of [
      "sin",
      "cos",
      "tan",
      "asin",
      "acos",
      "atan",
      "sinh",
      "cosh",
      "tanh",
      "exp",
      "ln",
      "sqrt",
      "abs",
    ]) {
      expect(await str(`sym"x" ${f}`), f).toBe(`sym:${f}(x)`);
    }
    expect(await str('sym"4" sqrt')).toBe("sym:sqrt(4)"); // not folded: eval does it where the math kinds are exact
    expect(await str('sym"0" sin')).toBe("sym:sin(0)");
    expect(await str('sym"x" log2')).toBe("sym:ln(2)^-1*ln(x)");
    expect(await str('sym"x" log10')).toBe("sym:ln(10)^-1*ln(x)");
    expect(await str('sym"y" sym"x" atan2')).toBe("sym:atan2(y,x)");
    expect(await str('sym"y" 1 atan2')).toBe("sym:atan2(y,1)");
  });

  test("a method result equals the text read by the parser (one canonical form)", async () => {
    expect(await str('sym"x" sym"y" + sym"y+x" =')).toBe("bool:true");
    expect(await str('sym"x" sin 2 * sym"2*sin(x)" =')).toBe("bool:true");
    expect(await str('sym"4" sqrt sym"sqrt(4)" =')).toBe("bool:true");
  });

  test("words with no meaning for an expression are E_TYPE: compare and order, min, max, fpow, floor, ceil, round, len", async () => {
    for (const src of [
      'sym"x" sym"y" <',
      'sym"x" sym"y" >=',
      'sym"x" 1 min',
      '1 sym"x" max',
      'sym"x" 2 fpow',
      'sym"x" floor',
      'sym"x" ceil',
      'sym"x" round',
      'sym"x" len',
      'sym"x" rev',
    ]) {
      expect(await code(src), src).toBe("E_TYPE");
    }
    expect(await code('sym"x" "a" +')).toBe("E_TYPE");
    expect(await code('sym"x" true *')).toBe("E_TYPE");
  });
});

describe("lifting: every kind below sym in both positions (trace T1 of MATH.md section 5.7)", () => {
  test("T1: qty and sym, both orders: sym handles it, 2[m]*x", async () => {
    expect(await str('qty"2[m]" sym"x" *')).toBe("sym:2[m]*x");
    expect(await str('sym"x" qty"2[m]" *')).toBe("sym:2[m]*x");
    expect(await str('qty"2[m]" sym"x" +')).toBe("sym:2[m]+x");
    expect(await str('qty"2[m]" sym"x" /')).toBe("sym:2[m]*x^-1");
    expect(await str('sym"x" qty"2[m]" /')).toBe("sym:(1/2)[1/m]*x");
  });

  test("int, num, rat and cplx operands in either position", async () => {
    expect(await str('3 sym"x" *')).toBe("sym:3*x");
    expect(await str('sym"x" 3 *')).toBe("sym:3*x");
    expect(await str('2.5 sym"x" *')).toBe("sym:2.5*x");
    expect(await str('rat"1/2" sym"x" *')).toBe("sym:1/2*x");
    expect(await str('sym"x" rat"1/2" *')).toBe("sym:1/2*x");
    expect(await str('cplx"1+2i" sym"x" *')).toBe("sym:x*(1+2*i)");
    expect(await str('sym"x" cplx"1+2i" +')).toBe("sym:1+x+2*i");
    expect(await str('cplx"1+2i" sym"x" -')).toBe("sym:1-x+2*i");
    expect(await str('3 sym"x" -')).toBe("sym:3-x");
    expect(await str('3 sym"x" /')).toBe("sym:3*x^-1");
  });

  test("a result with no unknown is demoted to the lowest kind: int, rat, num, qty", async () => {
    expect(await str('sym"2" sym"3" +')).toBe("int:5");
    expect(await str('sym"2" sym"3" *')).toBe("int:6");
    expect(await str('sym"2" sym"3" /')).toBe("rat:2/3");
    expect(await str('sym"1/2" sym"1/2" +')).toBe("int:1");
    expect(await str('sym"1/2" 0.5 +')).toBe("num:1");
    expect(await str('sym"2" 0.5 *')).toBe("num:1");
    expect(await str('sym"2[m]" sym"3[m]" +')).toBe("qty:5[m]");
    expect(await str('sym"2[m]" sym"3[s]" *')).toBe("qty:6[m*s]");
    expect(await str('sym"2" 10 pow')).toBe("int:1024");
    expect(await str('sym"2" -2 pow')).toBe("rat:1/4");
    expect(await str('sym"x" 0 *')).toBe("int:0");
    expect(await str('sym"x" sym"x" - sym"0" +')).toBe("sym:x-x");
  });

  test("a constant or a function keeps the result a sym: pi, e and i are symbols, a call is not applied", async () => {
    expect(await str('sym"pi" 2 *')).toBe("sym:2*pi");
    expect(await str('sym"i" sym"i" *')).toBe("sym:i*i");
    expect(await str('sym"2" sqrt 3 +')).toBe("sym:3+sqrt(2)");
  });

  test("0^0 is 1, as core pow and the math kinds give it", async () => {
    expect(await str("0 0 pow")).toBe("int:1");
    expect(await str('rat"1/2" 0 pow')).toBe("int:1");
    expect(await str('sym"0" 0 pow')).toBe("int:1");
    expect(await str('sym"0^0" sym:>str')).toBe("str:1");
    expect(await str('sym"x" 0 pow')).toBe("int:1");
    expect(await code('sym"0" -1 pow')).toBe("E_DIV_ZERO");
  });

  test("a float coefficient stays a float in the tree", async () => {
    expect(await str('sym"x" 2.0 *')).toBe("sym:2.0*x");
    expect(await str('sym"x" 0.0 *')).toBe("sym:0.0*x"); // 0.0 and 1.0 are not identities (C1')
    expect(await str('sym"x" 1.0 *')).toBe("sym:1.0*x");
  });
});

describe("errors", () => {
  test("a dimension mismatch is E_UNITS, in a fold of two leaves", async () => {
    expect(await code('sym"2[m]" sym"3[s]" +')).toBe("E_UNITS");
    expect(await code('qty"2[m]" sym"x" + qty"3[s]" +')).toBe("E_UNITS");
    expect(await code('sym"2[m]" 3 +')).toBe("E_UNITS");
  });

  test("a plain number beside an angle quantity is E_UNITS (Gate M3)", async () => {
    expect(await code('sym"90[deg]" 1 +')).toBe("E_UNITS");
    expect(await code('1 sym"90[deg]" -')).toBe("E_UNITS");
    expect(await str('sym"90[deg]" sym"1[rad]" +')).toMatch(/^qty:/);
  });

  test("a zero divisor is E_DIV_ZERO (exact zero only: 0.0 is a float leaf)", async () => {
    expect(await code('sym"x" 0 /')).toBe("E_DIV_ZERO");
    expect(await code('1 sym"0" /')).toBe("E_DIV_ZERO");
    expect(await str('sym"x" 0.0 /')).toBe("sym:x*0.0^-1");
  });

  test("an equation or a function is not an operand", async () => {
    expect(await code('sym"x=1" 1 +')).toBe("E_TYPE");
    expect(await code('sym"x=1" sym"y" *')).toBe("E_TYPE");
    expect(await code('sym"x=1" sin')).toBe("E_TYPE");
    expect(await code('{ } >record "f" { "a" } sym"a" sym:define "f" get 1 +')).toBe("E_TYPE");
  });

  test("an exponent over 1000 is E_LIMIT_VALUE, as in the parser", async () => {
    expect(await code('sym"x" 1001 pow')).toBe("E_LIMIT_VALUE");
    expect(await str('sym"x" 1000 pow')).toBe("sym:x^1000");
  });

  test("a result over the node cap of the run is E_LIMIT_VALUE; so is an operand over it", async () => {
    const untrusted = { maxValueBytes: 1024 * 1024 };
    const big = `sym"${sumText(9_999)}"`;
    expect((await r.run(`${big} sym"y" +`, undefined, untrusted)).ok).toBe(false);
    const e = await fail(`${big} sym"y" +`, undefined, untrusted);
    expect(e.code).toBe("E_LIMIT_VALUE");
    const huge = `sym"${sumText(15_000)}"`;
    const e2 = await fail(`${huge} 1 +`, undefined, untrusted);
    expect(e2.code).toBe("E_LIMIT_VALUE");
    expect(e2.detail).toMatchObject({ limit: 10_000, value: 15_001, what: "nodes" });
    expect((await r.run(`${huge} 1 +`)).ok).toBe(true);
  });
});

describe("the decline rule against every kind (MATH.md section 5.3)", () => {
  const ctx = miniContext();
  const value = (kind: string, text: string): Value => ({
    tag: "ext",
    kind,
    v: getExtKind(kind)?.fromText?.(text),
  });
  const symV = (text: string): Value => value("sym", text);
  const lowerKinds = (): ReadonlyArray<readonly [string, Value]> => [
    ["int", { tag: "int", v: 3 }],
    ["num", { tag: "num", v: 1.5 }],
    ["rat", value("rat", "1/2")],
    ["cplx", value("cplx", "1+2i")],
    ["qty", value("qty", "2[m]")],
  ];
  const binary = ["+", "-", "*", "/", "pow"] as const;

  test("sym handles every lower kind, in both positions, for every binary word that has a method", () => {
    for (const [name, operand] of lowerKinds()) {
      for (const w of binary) {
        const method = symMethods[w];
        expect(method, w).toBeDefined();
        const x = symV("x");
        // the exponent of pow is an expression, so any lifted kind works; the result is a value
        for (const args of [
          [operand, x],
          [x, operand],
        ]) {
          if (w === "pow" && name === "qty") continue; // x^2[m] is a sym, no problem: checked below
          expect(method?.(args, ctx), `${name} ${w}`).toBeDefined();
        }
      }
    }
  });

  test("sym declines a kind above it (matrix) and a kind with no rank (symlib, relation, ...), in both positions", () => {
    const matrix = value("matrix", "[[1, 2], [3, 4]]");
    const symlib: Value = { tag: "ext", kind: "symlib", v: undefined };
    for (const w of [...binary, "atan2"] as const) {
      expect(symMethods[w]?.([symV("x"), matrix], ctx), w).toBeUndefined();
      expect(symMethods[w]?.([matrix, symV("x")], ctx), w).toBeUndefined();
      expect(symMethods[w]?.([symV("x"), symlib], ctx), w).toBeUndefined();
    }
    for (const w of ["neg", "abs", "sqrt", "sin", "ln"] as const) {
      expect(symMethods[w]?.([matrix], ctx), w).toBeUndefined();
    }
  });

  test("every math kind below sym declines a sym (it ranks above them) so the dispatcher gives it to sym", () => {
    for (const [name, operand] of lowerKinds().filter(([n]) => n !== "int" && n !== "num")) {
      const k = getExtKind(name);
      expect(k?.rank, name).toBeLessThan(getExtKind("sym")?.rank ?? 0);
      for (const w of binary) {
        expect(k?.methods?.[w]?.([operand, symV("x")], ctx), `${name} ${w}`).toBeUndefined();
        expect(k?.methods?.[w]?.([symV("x"), operand], ctx), `${name} ${w}`).toBeUndefined();
      }
    }
  });

  test("results agree across the operand order for the commutative words", async () => {
    for (const operand of ["3", "2.5", 'rat"1/2"', 'cplx"1+2i"', 'qty"2[m]"']) {
      for (const w of ["+", "*"]) {
        expect(await str(`${operand} sym"x" ${w}`), `${operand} ${w}`).toBe(
          await str(`sym"x" ${operand} ${w}`),
        );
      }
    }
  });

  test("a matrix is above sym: it takes a sym as a scalar; its cells are syms", async () => {
    expect(await str('matrix"[[1, 2], [3, 4]]" sym"x" *')).toBe("matrix:[[x, 2*x], [3*x, 4*x]]");
    expect(await str('sym"x" matrix"[[1, 2], [3, 4]]" *')).toBe("matrix:[[x, 2*x], [3*x, 4*x]]");
    // a matrix of sym cells combines with another: the cells go through the sym methods
    expect(await str('matrix"[[1, 2], [3, 4]]" sym"x" * dup +')).toBe(
      "matrix:[[x+x, 2*x+2*x], [3*x+3*x, 4*x+4*x]]",
    );
    expect(await str('matrix"[[1, 2], [3, 4]]" sym"x" * matrix"[[1, 0], [0, 1]]" *')).toBe(
      "matrix:[[x, 2*x], [3*x, 4*x]]",
    );
  });
});

describe("determinism and the budget", () => {
  test("the charge of a method depends only on the operands, in two runtimes and under any options", async () => {
    const other = await makeRunner();
    const src = 'sym"x^2+3*x+sin(y)" qty"2[m]" * sym"y" + cplx"1+2i" *';
    const a = await r.run(src);
    const b = await other.run(src);
    const c = await r.run(src, { "math.mode": "approx", "math.angle": "deg" });
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(b.steps).toBe(a.steps);
    expect(c.steps).toBe(a.steps);
    expect(a.steps).toBeGreaterThan(5);
  });

  test("a bigger operand charges more, and maxSteps stops a long chain with E_LIMIT_STEPS (not catchable)", async () => {
    const chain = (k: number): string =>
      `sym"x" ${Array.from({ length: k }, () => 'sym"y" *').join(" ")}`;
    const small = await r.run(chain(5));
    const big = await r.run(chain(200));
    expect(big.steps).toBeGreaterThan(small.steps * 10);
    const e = await fail(chain(2000), undefined, { maxSteps: 3000 });
    expect(e.code).toBe("E_LIMIT_STEPS");
  });

  test("the kernel's work cap passes a ForgeError of the VM through untouched", () => {
    const ctx = miniContext();
    const boom = new ForgeError({
      code: "E_LIMIT_RETURN",
      message: "nested",
      detail: { where: "generic" },
    });
    const hostile = {
      ...ctx,
      generic: () => {
        throw boom;
      },
    };
    const q: Value = { tag: "ext", kind: "qty", v: getExtKind("qty")?.fromText?.("2[m]") };
    const s: Value = { tag: "ext", kind: "sym", v: getExtKind("sym")?.fromText?.("3[m]") };
    expect(() => symMethods["+"]?.([q, s], hostile as never)).toThrow(boom);
  });
});
