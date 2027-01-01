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
 * `sym:eval`, `sym:where`, `sym:define` and the verbs `math:>num`, `math:exact?`, `math:re`, `math:im`, `math:conj`,
 * `math:arg` on a sym (M4.2): exact identities, where the math kinds are exact and where the node is kept, the options,
 * environments and lambdas, substitution, the numeric pass, and the limits (work cap, expansion depth, bindings).
 */
import { beforeAll, describe, expect, test } from "vitest";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

type Opts = Parameters<Runner["text"]>[1];
const str = (src: string, o?: Opts): Promise<string> => r.text(src, o);
const fail = async (src: string, o?: Opts, l?: Parameters<Runner["fail"]>[2]) =>
  (await r.fail(src, o, l)).error;
const code = async (src: string, o?: Opts): Promise<string> => (await fail(src, o)).code;
/** `sym:eval` of an expression text with an environment of the pairs. */
const ev = (e: string, env = "{ } >record", o?: Opts): Promise<string> =>
  str(`sym"${e}" ${env} sym:eval`, o);
const bind = (...pairs: string[]): string =>
  `{ ${pairs.map((p) => `{ ${p} }`).join(" ")} } >record`;

describe("sym:eval: exact where the math kinds are exact, the node kept where they are not", () => {
  test("the built-in functions of a number", async () => {
    const exact: Record<string, string> = {
      "sqrt(4)": "int:2",
      "sqrt(1/4)": "rat:1/2",
      "abs(-3)": "int:3",
      "abs(-3/2)": "rat:3/2",
      "sin(0)": "int:0",
      "cos(0)": "int:1",
      "tan(0)": "int:0",
      "exp(0)": "int:1",
      "ln(1)": "int:0",
      "sinh(0)": "int:0",
      "cosh(0)": "int:1",
      "tanh(0)": "int:0",
      "asin(0)": "int:0",
      "acos(1)": "int:0",
      "atan(0)": "int:0",
      "atan2(0,1)": "int:0",
    };
    for (const [e, want] of Object.entries(exact)) expect(await ev(e), e).toBe(want);
  });

  test("a function with no exact result keeps its node (sqrt(2) is the point of the pack)", async () => {
    for (const e of [
      "sqrt(2)",
      "ln(2)",
      "exp(1)",
      "sin(1)",
      "cos(1/2)",
      "asin(2)",
      "sqrt(-2)",
      "atan2(1,0)",
    ]) {
      expect(await ev(e), e).toBe(`sym:${e}`);
    }
    expect(await ev("sqrt(2)*sqrt(2)")).toBe("sym:sqrt(2)*sqrt(2)"); // no identity: that is simplify
    expect(await ev("sqrt(8)+sqrt(4)")).toBe("sym:2+sqrt(8)");
  });

  test("trigonometry at a rational multiple of pi is exact whatever math.angle says (pi names radians)", async () => {
    const exact: Record<string, string> = {
      "sin(pi/6)": "rat:1/2",
      "cos(pi/3)": "rat:1/2",
      "sin(pi/2)": "int:1",
      "cos(pi)": "int:-1",
      "sin(pi)": "int:0",
      "sin(7*pi/6)": "rat:-1/2",
      "cos(-pi/3)": "rat:1/2",
      "sin(-pi/2)": "int:-1",
      "tan(pi/4)": "int:1",
      "tan(3*pi/4)": "int:-1",
      "tan(pi)": "int:0",
    };
    for (const [e, want] of Object.entries(exact)) {
      expect(await ev(e), e).toBe(want);
      expect(await ev(e, undefined, { "math.angle": "deg" }), `${e} deg`).toBe(want);
      expect(await ev(e, undefined, { "math.mode": "approx" }), `${e} approx`).toBe(want);
    }
    expect(await ev("sin(pi/4)")).toBe("sym:sin(1/4*pi)"); // sqrt(2)/2 is not a rational: kept
    expect(await ev("sin(x*pi)")).toBe("sym:sin(pi*x)");
    expect(await ev("sin(0.5*pi)")).toBe("sym:sin(0.5*pi)"); // a float multiple is not exact
    expect(await fail('sym"tan(pi/2)" { } >record sym:eval')).toMatchObject({ code: "E_RANGE" });
  });

  test("the inverse functions give a multiple of pi at the known values (radians); degrees follow the math kinds", async () => {
    const exact: Record<string, string> = {
      "asin(1/2)": "sym:1/6*pi",
      "asin(-1/2)": "sym:-1/6*pi",
      "asin(1)": "sym:1/2*pi",
      "acos(1/2)": "sym:1/3*pi",
      "acos(0)": "sym:1/2*pi",
      "acos(-1/2)": "sym:2/3*pi",
      "acos(-1)": "sym:pi",
      "atan(1)": "sym:1/4*pi",
      "atan(-1)": "sym:-1/4*pi",
    };
    for (const [e, want] of Object.entries(exact)) expect(await ev(e), e).toBe(want);
    expect(await ev("asin(1/2)", undefined, { "math.angle": "deg" })).toBe("int:30");
    expect(await ev("acos(1/2)", undefined, { "math.angle": "deg" })).toBe("int:60");
    expect(await ev("asin(1/3)")).toBe("sym:asin(1/3)");
    expect(await ev("sin(asin(1/2))")).toBe("rat:1/2"); // sin(pi/6)
  });

  test("angle quantities are exact at the known angles (the unit names the angle)", async () => {
    expect(await ev("sin(30[deg])")).toBe("rat:1/2");
    expect(await ev("cos(60[deg])")).toBe("rat:1/2");
    expect(await ev("tan(45[deg])")).toBe("int:1");
    expect(await ev("sin(30[deg])", undefined, { "math.angle": "deg" })).toBe("rat:1/2");
    expect(await ev("sin(1[rad])")).toBe("sym:sin(1[rad])");
    expect(await code('sym"tan(90[deg])" { } >record sym:eval')).toBe("E_RANGE");
    expect(await code('sym"sin(2[m])" { } >record sym:eval')).toBe("E_UNITS");
  });

  test("math.angle grad: a right angle is 100", async () => {
    const GRAD = { "math.angle": "grad" };
    for (const [e, want] of [
      ["sin(100/3)", "rat:1/2"],
      ["cos(200)", "int:-1"],
      ["tan(50)", "int:1"],
      ["asin(1/2)", "rat:100/3"],
      ["acos(0)", "int:100"],
      ["atan(-1)", "int:-50"],
      ["atan2(1,-1)", "int:150"],
      ["sin(pi/6)", "rat:1/2"],
      ["sin(30[deg])", "rat:1/2"],
      ["sin(100.0)", "num:1"],
      ["acos(-1.0)", "num:200"],
    ] as const)
      expect(await ev(e, undefined, GRAD), e).toBe(want);
    expect(await str('sym"-pi" math:arg', GRAD)).toBe("int:200");
    expect(await str('sym"-2" math:arg', GRAD)).toBe("int:200");
  });

  test("math.angle deg makes a plain number argument degrees, as for the math kinds; math.mode approx makes a float", async () => {
    expect(await ev("sin(30)")).toBe("sym:sin(30)");
    expect(await ev("sin(30)", undefined, { "math.angle": "deg" })).toBe("rat:1/2");
    expect(await ev("sin(1)", undefined, { "math.mode": "approx" })).toBe("num:0.8414709848078965");
    expect(await ev("sqrt(2)+x", undefined, { "math.mode": "approx" })).toBe(
      "sym:1.4142135623730951+x",
    );
  });

  test("a float anywhere makes the numbers it meets floats; a float coefficient stays in the tree", async () => {
    expect(await ev("0.1+0.2")).toBe("num:0.30000000000000004");
    expect(await ev("2*0.5*x")).toBe("sym:1.0*x");
    expect(await ev("sin(0.5)+x")).toBe("sym:0.479425538604203+x");
    expect(await ev("2.0^3")).toBe("num:8");
    expect(await code('sym"1/0.0" { } >record sym:eval')).toBe("E_DIV_ZERO");
  });

  test("exact fractions and big powers fold with the rules of the math kinds", async () => {
    expect(await ev("1/3+1/6")).toBe("rat:1/2");
    expect(await ev("(2/3)^-2")).toBe("rat:9/4");
    expect(await ev("2^-3")).toBe("rat:1/8");
    expect(await ev("2^1000")).toMatch(/^int:1071508607186267/);
    expect(await ev("x^0")).toBe("int:1");
    expect(await ev("0^0")).toBe("int:1");
    expect(await ev("3[m]*2[s]")).toBe("qty:6[m*s]");
    expect(await code('"2[m]+3[s]" sym:parse { } >record sym:eval')).toBe("E_UNITS");
  });

  test("pi and e stay symbols; an unevaluated form is left alone", async () => {
    expect(await ev("2*pi+pi")).toBe("sym:pi+2*pi"); // no collect
    expect(await ev("e^2")).toBe("sym:e^2");
    expect(await ev("d(x^2,x)")).toBe("sym:d(x^2,x)");
    expect(await ev("f(2)")).toBe("sym:f(2)"); // an unknown function stays a call
  });

  test("complex numbers: i is a value, so exact complex arithmetic folds; with an unknown it expands as re + im*i", async () => {
    expect(await ev("i^2")).toBe("int:-1");
    expect(await ev("i^4")).toBe("int:1");
    expect(await ev("i^3")).toBe("cplx:-i");
    expect(await ev("1/i")).toBe("cplx:-i");
    expect(await ev("(1+i)*(1-i)")).toBe("int:2");
    expect(await ev("(1+i)*(1-i)*x")).toBe("sym:2*x");
    expect(await ev("(1+2*i)*x")).toBe("sym:x*(1+2*i)");
    expect(await ev("sqrt(-4)")).toBe("cplx:2i");
    expect(await ev("sqrt(-1)")).toBe("cplx:i");
    expect(await str('qty"(3+4i)[ohm]" sym"2" * { } >record sym:eval')).toBe("qty:(6+8i)[ohm]");
    expect(await code('sym"sqrt(-4)" { } >record sym:eval', { "math.complex": false })).toBe(
      "E_RANGE",
    );
  });

  test("a result with nothing left is the lowest kind; with a free variable it stays a sym", async () => {
    expect(await str('sym"x+1" { { "x" 2 } } >record sym:eval')).toBe("int:3");
    expect(await str('sym"x+1" { } >record sym:eval')).toBe("sym:1+x");
    expect(await str("3 { } >record sym:eval")).toBe("int:3");
    expect(await str('qty"2[m]" { } >record sym:eval')).toBe("qty:2[m]");
    expect(await str('sym"x=1" { { "x" 2 } } >record sym:eval')).toBe("sym:2=1");
  });

  test("a domain error is raised, not hidden", async () => {
    expect(await code('sym"ln(0)" { } >record sym:eval')).toBe("E_RANGE");
    expect(await code('"1/0" sym:parse { } >record sym:eval')).toBe("E_DIV_ZERO");
    expect(await code('sym"x/y" { { "y" 0 } } >record sym:eval')).toBe("E_DIV_ZERO");
  });
});

