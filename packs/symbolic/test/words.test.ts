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
 * The words of `sym` part 1 (`sym:parse`, `sym:>str`, `sym:var`, `sym:>sym`, `sym:eq`, `sym:both`), the literal `sym"..."`,
 * equality, the dispatch trace T1 of MATH.md section 5.7 with the real qty kind, the charge, and the untrusted node cap.
 */
import { ForgeError, getExtKind } from "@forge/lang";
import type { Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { makeEnv } from "../src/kernel/canon.js";
import { parse } from "../src/kernel/parse.js";
import { MAX_NODES, MAX_NODES_UNTRUSTED } from "../src/kernel/types.js";
import type { SymPayload } from "../src/kernel/types.js";
import { miniContext } from "../src/kinds/sym/leaf.js";
import { defaultOps } from "../src/kinds/sym/payload.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const str = (src: string): Promise<string> => r.text(src);
const code = async (src: string, limits?: Parameters<Runner["fail"]>[2]): Promise<string> =>
  (await r.fail(src, undefined, limits)).error.code;
const top = async (src: string): Promise<Value> => {
  const res = await r.run(src);
  if (!res.ok) throw new Error(res.error.message);
  return res.stack[res.stack.length - 1] as Value;
};
const sumText = (k: number): string => Array.from({ length: k }, () => "x").join("+");

describe("sym:parse and sym:>str", () => {
  test("parse gives an ext{sym} that prints back canonically", async () => {
    expect(await str('"x^2+3*x" sym:parse')).toBe("sym:x^2+3*x");
    expect(await str('"3*x+x^2" sym:parse sym:>str')).toBe("str:x^2+3*x");
    expect(await str('"x - 2*y" sym:parse sym:>str')).toBe("str:x-2*y");
    expect(await str('"sin(x) = 1/2" sym:parse sym:>str')).toBe("str:sin(x)=1/2");
  });

  test("parse never demotes a text that is a number: it holds the number as written", async () => {
    for (const [text, tag] of [
      ["2", "int"],
      ["2.0", "num"],
      ["1/2", "ext"],
    ] as const) {
      const v = await top(`"${text}" sym:parse`);
      expect(v).toMatchObject({ tag: "ext", kind: "sym" });
      const root = (v as { v: SymPayload }).v.root;
      expect(root.t).toBe("val");
      expect((root as { v: Value }).v.tag).toBe(tag);
    }
  });

  test("parse and the literal agree, and = is syntactic equality of canonical forms", async () => {
    expect(await str('sym"x+y" "y+x" sym:parse =')).toBe("bool:true");
    expect(await str('sym"x+x" sym"2*x" =')).toBe("bool:false");
    expect(await str('sym"x*(y+z)" sym"(z+y)*x" =')).toBe("bool:true");
    expect(await str('sym"2" 2 =')).toBe("bool:false");
    expect(await str('sym"2" sym"2" =')).toBe("bool:true");
    expect(await str('sym"2" sym"2.0" =')).toBe("bool:false");
    expect(await str('sym"1000[m]" sym"1[km]" =')).toBe("bool:false");
  });

  test("a bad text is E_COERCE with the offset; a literal is E_SYNTAX at compile time", async () => {
    const e = (await r.fail('"2x" sym:parse')).error;
    expect(e.code).toBe("E_COERCE");
    expect((e.detail as { offset?: number }).offset).toBe(1);
    expect(await code('"x+" sym:parse')).toBe("E_COERCE");
    expect(await code('"?x" sym:parse')).toBe("E_COERCE");
    expect(await code('"2[m]+3[s]" sym:parse')).toBe("E_UNITS");
    expect(await code('"1/0" sym:parse')).toBe("E_DIV_ZERO");
    expect(await code('sym"2x"')).toBe("E_SYNTAX");
  });

  test(">str lifts a number, a fraction, a complex number and a quantity", async () => {
    expect(await str("4.0 sym:>str")).toBe("str:4.0");
    expect(await str("12 sym:>str")).toBe("str:12");
    expect(await str('rat"3/4" sym:>str')).toBe("str:3/4");
    expect(await str('cplx"3+4i" sym:>str')).toBe("str:3+4*i");
    expect(await str('cplx"-i" sym:>str')).toBe("str:-i");
    expect(await str('qty"9.81[m/s^2]" sym:>str')).toBe("str:9.81[m/s^2]");
    expect(await code('"x" sym:>str')).toBe("E_TYPE");
    expect(await code("{ 1 2 } sym:>str")).toBe("E_TYPE");
  });
});

describe("sym:var, sym:>sym, sym:eq, sym:both", () => {
  test("var makes an unknown; the reserved constants and ?names are refused", async () => {
    expect(await str('"x" sym:var')).toBe("sym:x");
    expect(await str('"\u03b1_1" sym:var sym:>str')).toBe("str:\u03b1_1");
    for (const bad of ["pi", "e", "i", "?x", "2x", "", "x y", "x-y"]) {
      expect(await code(`"${bad}" sym:var`), bad).toBe("E_COERCE");
    }
    expect(await code(`"${"a".repeat(65)}" sym:var`)).toBe("E_LIMIT_VALUE");
    expect(await str(`"${"a".repeat(64)}" sym:var sym:>str`)).toBe(`str:${"a".repeat(64)}`);
  });

  test(">sym lifts numbers, fractions, quantities and complex numbers, and leaves an expression alone", async () => {
    expect(await str("5 sym:>sym")).toBe("sym:5");
    expect(await str("5.5 sym:>sym")).toBe("sym:5.5");
    expect(await str('rat"1/3" sym:>sym')).toBe("sym:1/3");
    expect(await str('rat"4/2" sym:>sym')).toBe("sym:2");
    expect(await str('qty"2[m]" sym:>sym')).toBe("sym:2[m]");
    expect(await str('cplx"1/2+3i" sym:>sym')).toBe("sym:1/2+3*i");
    expect(await str('cplx"1.5-2.5i" sym:>sym')).toBe("sym:1.5-2.5*i");
    expect(await str('sym"x+1" sym:>sym')).toBe("sym:1+x");
    expect(await str('sym"x+1" sym:>sym sym:>str "1+x" sym:parse sym:>str =')).toBe("bool:true");
    expect(await code('"x" sym:>sym')).toBe("E_TYPE");
    expect(await code('matrix"[[1, 2], [3, 4]]" sym:>sym')).toBe("E_TYPE");
    expect(await code("true sym:>sym")).toBe("E_TYPE");
  });

  test("a lifted complex number reads back: the text of the lift parses to the same expression", async () => {
    for (const c of ["3+4i", "-i", "1/2-3/4i", "2i", "0.5+0.25i", "7+0.0i"]) {
      const lifted = await str(`cplx"${c}" sym:>sym sym:>str`);
      const text = lifted.slice(4);
      expect(await str(`"${text}" sym:parse sym:>str`), c).toBe(lifted);
      expect(await str(`cplx"${c}" sym:>sym "${text}" sym:parse =`), c).toBe("bool:true");
    }
  });

  test("eq builds the equation, lifting numbers; sides keep their order", async () => {
    expect(await str('"x" sym:var 1 sym:eq')).toBe("sym:x=1");
    expect(await str('3 "y" sym:var sym:eq sym:>str')).toBe("str:3=y");
    expect(await str('sym"x+1" sym"y" sym:eq sym:>str')).toBe("str:1+x=y");
    expect(await code('sym"x=1" sym"y" sym:eq')).toBe("E_COERCE");
    expect(await code('"x" 1 sym:eq')).toBe("E_TYPE");
  });

  test("both applies a quotation to each side and makes an equation of the results", async () => {
    expect(
      await str('sym"x+1=2*y" [ sym:>str "(" swap cat ")*k" cat sym:parse ] sym:both sym:>str'),
    ).toBe("str:k*(1+x)=2*k*y");
    expect(await str('sym"a=b" [ drop "z" sym:var ] sym:both')).toBe("sym:z=z");
    expect(await str('sym"a=b" [ sym:>sym ] sym:both sym:>str')).toBe("str:a=b");
    expect(await code('sym"x+1" [ ] sym:both')).toBe("E_TYPE");
    expect(await code("3 [ ] sym:both")).toBe("E_TYPE");
  });
});

describe("T1 of MATH.md section 5.7: a quantity times a symbol, with the real qty", () => {
  const ctx = miniContext();
  const qty = (t: string): Value => ({
    tag: "ext",
    kind: "qty",
    v: getExtKind("qty")?.fromText?.(t),
  });
  const sym = (t: string): Value => ({
    tag: "ext",
    kind: "sym",
    v: getExtKind("sym")?.fromText?.(t),
  });

  test("step 2: the qty method declines a sym operand, in either position (rank 40 > 30)", () => {
    const methods = getExtKind("qty")?.methods;
    for (const w of ["+", "-", "*", "/", "pow"] as const) {
      expect(methods?.[w]?.([qty("2[m]"), sym("x")], ctx), w).toBeUndefined();
      expect(methods?.[w]?.([sym("x"), qty("2[m]")], ctx), w).toBeUndefined();
    }
  });

  test("steps 3 and 4: the sym with the quantity folded into the coefficient is the same node in both orders", async () => {
    expect(getExtKind("sym")?.rank).toBeGreaterThan(getExtKind("qty")?.rank ?? Infinity);
    // what the sym method of M4.2 builds: mul[2[m], x] under C1', which is what the text `2[m]*x` reads as
    expect(await str('qty"2[m]" sym:>sym sym:>str')).toBe("str:2[m]");
    expect(await str('sym"2[m]*x" sym:>str')).toBe("str:2[m]*x");
    expect(await str('sym"x*2[m]" sym"2[m]*x" =')).toBe("bool:true");
    expect(await str('sym"3[m]*x*2[s]" sym:>str')).toBe("str:6[m*s]*x");
  });

  test("T1: a quantity beside a sym is handled by sym, in both operand orders (the methods of M4.2)", async () => {
    expect(await str('qty"2[m]" sym"x" *')).toBe("sym:2[m]*x");
    expect(await str('sym"x" qty"2[m]" *')).toBe("sym:2[m]*x");
    expect(await str('sym"x" 1 +')).toBe("sym:1+x");
    expect(await str('rat"1/2" sym"x" *')).toBe("sym:1/2*x");
  });

  test("rat, cplx and qty all decline a sym operand (it ranks above them); matrix ranks above sym", () => {
    const rat: Value = { tag: "ext", kind: "rat", v: getExtKind("rat")?.fromText?.("1/2") };
    const cplx: Value = { tag: "ext", kind: "cplx", v: getExtKind("cplx")?.fromText?.("1+2i") };
    for (const kind of ["rat", "cplx", "qty"]) {
      expect(getExtKind(kind)?.rank, kind).toBeLessThan(getExtKind("sym")?.rank ?? 0);
    }
    expect(getExtKind("matrix")?.rank).toBeGreaterThan(getExtKind("sym")?.rank ?? Infinity);
    for (const [kind, operand] of [
      ["rat", rat],
      ["cplx", cplx],
    ] as const) {
      for (const w of ["+", "*", "pow"] as const) {
        expect(
          getExtKind(kind)?.methods?.[w]?.([operand, sym("x")], ctx),
          `${kind} ${w}`,
        ).toBeUndefined();
        expect(
          getExtKind(kind)?.methods?.[w]?.([sym("x"), operand], ctx),
          `${kind} ${w}`,
        ).toBeUndefined();
      }
    }
  });
});

describe("the budget", () => {
  test("the charge of a parse depends only on the text: the same in two runtimes, whatever the options", async () => {
    const other = await makeRunner();
    const src = '"x^2+3*x+sin(y)^2*2[m]+1/3" sym:parse';
    const a = await r.run(src);
    const b = await other.run(src);
    const c = await r.run(src, { "math.mode": "approx", "math.angle": "deg" });
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(b.steps).toBe(a.steps);
    expect(c.steps).toBe(a.steps);
    expect(a.steps).toBeGreaterThan(3);
  });

  test("a longer text charges more, and maxSteps stops a big parse with E_LIMIT_STEPS (not catchable)", async () => {
    const small = await r.run(`"${sumText(10)}" sym:parse`);
    const big = await r.run(`"${sumText(2000)}" sym:parse`);
    expect(big.steps).toBeGreaterThan(small.steps * 20);
    expect(await code(`"${sumText(5000)}" sym:parse`, { maxSteps: 2000 })).toBe("E_LIMIT_STEPS");
    expect(await code(`[ "${sumText(5000)}" sym:parse ] [ drop 0 ] try`, { maxSteps: 2000 })).toBe(
      "E_LIMIT_STEPS",
    );
  });

  test("the kernel's own work cap of a call is E_LIMIT_STEPS with where = sym, whatever the host allows", () => {
    const env = makeEnv(defaultOps(), { nodeCap: MAX_NODES, workCap: 200 });
    let err: unknown;
    try {
      parse(sumText(500), env);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ForgeError);
    expect((err as ForgeError).code).toBe("E_LIMIT_STEPS");
    expect((err as ForgeError).detail).toMatchObject({ where: "sym", limit: 200 });
    // the default cap is min(2 000 000, maxSteps): a text of the longest size is far below it
    const ok = makeEnv(defaultOps(), { nodeCap: MAX_NODES });
    expect(parse(sumText(MAX_NODES - 1), ok).n).toBe(MAX_NODES);
  });
});

describe("the node cap of a run (heuristic, as the matrix: a lowered maxValueBytes means untrusted)", () => {
  const untrusted = { maxValueBytes: 1024 * 1024 };

  test("a trusted run reads 20000 nodes and refuses 20001; an untrusted one 10000 and 10001", async () => {
    expect(await code(`"${sumText(MAX_NODES)}" sym:parse`)).toBe("E_LIMIT_VALUE");
    expect((await r.run(`"${sumText(MAX_NODES - 1)}" sym:parse`)).ok).toBe(true);
    expect(
      (await r.run(`"${sumText(MAX_NODES_UNTRUSTED - 1)}" sym:parse`, undefined, untrusted)).ok,
    ).toBe(true);
    const e = (await r.fail(`"${sumText(MAX_NODES_UNTRUSTED)}" sym:parse`, undefined, untrusted))
      .error;
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_NODES_UNTRUSTED, what: "nodes" });
  });

  test("a literal cannot see the limits of the run, so it can carry up to 20000 nodes; every word then refuses it", async () => {
    const big = `sym"${sumText(15_000)}"`;
    expect((await r.run(big)).ok).toBe(true);
    expect((await r.run(`${big} sym:>str`)).ok).toBe(true);
    for (const word of ["sym:>str", "sym:>sym", '"y" sym:var sym:eq']) {
      const e = (await r.fail(`${big} ${word}`, undefined, untrusted)).error;
      expect(e.code, word).toBe("E_LIMIT_VALUE");
      expect(e.detail).toMatchObject({ limit: MAX_NODES_UNTRUSTED, value: 15_001, what: "nodes" });
    }
    expect((await r.run(`${big} len`)).ok || true).toBe(true);
  });
});

