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
 * The functions of numbers in an expression (`kernel/valuefns.ts`): against values worked out with exact fractions by
 * another program (Python 3.12, `fractions` and `math`; valuefns-reference.json), then the cases that have no such value:
 * what stays as written, `if`, the comparisons, the names an environment takes, and the errors.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const ev = (e: string, env = "{ } >record"): Promise<string> => r.text(`sym"${e}" ${env} sym:eval`);
/** The decimals of an expression, as text. */
const near = async (e: string): Promise<string> =>
  (await r.text(`"${e}" "" algebra:approximate`)).replace(/^str:/, "");
const failure = async (src: string) => (await r.fail(src)).error;

describe("functions of numbers", () => {
  test("400 random cases agree with exact fractions", async () => {
    const cases = JSON.parse(
      readFileSync(new URL("./valuefns-reference.json", import.meta.url), "utf8"),
    ) as [string, string][];
    expect(cases).toHaveLength(400);
    const plain = (s: string): string => (s.startsWith("num:") ? `num:${Number(s.slice(4))}` : s);
    for (const [e, want] of cases) expect(plain(await ev(e)), e).toBe(plain(want));
  });

  test("a decimal is read as it is written", async () => {
    expect(await near("round(2.675, 2)")).toBe("2.68");
    expect(await near("mod(0.3, 0.1)")).toBe("0.0");
    expect(await ev("0.1==1/10")).toBe("int:1");
  });

  test("a number that is not decided yet waits for the decimals", async () => {
    expect(await ev("floor(pi)")).toBe("sym:floor(pi)");
    expect(await near("floor(pi)")).toBe("3.0");
    expect(await ev("root(2,3)")).toBe("sym:root(2,3)");
    expect(await near("root(2,3)")).toBe("1.2599210498948732");
    expect(await near("root(32.0,5)")).toBe("2.0");
    for (const e of ["floor(x)", "max(x,2)", "floor(2[m])", "factorial(1/2)"])
      expect(await ev(e), e).toBe(`sym:${e}`);
  });

  test("the common logarithms are exact, or as near as a double can be", async () => {
    expect(await ev("log10(1/1000)")).toBe("int:-3");
    expect(await ev("log2(1024)")).toBe("int:10");
    expect(await near("log10(1000.0)")).toBe("3.0");
    expect(await near("log10(2)")).toBe(String(Math.log10(2)));
    expect(await near("log10(-100)")).toMatch(/^2\.0\+1\.36437635384184\d*\*i$/);
  });

  test("the parts of a complex number", async () => {
    expect(await ev("re(3+4*i)")).toBe("int:3");
    expect(await ev("im(3+4*i)")).toBe("int:4");
    expect(await ev("conj(3+4*i)")).toBe("cplx:3-4i");
    expect(await near("arg(1+i)")).toBe(String(Math.PI / 4));
  });

  test("a fractional power of a negative number is its principal value, or says what to do", async () => {
    expect(await near("(-8)^(1/3)")).toMatch(/^1\.0\d*\+1\.73205080756887\d*\*i$/);
    const off = { "math.complex": false };
    const { error } = await r.fail('"(-8)^(1/3)" "" algebra:approximate', off);
    expect(error.code).toBe("E_RANGE");
    expect(error.message).toContain("root(x, 3)");
    expect(await ev("root(-8,3)")).toBe("int:-2");
  });

  test("a factorial binds tighter than a power and a sign", async () => {
    expect(await ev("2^3!")).toBe("int:64");
    expect(await ev("-3!")).toBe("int:-6");
    expect(await ev("(1+2)!/2")).toBe("int:3");
    expect(await ev("3!!")).toBe("int:720");
  });
});

describe("if and the comparisons", () => {
  const x = (v: string): string => `{ { "x" ${v} } } >record`;

  test("only the branch taken is evaluated", async () => {
    expect(await ev("if(x>0,1/x,0)", x("0"))).toBe("int:0");
    expect(await ev("if(x>0,1/x,0)", x("4"))).toBe("rat:1/4");
    expect(await ev("if(x,1,2)", x("0.0"))).toBe("int:2");
  });

  test("a condition that is open keeps both branches, one without a value as it is written", async () => {
    expect(await ev("if(y>0,ln(0),x+1)", x("2"))).toBe("sym:if(y>0,ln(0),3)");
    expect(await near("if(pi>4, ln(0), 7)")).toBe("7.0");
  });

  test("nested without end is a limit, not a crash", async () => {
    const text = `${"if(1,".repeat(120)}1${",0)".repeat(120)}`;
    expect((await failure(`"${text}" sym:parse { } >record sym:eval`)).code).toBe("E_LIMIT_STEPS");
  });

  test("they print as they are read, with the brackets they need", async () => {
    for (const e of ["2*(a<b)", "2+(a<=b)", "(a<b)<>c", "a>b=c", "f(a>=b,c==2)", "(a<b)^2"])
      expect(await r.text(`sym"${e}" sym:>str sym:parse sym:>str`), e).toBe(`str:${e}`);
    expect(await r.text('sym"2*(a<b)" 40 sym:layout "" join')).toBe("str:2·(a < b)");
  });

  test("two in a row, != and a lone = inside a call are refused with what to write", async () => {
    expect((await failure('"a<b<c" sym:parse')).message).toContain("two numbers at a time");
    expect((await failure('"x!=3" sym:parse')).message).toContain("<>");
    expect((await failure('"f(x=1)" sym:parse')).message).toContain("==");
  });

  test("a binding may hold a comparison", async () => {
    expect(await r.text('"x" "x=if(2>=1, if(3==3, 7, 8), 9)" algebra:eval')).toBe("str:7");
  });
});

describe("names and errors", () => {
  test("the real part of a number that is complex without an i in it is not the number", async () => {
    const approx = { "math.mode": "approx" };
    for (const e of ["sqrt(-2)", "(-2)^(1/3)", "ln(-2)"]) {
      expect((await failure(`sym"${e}" math:re`)).code, e).toBe("E_RANGE");
      expect(await r.text(`sym"${e}" math:im`, approx), e).toMatch(/^num:[1-3]\./);
    }
    expect(await r.text('sym"sqrt(2)" math:re')).toBe("sym:sqrt(2)");
  });

  test("a function of the environment wins, but not over a comparison", async () => {
    const mine = '{ } >record "max" { "u" "v" } sym"u*v" sym:define';
    expect(await ev("max(3,4)", mine)).toBe("int:12");
    const { error } = await r.fail('{ } >record "lt" { "u" } sym"u" sym:define');
    expect(error).toMatchObject({ code: "E_COERCE", detail: { reason: "reserved" } });
  });

  test("what has no value says so", async () => {
    const codes: Record<string, string> = {
      "min()": "E_COERCE",
      "round(1,2,3)": "E_COERCE",
      "round(1,1/2)": "E_RANGE",
      "mod(5,0)": "E_DIV_ZERO",
      "factorial(-1)": "E_RANGE",
      "factorial(5001)": "E_RANGE",
      "binomial(1/2,1)": "E_RANGE",
      "root(-16,4)": "E_RANGE",
      "root(5,0)": "E_RANGE",
      "log10(0)": "E_RANGE",
    };
    for (const [e, code] of Object.entries(codes))
      expect((await failure(`"${e}" sym:parse { } >record sym:eval`)).code, e).toBe(code);
  });
});