describe("environments", () => {
  test("values of any kind; the replacement is simultaneous", async () => {
    expect(await ev("x^2+y", bind('"x" 3', '"y" rat"1/2"'))).toBe("rat:19/2");
    expect(await ev("x^2+y", bind('"x" 3'))).toBe("sym:9+y");
    expect(await ev("x+y", bind('"x" sym"y"', '"y" 1'))).toBe("sym:1+y");
    expect(await ev("x*y", bind('"x" qty"2[m]"', '"y" qty"3[s]"'))).toBe("qty:6[m*s]");
    expect(await ev("x^2", bind('"x" cplx"1+2i"'))).toBe("cplx:-3+4i");
    expect(await ev("x+1", bind('"x" 0.5'))).toBe("num:1.5");
    expect(await ev("sin(x)", bind('"x" sym"pi/6"'))).toBe("rat:1/2");
    expect(await ev("sin(x)", bind('"x" sym"pi*y"'))).toBe("sym:sin(pi*y)");
  });

  test("a bound expression is evaluated on its own first", async () => {
    expect(await ev("x+1", bind('"x" sym"sqrt(4)"'))).toBe("int:3");
    expect(await ev("x*x", bind('"x" sym"sqrt(2)"'))).toBe("sym:sqrt(2)*sqrt(2)");
  });

  test("a bad name, a bad value and too many entries", async () => {
    expect(await code('sym"x" { { "pi" 3 } } >record sym:eval')).toBe("E_COERCE");
    expect(await code('sym"x" { { "2x" 3 } } >record sym:eval')).toBe("E_COERCE");
    expect(await code('sym"x" { { "x" "a" } } >record sym:eval')).toBe("E_TYPE");
    expect(await code('sym"x" { { "x" { 1 2 } } } >record sym:eval')).toBe("E_TYPE");
    expect(await code('sym"x" { { "x" sym"y=1" } } >record sym:eval')).toBe("E_TYPE");
    expect(await code('sym"x" 5 sym:eval')).toBe("E_TYPE");
    expect(await code('"x" { } >record sym:eval')).toBe("E_TYPE");
    const many = Array.from({ length: 257 }, (_, i) => `{ "v${i}" ${i} }`).join(" ");
    const e = await fail(`sym"x" { ${many} } >record sym:eval`);
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: 256, value: 257 });
    const ok = Array.from({ length: 256 }, (_, i) => `{ "v${i}" ${i} }`).join(" ");
    expect(await str(`sym"v255" { ${ok} } >record sym:eval`)).toBe("int:255");
  });
});

