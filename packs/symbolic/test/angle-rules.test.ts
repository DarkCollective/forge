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
 * The rule operations in `deg` mode (MATH.md section 6.3): `simplify`, `collect`, `expand`, `zero?` and the base rules
 * of `rewrite` do not change the value of an expression; in `rad` mode they are what they were.
 */
import { beforeAll, describe, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Options, Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const DEG: Options = { "math.angle": "deg" };
const RAD: Options = { "math.angle": "rad" };

const run = (src: string, o: Options): Promise<string> => r.text(src, o);
const op = (name: string, e: string, o: Options): Promise<string> =>
  run(`"${e}" algebra:${name}`, o);
/** The decimal value of an expression with `x` bound, or `undefined` where it has none. */
async function value(e: string, o: Options, x: string): Promise<number | undefined> {
  const res = await r.run(`"${e}" "x=${x}" algebra:approximate`, o);
  if (!res.ok) return undefined;
  const top = res.stack[res.stack.length - 1];
  if (top?.tag !== "str") return undefined;
  const n = Number(top.v);
  return Number.isFinite(n) ? n : undefined;
}

describe("deg mode: a rule does not change the value", () => {
  test("the two reported cases", async () => {
    expect(await op("simplify", "asin(1)", DEG)).toBe("str:asin(1)");
    expect(await op("simplify", "asin(1)", RAD)).toBe("str:1/2*pi");
    expect(await op("simplify", "sin(30+pi)", DEG)).toBe("str:sin(30+pi)");
    expect(await op("simplify", "sin(30+pi)", RAD)).toBe("str:-sin(30)");
  });

  test("inverse values: only those that are the same in degrees apply", async () => {
    for (const [e, deg] of [
      ["asin(0)", "0"],
      ["atan(0)", "0"],
      ["acos(1)", "0"],
      ["asin(1/2)", "asin(1/2)"],
      ["acos(0)", "acos(0)"],
      ["acos(-1)", "acos(-1)"],
      ["atan(1)", "atan(1)"],
    ] as const) {
      expect(await op("simplify", e, DEG), e).toBe(`str:${deg}`);
    }
    expect(await run('sym"asin(1) - pi/2" sym:zero?', DEG)).toBe("bool:false");
    expect(await run('sym"asin(1) - pi/2" sym:zero?', RAD)).toBe("bool:true");
  });

  test("shifts by pi apply where the rest of the argument names pi, and values at pi apply", async () => {
    expect(await op("simplify", "sin(pi*x+pi)", DEG)).toBe("str:-sin(pi*x)");
    expect(await op("simplify", "cos(x+2*pi)", DEG)).toBe("str:cos(x+2*pi)");
    expect(await op("simplify", "cos(x+2*pi)", RAD)).toBe("str:cos(x)");
    expect(await op("simplify", "sin(pi/6)+cos(pi)", DEG)).toBe("str:-1/2");
    expect(await op("simplify", "sin(x)^2+cos(x)^2", DEG)).toBe("str:1");
    expect(await op("expand", "sin(2*x)", DEG)).toBe("str:2*cos(x)*sin(x)");
  });

  test("collect, expand and a rule never add pi to, or take it from, a trigonometric argument", async () => {
    for (const e of [
      "sin(pi-pi+30)",
      "sin(pi*pi^-1*30)",
      "sin(sin(asin(pi/4)))",
      "cos(exp(ln(pi)))",
    ]) {
      const want = await value(e, DEG, "0");
      for (const name of ["simplify", "collect", "expand"]) {
        const out = (await op(name, e, DEG)).slice(4);
        const got = await value(out, DEG, "0");
        expect(Math.abs((got as number) - (want as number)), `${name} ${e} -> ${out}`).toBeLessThan(
          1e-12,
        );
      }
    }
  });

  test("a variable later bound to pi does not come or go inside an argument", async () => {
    for (const e of ["sin(30+x-x)", "sin(x*x^-1*30)", "sin(sin(asin(x)))", "cos(exp(ln(x))+30)"]) {
      const want = await value(e, DEG, "pi/5");
      for (const name of ["simplify", "collect", "expand"]) {
        const out = (await op(name, e, DEG)).slice(4);
        const got = await value(out, DEG, "pi/5");
        expect(Math.abs((got as number) - (want as number)), `${name} ${e} -> ${out}`).toBeLessThan(
          1e-12,
        );
      }
    }
    // outside an argument the inverse pairs still cancel
    expect(await op("simplify", "sin(asin(x))+exp(ln(y))", DEG)).toBe("str:x+y");
  });

  test("algebra:rewrite: the base rules are checked, the user's own are applied as given", async () => {
    // a rule of the user's with the same text as a base rule is the user's
    const with_ = (rules: string, e: string): string =>
      `"${e}" "[simplify]\\n${rules}" "simplify" "fixed" true algebra:rewrite`;
    expect(await run(with_("foo(?a) -> ?a", "asin(1)+foo(x)"), DEG)).toBe("str:x+asin(1)");
    expect(await run(with_("foo(?a) -> ?a", "sin(30+pi)"), DEG)).toBe("str:sin(30+pi)");
    expect(await run(with_("asin(1) -> pi/2", "asin(1)"), DEG)).toContain("str:1/2*pi");
    expect(
      await run('"sin(30+pi)" sym:parse symlib:base "simplify" symlib:rewrite sym:>str', DEG),
    ).toBe("str:sin(30+pi)");
    expect(await run('"asin(1)" sym:parse symlib:base sym:simplify-with sym:>str', DEG)).toBe(
      "str:asin(1)",
    );
  });
});

/** Arguments of the trigonometric functions, and the terms the rules of the base library look for. */
function angle(rng: Rng, depth: number): string {
  const atom = (): string =>
    rng.pick(["x", "30", "45", "1/2", "-60", "pi", "pi/6", "pi/4", "2*pi", "2*x", "pi*x", "-x"]);
  switch (rng.int(0, 5)) {
    case 0:
      return `${atom()}+pi`;
    case 1:
      return `${atom()}+2*pi`;
    case 2:
      return `${atom()}+${atom()}`;
    case 3:
      return depth > 0 ? expr(rng, depth - 1) : atom();
    case 4:
      return `2*(${atom()})`;
    default:
      return atom();
  }
}

function expr(rng: Rng, depth: number): string {
  const fn = (): string => `${rng.pick(["sin", "cos", "tan"])}(${angle(rng, depth)})`;
  const inv = (): string =>
    `${rng.pick(["asin", "acos", "atan"])}(${rng.pick(["0", "1", "1/2", "-1", "-1/2", "pi/4"])})`;
  switch (rng.int(0, depth <= 0 ? 1 : 9)) {
    case 0:
      return fn();
    case 1:
      return inv();
    case 2: {
      const a = angle(rng, 0);
      return `sin(${a})^2+cos(${a})^2`;
    }
    case 3: {
      const a = angle(rng, 0);
      return `2*sin(${a})*cos(${a})`;
    }
    case 4: {
      const a = angle(rng, 0);
      return `sin(${a})/cos(${a})`;
    }
    case 5:
      return `${rng.pick(["sin(asin", "cos(acos", "tan(atan"])}(${expr(rng, depth - 1)}))`;
    case 6:
      return `(${expr(rng, depth - 1)}+${expr(rng, depth - 1)})`;
    case 7:
      return `(${expr(rng, depth - 1)})*(${expr(rng, depth - 1)}+x)`;
    case 8:
      return `exp(ln(${angle(rng, 0)}))`;
    default:
      return `${rng.pick(["sin", "cos"])}(${expr(rng, depth - 1)})`;
  }
}

test("simplify, collect and expand preserve the value in deg mode (seeded)", async () => {
  const rng = createRng(0x411);
  let compared = 0;
  for (let i = 0; i < 700; i++) {
    const e = expr(rng, rng.int(1, 3));
    const x = rng.pick(["0.3", "17", "pi/5", "-2.5"]);
    const want = await value(e, DEG, x);
    // no value (a pole or a domain error), or so large that float rounding swamps the comparison
    if (want === undefined || Math.abs(want) > 1e6) continue;
    for (const name of ["simplify", "collect", "expand"]) {
      const res = await op(name, e, DEG);
      if (!res.startsWith("str:")) continue;
      const got = await value(res.slice(4), DEG, x);
      // a simplification may remove a pole or a domain error, never add one
      expect(got, `case ${i} ${name} ${e} -> ${res} at x=${x}`).not.toBeUndefined();
      const tol = 1e-7 * Math.max(1, Math.abs(want));
      expect(
        Math.abs((got as number) - want),
        `case ${i} ${name} ${e} -> ${res} at x=${x}: ${got} vs ${want}`,
      ).toBeLessThanOrEqual(tol);
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(900);
});
