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
 * `math.angle` in the evaluation of an expression (MATH.md sections 6.3 and MD19): an exact number and its decimal mean
 * the same angle, and an argument written with `pi` is in radians in either unit.
 */
import { beforeAll, describe, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Options, Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const DEG: Options = { "math.angle": "deg" };
const RAD: Options = { "math.angle": "rad" };
const APPROX: Options = { "math.mode": "approx" };
const DEG_APPROX: Options = { ...DEG, ...APPROX };
const ALL: readonly Options[] = [RAD, DEG, APPROX, DEG_APPROX];

/** The number an expression evaluates to by the op `op`, with the bindings `b`. */
async function number(e: string, o: Options, op = "algebra:approximate", b = ""): Promise<number> {
  const out = await r.text(`"${e}" "${b}" ${op}`, o);
  expect(out, `${e} ${b} ${JSON.stringify(o)}`).toMatch(/^str:/);
  const t = out.slice(4);
  const [p, q] = t.split("/");
  return q === undefined ? Number(p) : Number(p) / Number(q);
}
const text = (e: string, o: Options, op = "algebra:eval", b = ""): Promise<string> =>
  r.text(`"${e}" "${b}" ${op}`, o);
const near = (a: number, want: number, label: string, tol = 1e-15): void =>
  expect(Math.abs(a - want), `${label}: ${a} vs ${want}`).toBeLessThanOrEqual(
    tol * Math.max(1, Math.abs(want)),
  );

const D = Math.PI / 180;

describe("deg mode: a decimal argument means the same angle as the exact one", () => {
  test("the reported cases", async () => {
    expect(await text("sin(30)", DEG)).toBe("str:1/2");
    near(await number("sin(30.0)", DEG, "algebra:eval"), 0.5, "sin(30.0)");
    expect(await text("asin(1/2)", DEG)).toBe("str:30");
    near(await number("asin(0.5)", DEG, "algebra:eval"), 30, "asin(0.5)");
    near(await number("sin(150.5)", DEG_APPROX), Math.sin(150.5 * D), "sin(150.5)");
    near(await number("sin(301/2)", DEG_APPROX), Math.sin(150.5 * D), "sin(301/2)");
    near(await number("asin(0.25)", DEG_APPROX), Math.asin(0.25) / D, "asin(0.25)");
  });

  test("all the functions, both angles, exact and decimal, in both ops", async () => {
    const trig: ReadonlyArray<readonly [string, (a: number) => number]> = [
      ["sin", Math.sin],
      ["cos", Math.cos],
      ["tan", Math.tan],
      ["sec", (a) => 1 / Math.cos(a)],
      ["cot", (a) => Math.cos(a) / Math.sin(a)],
    ];
    const inverse: ReadonlyArray<readonly [string, (a: number) => number]> = [
      ["asin", Math.asin],
      ["acos", Math.acos],
      ["atan", Math.atan],
    ];
    for (const o of ALL) {
      const deg = o["math.angle"] === "deg";
      for (const op of ["algebra:approximate", "algebra:eval"]) {
        for (const [name, f] of trig) {
          // eval keeps the node of an exact argument in exact mode: only the decimal has a value there
          near(await number(`${name}(37.5)`, o, op), f(deg ? 37.5 * D : 37.5), name, 1e-14);
        }
        for (const [name, f] of inverse) {
          near(await number(`${name}(0.25)`, o, op), deg ? f(0.25) / D : f(0.25), name);
        }
        const two = Math.atan2(1.5, 2);
        near(await number("atan2(1.5,2.0)", o, op), deg ? two / D : two, "atan2");
        near(await number("atan2(1.5,2)", o, op), deg ? two / D : two, "atan2 mixed");
      }
    }
  });

  test("large and negative angles are reduced modulo 360 first", async () => {
    for (const a of ["3600000030.0", "-330.0", "-3600000330.0", "750.0"]) {
      near(await number(`sin(${a})`, DEG), 0.5, a);
    }
    near(await number("sin(x)", DEG, "algebra:approximate", "x=3600000030.0"), 0.5, "bound");
  });

  test("a bound decimal, a lambda, the >num verb and arg", async () => {
    near(await number("sin(x)", DEG, "algebra:eval", "x=30.0"), 0.5, "bound eval");
    near(await number("sin(x/2)", DEG, "algebra:approximate", "x=60.0"), 0.5, "bound approximate");
    near(await number("sin(x^0+29.0)", DEG), 0.5, "x^0");
    for (const src of [
      'sym"sin(30.0)" math:>num',
      '{ } >record "f" { "a" } sym"sin(a)" sym:define sym"f(30.0)" swap sym:eval',
    ]) {
      expect(await r.text(src, DEG), src).toBe("num:0.49999999999999994");
    }
    // sin(200 degrees) is negative, so its argument is 180
    expect(await r.text('sym"sin(200)" math:arg', DEG)).toBe("int:180");
  });

  test("what the option does not govern: quantities, hyperbolic functions, complex results", async () => {
    near(await number("sin(30.0[deg])", DEG), 0.5, "deg quantity");
    near(await number("sin(1.0[rad])", DEG), Math.sin(1), "rad quantity");
    near(await number("sinh(30.0)", DEG), Math.sinh(30), "sinh", 1e-14);
    for (const e of ["asin(2.0)", "acos(2.0)"]) {
      expect(await text(e, DEG, "algebra:approximate"), e).toBe(
        await text(e, RAD, "algebra:approximate"),
      );
    }
    expect(await text("sin(30.0*i)", DEG)).toBe(await text("sin(30.0*i)", RAD));
  });
});

describe("an argument written with pi is in radians in either unit", () => {
  test("exact and decimal agree", async () => {
    const cases: ReadonlyArray<readonly [string, string, number]> = [
      ["sin(pi/6)", "", 0.5],
      ["sin(pi/5)", "", Math.sin(Math.PI / 5)],
      ["cos(2*pi/7)", "", Math.cos((2 * Math.PI) / 7)],
      ["tan(pi/5)", "", Math.tan(Math.PI / 5)],
      ["sin(0.2*pi)", "", Math.sin(0.2 * Math.PI)],
      ["sin(pi/6+1/10)", "", Math.sin(Math.PI / 6 + 0.1)],
      ["sin(pi/6+0.1)", "", Math.sin(Math.PI / 6 + 0.1)],
      ["sin(2*pi*x)", "x=0.1", Math.sin(0.2 * Math.PI)],
      ["sin(2*pi*x)", "x=1/10", Math.sin(0.2 * Math.PI)],
      ["sin(x)", "x=pi/5", Math.sin(Math.PI / 5)],
      ["sin(x+1)", "x=pi/5", Math.sin(Math.PI / 5 + 1)],
      ["sin(abs(-pi/5))", "", Math.sin(Math.PI / 5)],
      ["sin(sqrt(pi))", "", Math.sin(Math.sqrt(Math.PI))],
      ["sin(pi^2)", "", Math.sin(Math.PI ** 2)],
      ["sec(pi/5)", "", 1 / Math.cos(Math.PI / 5)],
      ["cot(pi/5)", "", 1 / Math.tan(Math.PI / 5)],
    ];
    for (const [e, b, want] of cases) {
      for (const o of ALL) {
        near(await number(e, o, "algebra:approximate", b), want, `${e} ${b}`, 1e-14);
      }
    }
  });

  test("a library function does not let the rules shift such an argument into degrees", async () => {
    for (const [e, b, want] of [
      ["sec(30+pi)", "", 1 / Math.cos(30 + Math.PI)],
      ["csc(30+pi)", "", 1 / Math.sin(30 + Math.PI)],
      ["sec(x+pi)", "x=30", 1 / Math.cos(30 + Math.PI)],
      ["cot(2*pi+1/2)", "", 1 / Math.tan(0.5)],
    ] as const) {
      for (const o of ALL) {
        near(await number(e, o, "algebra:approximate", b), want, `${e} ${b}`, 1e-12);
      }
    }
    // unbound: the sum stays inside the function, so binding it later still reads radians
    expect(await text("sec(x+pi)", DEG)).toContain("pi+x");
    // a plain multiple of pi is finished as before
    expect(await text("cot(pi/4)", DEG)).toBe("str:1");
  });

  test("pi inside another function, or in an exponent, does not make the outer argument radians", async () => {
    const inner = Math.sin(Math.PI / 5);
    near(await number("sin(sin(pi/5))", DEG), Math.sin(inner * D), "sin of sin");
    near(await number("sin(exp(pi))", DEG), Math.sin(Math.exp(Math.PI) * D), "exp");
    near(await number("sin(e^pi)", DEG), Math.sin(Math.E ** Math.PI * D), "exponent");
    near(
      await number("sin(x)", DEG, "algebra:approximate", "x=sin(pi/5)"),
      Math.sin(inner * D),
      "x",
    );
    // the result of an inverse function is a number in the unit of the option, and pi in its argument says nothing
    near(await number("asin(pi/4)", DEG), Math.asin(Math.PI / 4) / D, "asin(pi/4)");
    near(await number("atan2(pi,pi)", DEG), 45, "atan2(pi,pi)");
  });

  test("the numeric pass keeps the symbol pi in such an argument while it has an unknown", async () => {
    expect(await text("sin(2*pi*x)", DEG, "algebra:approximate")).toBe("str:sin(2.0*pi*x)");
    expect(await text("sin(x+pi/4)", DEG, "algebra:approximate")).toBe("str:sin(x+0.25*pi)");
    expect(await text("sin(pi*x)", RAD, "algebra:approximate")).toBe(
      "str:sin(3.141592653589793*x)",
    );
    // outside a trigonometric argument, and in the one of an inner function, pi still becomes its double
    expect(await text("pi*x+sin(x*exp(pi))", DEG, "algebra:approximate")).not.toContain("pi");
    for (const e of ["sin(pi*x)", "sin(x+pi/5)", "cos(x*pi+sin(pi/5))", "tan(sqrt(pi*x))"]) {
      for (const o of [RAD, DEG]) {
        const first = await r.text(
          `sym"${e}" math:>num { { "x" 0.3 } } >record sym:eval math:>num`,
          o,
        );
        const after = await r.text(`sym"${e}" { { "x" 0.3 } } >record sym:eval math:>num`, o);
        expect(first, `${e} ${JSON.stringify(o)}`).toMatch(/^num:/);
        near(Number(first.slice(4)), Number(after.slice(4)), e, 1e-14);
      }
    }
  });
});

test("eval of an exact argument and of its decimal agree, in all four option combinations (seeded)", async () => {
  const rng = createRng(0x410);
  const fns = ["sin", "cos", "tan", "sec", "cot", "asin", "acos", "atan", "atan2"];
  let compared = 0;
  for (let i = 0; i < 400; i++) {
    const name = rng.pick(fns);
    const inverse = name === "asin" || name === "acos";
    // eighths are exact as doubles, so the two texts name the same number
    const k = inverse ? rng.int(-8, 8) : rng.int(-8000, 8000);
    const j = rng.int(1, 80);
    const exact = name === "atan2" ? `atan2(${k}/8,${j}/8)` : `${name}(${k}/8)`;
    const decimal =
      name === "atan2"
        ? `atan2(${(k / 8).toFixed(3)},${(j / 8).toFixed(3)})`
        : `${name}(${(k / 8).toFixed(3)})`;
    const o = ALL[i % ALL.length] as Options;
    // exact mode may keep the node, so the exact side is approximated; a pole (tan of 90 degrees) has no value
    const a = await r.run(`"${exact}" "" algebra:approximate`, o);
    const b = await r.run(`"${decimal}" "" algebra:eval`, o);
    if (!a.ok || !b.ok) continue;
    const va = await number(exact, o);
    const vb = await number(decimal, o, "algebra:eval");
    near(vb, va, `seed 0x410 case ${i}: ${exact} ${JSON.stringify(o)}`, 1e-12);
    compared++;
  }
  expect(compared).toBeGreaterThan(350);
});