describe("sym:define and lambdas", () => {
  const def = (name: string, params: string, body: string, env = "{ } >record"): string =>
    `${env} "${name}" { ${params} } sym"${body}" sym:define`;

  test("a function is expanded where it is called; the parameters hide the environment", async () => {
    expect(await str(`${def("f", '"a"', "a^2+1")} sym"f(3)+f(2)" swap sym:eval`)).toBe("int:15");
    expect(await str(`${def("f", '"a" "b"', "a*b+x")} sym"f(2,y)" swap sym:eval`)).toBe(
      "sym:x+2*y",
    );
    expect(await str(`${def("f", '"x"', "x+1")} sym"f(2)+x" swap sym:eval`)).toBe("sym:3+x");
    // a variable of the environment is seen by the body: put k into the environment of the definition
    expect(
      await str(`{ { "k" 10 } } >record "f" { "a" } sym"a+k" sym:define sym"f(1)" swap sym:eval`),
    ).toBe("int:11");
  });

  test("a function sees the other bindings and functions of the environment", async () => {
    const full = `${def("g", '"b"', "b*2")} "f" { "a" } sym"g(a)+k" sym:define`;
    expect(await str(`${full} sym"f(5)" swap sym:eval`)).toBe("sym:10+k");
  });

  test("the argument is evaluated before the call", async () => {
    expect(await str(`${def("f", '"a"', "a*a")} sym"f(sqrt(4))" swap sym:eval`)).toBe("int:4");
    expect(await str(`${def("f", '"a"', "a*a")} sym"f(sqrt(2))" swap sym:eval`)).toBe(
      "sym:sqrt(2)*sqrt(2)",
    );
    expect(await str(`${def("f", '"a"', "a+1")} sym"f(f(f(0)))" swap sym:eval`)).toBe("int:3");
  });

  test("a built-in name or a constant cannot be defined; a bad parameter or arity is refused", async () => {
    for (const n of [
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
      "atan2",
      "d",
      "int",
      "sum",
    ]) {
      const e = await fail(def(n, '"a"', "a"));
      expect(e.code, n).toBe("E_COERCE");
      expect(e.detail, n).toMatchObject({ reason: "reserved" });
    }
    expect(await code(def("pi", '"a"', "a"))).toBe("E_COERCE");
    expect(await code(def("1f", '"a"', "a"))).toBe("E_COERCE");
    expect(await code(def("f", '"a" "a"', "a"))).toBe("E_COERCE");
    expect(await code(def("f", '"pi"', "1"))).toBe("E_COERCE");
    expect(await code(def("f", "1", "1"))).toBe("E_TYPE");
    expect(await code(`${def("f", '"a" "b"', "a")} sym"f(1)" swap sym:eval`)).toBe("E_COERCE");
    const sixteen = Array.from({ length: 17 }, (_, i) => `"p${i}"`).join(" ");
    expect(await code(def("f", sixteen, "1"))).toBe("E_LIMIT_VALUE");
  });

  test("a defined function replaces one of the same name, and a number is a body", async () => {
    expect(
      await str(`${def("f", '"a"', "a")} "f" { "a" } 7 sym:define sym"f(1)" swap sym:eval`),
    ).toBe("int:7");
  });

  test("a function under a built-in name in a hand-made environment is refused", async () => {
    const env = '{ } >record "f" { "a" } sym"a" sym:define "f" get { } >record swap "sin" swap put';
    const e = await fail(`${env} sym"1" swap sym:eval`);
    expect(e.code).toBe("E_COERCE");
    expect(e.detail).toMatchObject({ reason: "reserved" });
    // a variable may carry the name of a function: the two do not meet
    expect(await str('sym"sin(0)+sin" { { "sin" 5 } } >record sym:eval')).toBe("int:5");
  });

  test("recursion is bounded: the depth of expansion is 100, then E_LIMIT_STEPS (not catchable)", async () => {
    const e = await fail(`${def("f", '"a"', "f(a)")} sym"f(1)" swap sym:eval`);
    expect(e.code).toBe("E_LIMIT_STEPS");
    expect(e.detail).toMatchObject({ where: "sym", limit: 100 });
    expect(
      await code(`[ ${def("f", '"a"', "f(a)")} sym"f(1)" swap sym:eval ] [ drop 0 ] try`),
    ).toBe("E_LIMIT_STEPS");
    // 99 levels of a chain that ends is fine
    const chain = `${def("f", '"a"', "a+1")} sym"${"f(".repeat(99)}0${")".repeat(99)}" swap sym:eval`;
    expect(await str(chain)).toBe("int:99");
  });

  test("a doubling function stops at the work cap, not after 2^100 steps", async () => {
    const e = await fail(`${def("f", '"a"', "f(a)+f(a)")} sym"f(1)" swap sym:eval`, undefined, {
      maxSteps: 100_000_000,
    });
    expect(e.code).toBe("E_LIMIT_STEPS");
  });
});

