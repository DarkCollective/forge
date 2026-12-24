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
 * `sym:simplify` does not change the value of an expression on or beside a branch cut (MATH.md sections 6.1 and 7.2),
 * and an exact expression evaluates on the side `+0` of a cut. The expected numbers are closed forms computed at 50
 * digits outside Forge.
 */
import { beforeAll, describe, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const HALF_PI = 1.5707963267948966;
/** acosh 2, acosh 2 pi and (ln 3)/2. */
const ACOSH_2 = 1.3169578969248168;
const ACOSH_2PI = 2.5246306599334673;
const HALF_LN_3 = 0.5493061443340548457;

/** `[re, im]` of the text of a `num` or `cplx` result. */
function complex(text: string): [number, number] {
  const real = /^(?:num|int|rat):(\S+)$/.exec(text);
  if (real) return [Number(real[1]), 0];
  const m = /^cplx:(?:(-?[\d.]+(?:e[+-]?\d+)?)(?=[+-]))?([+-]?(?:[\d.]+(?:e[+-]?\d+)?)?)i$/.exec(
    text,
  );
  if (!m) throw new Error(`not a number: ${text}`);
  const im = m[2] as string;
  return [Number(m[1] ?? 0), Number(im === "" || im === "+" || im === "-" ? `${im}1` : im)];
}

function near(got: string, want: readonly [number, number], what: string): void {
  const [re, im] = complex(got);
  const scale = Math.max(1, Math.hypot(want[0], want[1]));
  expect(Math.hypot(re - want[0], im - want[1]) / scale, `${what}: ${got}`).toBeLessThan(1e-12);
}

const value = (expr: string): Promise<string> => r.text(`sym"${expr}" math:>num`);
const simplified = (expr: string): Promise<string> => r.text(`sym"${expr}" sym:simplify math:>num`);
const printed = async (expr: string): Promise<string> =>
  (await r.text(`sym"${expr}" sym:simplify sym:>str`)).replace(/^str:/, "");

describe("values on the cuts, by the convention", () => {
  const cases: readonly (readonly [string, readonly [number, number]])[] = [
    ["asin(-2)", [-HALF_PI, ACOSH_2]],
    ["asin(-2*pi)", [-HALF_PI, ACOSH_2PI]],
    ["atan(-2*i)", [HALF_PI, -HALF_LN_3]],
    ["atan(2*i)", [HALF_PI, HALF_LN_3]],
  ];
  test.each(cases)("%s, as written and simplified", async (expr, want) => {
    near(await value(expr), want, expr);
    near(await simplified(expr), want, `simplified ${expr}`);
  });

  test("asin(-2*x) at x = 1", async () => {
    const at = (e: string) => r.text(`sym"${e}" { { "x" 1 } } >record sym:eval math:>num`);
    near(await at("asin(-2*x)"), [-HALF_PI, ACOSH_2], "as written");
    const s = await printed("asin(-2*x)");
    near(await at(s), [-HALF_PI, ACOSH_2], s);
  });

  test.each([
    ["atan(-2*i)", "1.5707963267948966-0.5493061443340548*i"],
    ["csch(-2*i)", "0.0+1.0997501702946164*i"],
  ])("algebra:approximate %s builds no negative zero from an exact expression", async (x, want) => {
    expect(await r.text(`"${x}" "" algebra:approximate`)).toBe(`str:${want}`);
  });

  test("a float keeps its signed zero", async () => {
    const text = await r.text(
      'sym"atan(x)" { { "x" cplx"-0.0-2.0i" } } >record sym:eval math:>num',
    );
    near(text, [-HALF_PI, -HALF_LN_3], "atan of -0.0-2.0i");
  });
});

describe("the parity rules that are left", () => {
  test.each([
    ["asin(-1/3)", "-asin(1/3)"],
    ["asin(-1)", "-1/2*pi"],
    ["asin(-2*i)", "-asin(2*i)"],
    ["atan(-7)", "-atan(7)"],
    ["atan(-pi)", "-atan(pi)"],
    ["atan(-i/2)", "-atan(1/2*i)"],
  ])("%s becomes %s", async (input, want) => {
    expect(await printed(input)).toBe(want);
  });

  test.each(["asin(-x)", "atan(-x)", "asin(-2)", "asin(-pi)", "atan(-2*i)", "asin(-sqrt(2))"])(
    "%s is kept",
    async (input) => {
      expect(await printed(input)).not.toMatch(/^-a/);
    },
  );
});

describe("seeded points on and beside each cut", () => {
  test("simplify keeps the value of asin, acos, atan and the functions of them", async () => {
    const rng = createRng(0x71b);
    // t in (1, 9] as a fraction, and a small offset from the cut
    const big = () => `${rng.int(1001, 9000)}/1000`;
    const small = () => `1/${rng.int(1000, 100000)}`;
    const points = (): string[] => {
      const t = big();
      const u = small();
      const d = small();
      const out: string[] = [];
      for (const s of ["", "-"]) {
        out.push(`${s}${t}`, `${s}${t}*i`, `${s}${u}`, `${s}${u}*i`); // on the axes, on and off the cuts
        for (const e of ["+", "-"]) {
          out.push(`${s}${t}${e}${d}*i`, `${e === "+" ? "" : "-"}${d}${s || "+"}${t}*i`);
        }
      }
      return out;
    };
    const shapes = [
      (u: string) => `asin(${u})`,
      (u: string) => `acos(${u})`,
      (u: string) => `atan(${u})`,
      (u: string) => `sqrt(${u})`,
      (u: string) => `ln(${u})`,
      (u: string) => `sin(asin(${u}))+cos(acos(${u}))+tan(atan(${u}))`,
    ];
    for (let round = 0; round < 3; round++) {
      for (const p of points()) {
        for (const shape of shapes) {
          const expr = shape(`(${p})`);
          near(await simplified(expr), complex(await value(expr)), expr);
        }
        // the sign of a symbol: simplify first, then bind
        for (const fn of ["asin", "atan"]) {
          const s = await printed(`${fn}(-x)`);
          const at = (e: string) =>
            r.text(`sym"${e}" { { "x" sym"${p}" } } >record sym:eval math:>num`);
          near(await at(s), complex(await at(`${fn}(-x)`)), `${fn}(-x) at ${p}`);
        }
      }
    }
  });
});