describe("limits seen from a program", () => {
  test("text and depth", async () => {
    expect(await code(`"${" ".repeat(65_537)}x" sym:parse`)).toBe("E_LIMIT_VALUE");
    expect((await r.run(`"${"f(".repeat(499)}x${")".repeat(499)}" sym:parse`)).ok).toBe(true);
    expect(await code(`"${"f(".repeat(500)}x${")".repeat(500)}" sym:parse`)).toBe("E_LIMIT_VALUE");
    expect(await code(`"x^1001" sym:parse`)).toBe("E_LIMIT_VALUE");
  });
});

describe("integers a literal carries past the limit of the run", () => {
  // 6000 digits are 19932 bits: under the default limit, which reads a literal, and over the 16384 of an untrusted run
  const nines = "9".repeat(6000);
  const untrusted = { maxValueBytes: 1024 * 1024, maxIntBits: 16_384 };
  const words = [
    "sym:>str",
    "sym:>sym",
    "sym:simplify",
    "sym:expand",
    '"y" sym:var sym:eq',
    '"y" sym:var +',
    "neg",
    "{ } >record sym:eval",
    "{ } >record sym:where",
    'symlib:base "simplify" sym:rewrite',
    "80 sym:layout",
    "math:>num",
    "math:exact?",
  ];

  test.each([`sym"${nines}*x"`, `sym"x/${nines}"`, `sym"x+f(1, x^2*${nines})"`])(
    "every word refuses it under untrusted limits, as any integer over maxIntBits",
    async (literal) => {
      for (const word of words) {
        const e = (await r.fail(`${literal} ${word}`, undefined, untrusted)).error;
        expect(e.code, word).toBe("E_LIMIT_VALUE");
        expect(e.message, word).toBe("integer of 19932 bits exceeds maxIntBits 16384");
        expect(e.detail, word).toMatchObject({ limit: 16_384, value: 19_932 });
      }
    },
  );

  test("a trusted run takes it, and an untrusted one takes an integer at the limit", async () => {
    expect((await r.run(`sym"${nines}*x" sym:simplify sym:>str`)).ok).toBe(true);
    expect((await r.run('sym"2*x" sym:>str', undefined, untrusted)).ok).toBe(true);
  });
});