describe("sym:where: substitution only", () => {
  const wh = (e: string, env: string): Promise<string> => str(`sym"${e}" ${env} sym:where`);

  test("variables are replaced and the numbers fold, nothing else is applied", async () => {
    expect(await wh("x^2+1", bind('"x" 2'))).toBe("int:5");
    expect(await wh("x^2+1", bind('"x" sym"y+1"'))).toBe("sym:1+(1+y)^2");
    expect(await wh("sin(x)", bind('"x" 0'))).toBe("sym:sin(0)");
    expect(await wh("sqrt(x)", bind('"x" 4'))).toBe("sym:sqrt(4)");
    expect(await wh("x*y", bind('"x" 2', '"y" 3'))).toBe("int:6");
    expect(await wh("x+y", bind('"x" sym"y"', '"y" 1'))).toBe("sym:1+y"); // simultaneous: x became y, y became 1
    expect(await wh("x*pi", bind('"x" cplx"1+2i"'))).toBe("sym:pi*(1+2*i)");
    expect(await wh("x", bind('"y" 1'))).toBe("sym:x");
  });

  test("a lambda of the environment is not expanded", async () => {
    const env = '{ } >record "f" { "a" } sym"a^2" sym:define';
    expect(await str(`sym"f(3)" ${env} sym:where`)).toBe("sym:f(3)");
  });

  test("an equation is substituted on both sides; a number operand is returned", async () => {
    expect(await str('sym"x=y+1" { { "y" 2 } } >record sym:where')).toBe("sym:x=3");
    expect(await str('5 { { "x" 1 } } >record sym:where')).toBe("int:5");
  });

  test("errors of a fold are raised: a unit mismatch, a zero divisor", async () => {
    expect(await code('sym"x+2[m]" { { "x" qty"1[s]" } } >record sym:where')).toBe("E_UNITS");
    expect(await code('sym"1/x" { { "x" 0 } } >record sym:where')).toBe("E_DIV_ZERO");
  });
});

describe("the verbs through the math words", () => {
  test(">num: an exact evaluation, then floats; a tree with an unknown keeps its shape", async () => {
    expect(await str('sym"sqrt(2)+pi" math:>num')).toBe("num:4.555806215962888");
    expect(await str('sym"sin(pi/6)+sqrt(2)" math:>num')).toBe("num:1.9142135623730951");
    expect(await str('sym"1/3" math:>num')).toBe("num:0.3333333333333333");
    expect(await str('sym"2*x+pi+sqrt(2)" math:>num')).toBe("sym:4.555806215962888+2.0*x");
    expect(await str('sym"x^2*sqrt(2)" math:>num')).toBe("sym:1.4142135623730951*x^2"); // the exponent stays an int
    expect(await str('sym"x^(1/2)+1/2" math:>num')).toBe("sym:0.5+x^0.5");
    expect(await str('sym"x^2+sqrt(2)*sin(y)" math:>num')).toBe(
      "sym:x^2+1.4142135623730951*sin(y)",
    );
    expect(await str('sym"2[m]*x" math:>num')).toBe("sym:2.0[m]*x");
    expect(await str('sym"x=1/2" math:>num')).toBe("sym:x=0.5");
  });

  test(">num: complex values and the principal branch where a real function has no real value", async () => {
    expect(await str('sym"sqrt(-2)" math:>num')).toBe("cplx:1.4142135623730951i");
    expect(await str('sym"ln(-1)" math:>num')).toBe("cplx:3.141592653589793i");
    expect(await str('sym"i^2" math:>num')).toBe("num:-1");
    expect(await str('sym"x+i" math:>num')).toBe("sym:x+1.0*i");
    expect(await str('sym"(1+2*i)*x" math:>num')).toBe("sym:x*(1.0+2.0*i)");
    expect(await str('sym"exp(i*pi)" math:>num')).toMatch(/^cplx:-1/);
    expect(await str('sym"atan2(1,1)" math:>num')).toBe("num:0.7853981633974483");
    expect(await str('sym"2^0.5" math:>num')).toBe("num:1.4142135623730951");
  });

  test(">num is idempotent and leaves a function (lambda) alone; plain numbers keep the math words' rules", async () => {
    expect(await str('sym"sqrt(2)*x" math:>num math:>num')).toBe("sym:1.4142135623730951*x");
    expect(await str('sym"3" math:>num')).toBe("num:3");
    expect(await str("3 math:>num")).toBe("num:3");
  });

  test("exact?", async () => {
    expect(await str('sym"x+1" math:exact?')).toBe("bool:true");
    expect(await str('sym"sqrt(2)*pi" math:exact?')).toBe("bool:true");
    expect(await str('sym"x+1.5" math:exact?')).toBe("bool:false");
    expect(await str('sym"sin(0.5)" math:exact?')).toBe("bool:false");
    expect(await str('sym"2[m]*x" math:exact?')).toBe("bool:true");
    expect(await str('sym"2.5[m]*x" math:exact?')).toBe("bool:false");
    expect(await str('sym"x" math:>num math:exact?')).toBe("bool:true"); // no number inside
    expect(await str('sym"2*x" math:>num math:exact?')).toBe("bool:false");
  });

  test("re, im, conj and arg: an expression with no unknown, evaluated exactly", async () => {
    expect(await str('sym"3+4*i" math:re')).toBe("int:3");
    expect(await str('sym"3+4*i" math:im')).toBe("int:4");
    expect(await str('sym"3+4*i" math:conj')).toBe("cplx:3-4i");
    expect(await str('sym"5" math:re')).toBe("int:5");
    expect(await str('sym"5" math:im')).toBe("int:0");
    expect(await str('sym"1/2" math:conj')).toBe("rat:1/2");
    expect(await str('sym"pi" math:re')).toBe("sym:pi");
    expect(await str('sym"2*e+1" math:conj')).toBe("sym:1+2*e");
    expect(await str('sym"sqrt(2)" math:im')).toBe("int:0");
    expect(await str('sym"pi" math:arg')).toBe("int:0");
    expect(await str('sym"3" math:arg')).toBe("int:0");
    expect(await str('sym"-pi" math:arg')).toBe("sym:pi");
    expect(await str('sym"-2" math:arg')).toBe("sym:pi");
    expect(await str('sym"-1/2" math:arg')).toBe("sym:pi");
    expect(await str('sym"-pi" math:arg', { "math.angle": "deg" })).toBe("int:180");
    expect(await str('sym"-2" math:arg', { "math.angle": "deg" })).toBe("int:180");
    expect(await str('sym"-2.5" math:arg')).toBe("num:3.141592653589793");
    expect(await str('sym"2[m]" math:re')).toBe("qty:2[m]");
  });

  test("re, im, conj, arg of an expression with an unknown are E_RANGE (a variable is not assumed real)", async () => {
    for (const w of ["re", "im", "conj", "arg"]) {
      const e = await fail(`sym"x+1" math:${w}`);
      expect(e.code, w).toBe("E_RANGE");
      expect(e.detail, w).toMatchObject({ reason: "free variable" });
    }
  });

  test("an expression that mixes i with a constant that has no exact form: E_RANGE in exact mode, approximated in approx mode", async () => {
    expect((await fail('sym"pi+i" math:re')).detail).toMatchObject({ reason: "no exact result" });
    expect(await str('sym"pi+i" math:re', { "math.mode": "approx" })).toBe("num:3.141592653589793");
    expect(await str('sym"pi+i" math:im', { "math.mode": "approx" })).toBe("num:1");
  });

  test("the argument of an exact complex number follows the cplx kind", async () => {
    expect((await fail('sym"3+4*i" math:arg')).code).toBe("E_RANGE");
    expect(await str('sym"i" math:arg', { "math.angle": "deg" })).toBe("int:90");
  });

  test("an equation has no re, im, conj or arg", async () => {
    expect(await code('sym"x=1" math:re')).toBe("E_TYPE");
  });
});

describe("limits and the budget", () => {
  test("the charge of eval depends only on the input: the same in two runtimes and under any options", async () => {
    const other = await makeRunner();
    const src = 'sym"sin(x)^2+sqrt(2)*x+sin(pi/6)" { { "x" 3 } } >record sym:eval';
    const a = await r.run(src);
    const b = await other.run(src);
    const c = await r.run(src, { "math.angle": "deg" });
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(b.steps).toBe(a.steps);
    expect(c.steps).toBe(a.steps);
  });

  test("a bigger expression charges more; maxSteps stops a big evaluation with E_LIMIT_STEPS", async () => {
    const sum = (k: number): string => Array.from({ length: k }, () => "x*2").join("+");
    const small = await r.run(`sym"${sum(10)}" { { "x" 1 } } >record sym:eval`);
    const big = await r.run(`sym"${sum(1000)}" { { "x" 1 } } >record sym:eval`);
    expect(big.steps).toBeGreaterThan(small.steps * 20);
    const e = await fail(`sym"${sum(2000)}" { { "x" 1 } } >record sym:eval`, undefined, {
      maxSteps: 2000,
    });
    expect(e.code).toBe("E_LIMIT_STEPS");
  });

  test("a result over the node cap of an untrusted run is E_LIMIT_VALUE", async () => {
    const untrusted = { maxValueBytes: 1024 * 1024 };
    const big = `sym"${Array.from({ length: 6_000 }, () => "x").join("+")}"`;
    expect((await r.run(`${big} { { "x" sym"y+z" } } >record sym:where`)).ok).toBe(true);
    const e = await fail(`${big} { { "x" sym"y+z" } } >record sym:where`, undefined, untrusted);
    expect(e.code).toBe("E_LIMIT_VALUE");
  });

  test("a deep tree is evaluated with no recursion limit (500 levels)", async () => {
    const deep = `${"sin(".repeat(499)}x${")".repeat(499)}`;
    expect(await str(`sym"${deep}" { { "x" 0 } } >record sym:eval`)).toBe("int:0");
    expect(await str(`sym"${deep}" math:>num`)).toMatch(/^sym:/);
  });

  test("a power too big is refused before it is computed", async () => {
    expect(await code('"x^1001" sym:parse { } >record sym:eval')).toBe("E_LIMIT_VALUE");
    expect(await str('sym"10^1000" { } >record sym:eval')).toMatch(/^int:1000000/);
    const e = await fail('sym"99999999999^1000" { } >record sym:eval', undefined, {
      maxIntBits: 1024,
    });
    expect(["E_LIMIT_VALUE", "E_LIMIT_STEPS"]).toContain(e.code);
  });
});

describe("sym:layout and the view of the kind", () => {
  test("sym:layout is the layout word under the kernel name", async () => {
    const direct = await str('sym"x^2/y" 40 symlayout:layout');
    expect(await str('sym"x^2/y" 40 sym:layout')).toBe(direct);
    expect(direct).toMatch(/^\[.*\]$/);
    expect(await code('sym"x" 3 sym:layout')).toBe("E_RANGE");
  });

  test("the kind's view returns lines", async () => {
    const { getExtKind } = await import("@forge/lang");
    const k = getExtKind("sym");
    const p = k?.fromText?.("x^2/y+1");
    const view = k?.view?.(p as never, { maxRows: 10 }) as
      { lines?: readonly string[] } | undefined;
    expect(Array.isArray(view?.lines)).toBe(true);
    expect((view?.lines ?? []).length).toBeGreaterThan(0);
  });
});

describe("sym:eval: the functions of the base library (MATH.md section 7.2, section fn)", () => {
  test("a library function evaluates at exact points", async () => {
    expect(await ev("sec(0)")).toBe("int:1");
    expect(await ev("cot(pi/4)")).toBe("int:1");
    expect(await ev("csc(pi/2)")).toBe("int:1");
    expect(await ev("sech(0)")).toBe("int:1");
    expect(await ev("sec(x)")).toBe("sym:cos(x)^-1");
    expect(await ev("sec(x)", bind('"x" 0'))).toBe("int:1");
  });

  test("an environment definition of the name wins", async () => {
    const env = '{ } >record "sec" { "u" } sym"2*u" sym:define';
    expect(await ev("sec(3)", env)).toBe("int:6");
  });

  test("a library function is expanded through another, within the depth cap", async () => {
    expect(await ev("log10(1)")).toBe("int:0");
    expect(await ev("cot(x)+sec(y)")).toBe("sym:cos(y)^-1+sin(x)^-1*cos(x)");
    expect(await ev("log10(x)")).toBe("sym:ln(10)^-1*ln(x)");
    // a power of ten has an exact logarithm; any other number waits for its decimal
    expect(await ev("log10(100)")).toBe("int:2");
    expect(await ev("log10(5)")).toBe("sym:log10(5)");
  });

  test("a built-in name is never taken from the library, and a wrong arity is an error", async () => {
    expect(await ev("sin(0)")).toBe("int:0");
    expect(await code('sym"sec(1, 2)" { } >record sym:eval')).toBe("E_COERCE");
  });

  test("the expansion is charged", async () => {
    const plain = await r.run('sym"sec(0)" { } >record sym:eval');
    const direct = await r.run('sym"1/cos(0)" { } >record sym:eval');
    expect(plain.steps).toBeGreaterThan(direct.steps);
  });
});

describe("sym:eval: powers of quantities", () => {
  const float = bind('"v" 9.8 "m/s" qty:make', '"g" 9.8 "m/s^2" qty:make', '"m" 2.5 "kg" qty:make');
  const exact = bind('"v" 3 "m/s" qty:make', '"g" 4 "m/s^2" qty:make');

  test("a float value", async () => {
    expect(await ev("g^2", float)).toBe(`qty:${9.8 * 9.8}[m^2/s^4]`);
    expect(await ev("g^-1", float)).toBe(`qty:${1 / 9.8}[s^2/m]`);
    expect(await ev("1/g", float)).toBe(`qty:${1 / 9.8}[s^2/m]`);
    expect(await ev("g^0", float)).toBe("int:1");
    expect(await ev("sqrt(g^2)", float)).toBe("qty:9.8[m/s^2]");
    const kinetic = 2.5 * (9.8 * 9.8) * 0.5;
    expect(await ev("m*v^2/2", float)).toBe(`qty:${kinetic}[kg*m^2/s^2]`);
    expect(await ev("v^2/(2*g)", float)).toBe(`qty:${(9.8 * 9.8) / (2 * 9.8)}[m]`);
    expect(await ev("v^2/(2*g)", float, { "math.mode": "approx" })).toBe("qty:4.9[m]");
  });

  test("an exact value stays exact, and a rational power keeps the node", async () => {
    expect(await ev("g^-2", exact)).toBe("qty:1/16[s^4/m^2]");
    expect(await ev("v^2/(2*g)", exact)).toBe("qty:9/8[m]");
    expect(await ev("g^(1/2)", exact)).toBe("sym:4[m/s^2]^(1/2)");
  });

  test("the canonical form does not fold a float power; sym:eval computes it", async () => {
    expect(await str('"9.8[m]^2" sym:parse')).toBe("sym:9.8[m]^2");
    expect(await str('"2.0[m]^2" sym:parse')).toBe("sym:2.0[m]^2");
    expect(await ev("9.8[m]^2")).toBe(`qty:${9.8 * 9.8}[m^2]`);
    expect(await ev("2.0[m]^2")).toBe("qty:4.0[m^2]");
    expect(await ev("x^2", bind('"x" 20.5 "degC" qty:make'))).toBe("sym:20.5[degC]^2");
    expect(await code('"g^-1" sym:parse { { "g" 0.0 "m" qty:make } } >record sym:eval')).toBe(
      "E_DIV_ZERO",
    );
  });
});
