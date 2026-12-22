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
 * The polynomial words (M4.5): `sym:coeffs`, `sym:from-coeffs`, `sym:poly-divmod`, `sym:poly-gcd`, `sym:free-of`.
 * Vectors, the exact identities over the rationals on seeded random polynomials, the refusals of what is not a
 * polynomial, the limits, and the determinism of the charge.
 */
import { beforeAll, describe, expect, test } from "vitest";
import { createRng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const str = (src: string): Promise<string> => r.text(src);
const fail = async (src: string, l?: Parameters<Runner["fail"]>[2]) =>
  (await r.fail(src, undefined, l)).error;
const coeffs = (e: string, v = "x"): Promise<string> => str(`sym"${e}" "${v}" sym:coeffs`);

/** Exact rationals and polynomials (ascending coefficients), the reference of the seeded tests. */
interface Q {
  n: bigint;
  d: bigint;
}
const gcdBig = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcdBig(b, a % b));
const q = (n: number, d: number): Q => {
  const g = gcdBig(BigInt(n), BigInt(d)) || 1n;
  return { n: BigInt(n) / g, d: BigInt(d) / g };
};
const qa = (a: Q, b: Q): Q => {
  const n = a.n * b.d + b.n * a.d;
  const d = a.d * b.d;
  const g = gcdBig(n, d) || 1n;
  return { n: n / g, d: d / g };
};
const qm = (a: Q, b: Q): Q => {
  const n = a.n * b.n;
  const d = a.d * b.d;
  const g = gcdBig(n, d) || 1n;
  return { n: n / g, d: d / g };
};
const Z = q(0, 1);
const trim = (p: Q[]): Q[] => {
  const o = [...p];
  while (o.length > 1 && (o[o.length - 1] as Q).n === 0n) o.pop();
  return o;
};
const padd = (a: Q[], b: Q[]): Q[] =>
  trim(Array.from({ length: Math.max(a.length, b.length) }, (_, i) => qa(a[i] ?? Z, b[i] ?? Z)));
const pmul = (a: Q[], b: Q[]): Q[] => {
  const o: Q[] = Array.from({ length: a.length + b.length - 1 }, () => Z);
  a.forEach((x, i) => b.forEach((y, j) => (o[i + j] = qa(o[i + j] as Q, qm(x, y)))));
  return trim(o);
};
const peq = (a: Q[], b: Q[]): boolean =>
  JSON.stringify(trim(a), (_, v) => (typeof v === "bigint" ? String(v) : v)) ===
  JSON.stringify(trim(b), (_, v) => (typeof v === "bigint" ? String(v) : v));
const monic = (p: Q[]): Q[] => {
  const l = p[p.length - 1] as Q;
  const inv = { n: l.d < 0n ? -l.d : l.d, d: l.n < 0n ? -l.n : l.n };
  return p.map((c) => qm(c, { n: l.n < 0n ? -inv.n : inv.n, d: inv.d }));
};
const fl = (p: Q[]): string =>
  `{ ${p.map((c) => (c.d === 1n ? `${c.n}` : `sym"${c.n}/${c.d}"`)).join(" ")} }`;
/** The lists of a stack text such as `[int:1 rat:1/2] [int:0]`. */
const parts = (t: string): Q[][] =>
  [...t.matchAll(/\[([^\]]*)\]/g)].map((m) =>
    (m[1] as string).split(" ").map((x) => {
      const [nn, dd] = x.slice(x.indexOf(":") + 1).split("/");
      return { n: BigInt(nn as string), d: BigInt(dd ?? "1") };
    }),
  );

describe("sym:coeffs and sym:from-coeffs", () => {
  test("vectors: expansion, constants, symbolic coefficients", async () => {
    const cases: Record<string, string> = {
      "(x+1)^2": "[int:1 int:2 int:1]",
      "3*(x-1)*(x+1)": "[int:-3 int:0 int:3]",
      "x^3": "[int:0 int:0 int:0 int:1]",
      "5": "[int:5]",
      "0": "[int:0]",
      "x-x": "[int:0]",
      "(x+1)*(x-1)-x^2+1": "[int:0]",
      "(x+1/2)^2": "[rat:1/4 int:1 int:1]",
      "x^2+0.5*x": "[int:0 num:0.5 int:1]",
      "2*pi*x": "[int:0 sym:2*pi]",
      "(x+1)^0": "[int:1]",
      "x*(x+1)^3": "[int:0 int:1 int:3 int:3 int:1]",
    };
    for (const [e, want] of Object.entries(cases)) expect(await coeffs(e), e).toBe(want);
  });

  test("symbolic coefficients are free of the variable", async () => {
    expect(await coeffs("a*x^2+b")).toBe("[sym:b int:0 sym:a]");
    expect(await coeffs("(x+a)*(x+b)")).toBe("[sym:a*b sym:a+b int:1]");
    expect(await coeffs("sin(a)*x+y", "x")).toBe("[sym:y sym:sin(a)]");
    expect(await coeffs("a*y^2+x*y", "y")).toBe("[int:0 sym:x sym:a]");
    expect(await coeffs("2[m]*x+3[m]")).toBe("[qty:3[m] qty:2[m]]");
  });

  test("a number or a quantity is lifted", async () => {
    expect(await str(`7 "x" sym:coeffs`)).toBe("[int:7]");
    expect(await str(`sym"3/4" "x" sym:coeffs`)).toBe("[rat:3/4]");
  });

  test("from-coeffs builds the canonical sum", async () => {
    expect(await str(`{ 1 2 1 } "x" sym:from-coeffs`)).toBe("sym:1+x^2+2*x");
    expect(await str(`{ 0 0 3 } "x" sym:from-coeffs`)).toBe("sym:3*x^2");
    expect(await str(`{ 0 1 } "x" sym:from-coeffs`)).toBe("sym:x");
    expect(await str(`{ 4 } "x" sym:from-coeffs`)).toBe("int:4");
    expect(await str(`{ } "x" sym:from-coeffs`)).toBe("int:0");
    expect(await str(`{ 0 0 } "x" sym:from-coeffs`)).toBe("int:0");
    expect(await str(`{ sym"1/2" 0 3 0 0 } "t" sym:from-coeffs`)).toBe("sym:1/2+3*t^2");
    expect(await str(`{ sym"a" sym"b+1" } "x" sym:from-coeffs`)).toBe("sym:a+x*(1+b)");
  });

  test("from-coeffs refuses a coefficient that holds the variable or is not a number", async () => {
    expect((await fail(`{ sym"x" 1 } "x" sym:from-coeffs`)).code).toBe("E_TYPE");
    expect((await fail(`{ "a" 1 } "x" sym:from-coeffs`)).code).toBe("E_TYPE");
    expect((await fail(`{ 1 2 } "pi" sym:from-coeffs`)).code).toBe("E_COERCE");
  });

  test("seeded round trip: coeffs of from-coeffs gives the list back, and expansion agrees", async () => {
    const rng = createRng(0x4d45);
    for (let n = 0; n < 60; n++) {
      const deg = rng.int(0, 8);
      const cs = Array.from({ length: deg + 1 }, () =>
        rng.bool() ? String(rng.int(-9, 9)) : `${rng.int(-9, 9)}/${rng.int(1, 9)}`,
      );
      if (cs[deg] === "0" || cs[deg]?.startsWith("0/")) cs[deg] = "1";
      const list = `[ ${cs.join(" ")} ]`;
      const back = await str(`${list} "x" sym:from-coeffs "x" sym:coeffs`);
      const again = await str(
        `${list} "x" sym:from-coeffs "x" sym:coeffs "x" sym:from-coeffs "x" sym:coeffs`,
      );
      expect(again, `${list}`).toBe(back);
      expect(await str(`${list} "x" sym:from-coeffs 0 + "x" sym:coeffs`)).toBe(back);
    }
  });
});

describe("not a polynomial", () => {
  test("E_TYPE with a message that names the part", async () => {
    const cases: Record<string, RegExp> = {
      "sin(x)": /sin\(x\) is a function of x/,
      "x^-1": /exponent of x is -1/,
      "1/x": /exponent of x is -1/,
      "x^(1/2)": /exponent of x is 1\/2/,
      "sqrt(x)": /function of x/,
      "2^x": /exponent of 2 is x/,
      "x^y": /exponent of x is y/,
      "x^2.0": /exponent of x is 2\.0/,
      "x=1": /equation/,
      "(x+1)^-2": /exponent of 1\+x is -2/,
    };
    for (const [e, msg] of Object.entries(cases)) {
      const err = await fail(`sym"${e}" "x" sym:coeffs`);
      expect(err.code, e).toBe("E_TYPE");
      expect(err.message, e).toMatch(msg);
    }
  });

  test("a function that does not hold the variable is a coefficient", async () => {
    expect(await coeffs("sin(y)*x^2+1", "x")).toBe("[int:1 int:0 sym:sin(y)]");
    expect((await fail(`sym"sin(x)" sym"x" "x" sym:poly-gcd`)).code).toBe("E_TYPE");
  });
});

describe("sym:free-of", () => {
  test("vectors", async () => {
    expect(await str(`sym"x^2+y" "x" sym:free-of`)).toBe("bool:false");
    expect(await str(`sym"x^2+y" "z" sym:free-of`)).toBe("bool:true");
    expect(await str(`sym"sin(y)*pi" "x" sym:free-of`)).toBe("bool:true");
    expect(await str(`sym"2^x" "x" sym:free-of`)).toBe("bool:false");
    expect(await str(`sym"x=1" "x" sym:free-of`)).toBe("bool:false");
    expect(await str(`sym"y=1" "x" sym:free-of`)).toBe("bool:true");
    expect(await str(`5 "x" sym:free-of`)).toBe("bool:true");
    expect(await str(`sym"x" "x" sym:free-of`)).toBe("bool:false");
  });
  test("a bad name", async () => {
    expect((await fail(`sym"x" "pi" sym:free-of`)).code).toBe("E_COERCE");
    expect((await fail(`sym"x" "1a" sym:free-of`)).code).toBe("E_COERCE");
  });
});

describe("sym:poly-divmod", () => {
  const dm = (a: string, b: string): Promise<string> =>
    str(`sym"${a}" sym"${b}" "x" sym:poly-divmod`);

  test("vectors", async () => {
    expect(await dm("x^2-1", "x-1")).toBe("sym:1+x int:0");
    expect(await dm("x^3+2*x+5", "x^2+1")).toBe("sym:x sym:5+x");
    expect(await dm("x^2", "2*x+1")).toBe("sym:-1/4+1/2*x rat:1/4");
    expect(await dm("3", "x")).toBe("int:0 int:3");
    expect(await dm("x", "3")).toBe("sym:1/3*x int:0");
    expect(await dm("0", "x+1")).toBe("int:0 int:0");
  });

  test("division by zero and non-rational coefficients", async () => {
    expect((await fail(`sym"x" 0 "x" sym:poly-divmod`)).code).toBe("E_DIV_ZERO");
    expect((await fail(`sym"x" sym"x-x" "x" sym:poly-divmod`)).code).toBe("E_DIV_ZERO");
    for (const bad of ["a*x", "0.5*x+1", "2[m]*x", "x*i+1"]) {
      const err = await fail(`sym"${bad}" sym"x+1" "x" sym:poly-divmod`);
      expect(err.code, bad).toBe("E_TYPE");
      expect(err.message, bad).toMatch(/exact integers or fractions/);
    }
  });

  test("seeded: a = q*b + r exactly, and the degree of r is below the degree of b", async () => {
    const rng = createRng(0x9a11);
    const list = (deg: number): Q[] =>
      Array.from({ length: deg + 1 }, (_, k) =>
        k === deg ? q(rng.int(1, 9), rng.int(1, 6)) : q(rng.int(-12, 12), rng.int(1, 7)),
      );
    for (let n = 0; n < 50; n++) {
      const a = list(rng.int(0, 10));
      const b = list(rng.int(0, 5));
      const out = await str(
        `${fl(a)} "x" sym:from-coeffs ${fl(b)} "x" sym:from-coeffs "x" sym:poly-divmod ` +
          `"x" sym:coeffs swap "x" sym:coeffs swap`,
      );
      const [qq, rr] = parts(out) as [Q[], Q[]];
      const back = padd(pmul(qq, b), rr);
      expect(peq(back, a), `${fl(a)} / ${fl(b)}`).toBe(true);
      expect(rr.length === 1 && rr[0]?.n === 0n ? 0 : rr.length).toBeLessThan(b.length);
    }
  });
});

describe("sym:poly-gcd", () => {
  const gcd = (a: string, b: string): Promise<string> =>
    str(`sym"${a}" sym"${b}" "x" sym:poly-gcd`);

  test("vectors", async () => {
    expect(await gcd("x^2-1", "x^2+2*x+1")).toBe("sym:1+x");
    expect(await gcd("x^2+1", "x+1")).toBe("int:1");
    expect(await gcd("2*x+2", "6*x^2-6")).toBe("sym:1+x");
    expect(await gcd("(x-1)^2*(x+3)", "(x-1)*(x+3)^2")).toBe("sym:-3+x^2+2*x");
    expect(await gcd("x^3-1", "x^2-1")).toBe("sym:-1+x");
    expect(await gcd("x^4-1", "x^6-1")).toBe("sym:-1+x^2");
    expect(await gcd("0", "3*x+6")).toBe("sym:2+x");
    expect(await gcd("3*x+6", "0")).toBe("sym:2+x");
    expect(await gcd("0", "0")).toBe("int:0");
    expect(await gcd("5", "7")).toBe("int:1");
    expect(await gcd("5", "0")).toBe("int:1");
    expect(await gcd("(1/2)*x^2-1/2", "(1/3)*x+1/3")).toBe("sym:1+x");
  });

  test("seeded: the gcd divides both, and gcd(a*c, b*c) is the monic c*gcd(a, b)", async () => {
    const rng = createRng(0x6cd);
    const list = (deg: number): Q[] =>
      Array.from({ length: deg + 1 }, (_, k) =>
        k === deg ? q(rng.int(1, 5), rng.int(1, 3)) : q(rng.int(-6, 6), rng.int(1, 3)),
      );
    const mk = (a: Q[]): string => `${fl(a)} "x" sym:from-coeffs`;
    for (let n = 0; n < 40; n++) {
      const a = list(rng.int(0, 5));
      const b = list(rng.int(0, 5));
      const c = list(rng.int(0, 3));
      const [g] = parts(await str(`${mk(a)} ${mk(b)} "x" sym:poly-gcd "x" sym:coeffs`));
      const [gc] = parts(
        await str(`${mk(pmul(a, c))} ${mk(pmul(b, c))} "x" sym:poly-gcd "x" sym:coeffs`),
      );
      const g1 = g as Q[];
      // monic, and divides both (the remainder of the division is zero)
      expect(g1[g1.length - 1], `${fl(a)} ${fl(b)}`).toEqual(q(1, 1));
      for (const p of [a, b]) {
        const [, rem] = parts(
          await str(
            `${mk(p)} ${mk(g1)} "x" sym:poly-divmod "x" sym:coeffs swap "x" sym:coeffs swap`,
          ),
        );
        expect(rem).toEqual([q(0, 1)]);
      }
      // gcd(a*c, b*c) = monic(c * gcd(a, b))
      const want = monic(pmul(c, g1));
      expect(peq(gc as Q[], want), `${fl(a)} ${fl(b)} ${fl(c)}`).toBe(true);
    }
  });

  test("a non-rational coefficient is E_TYPE", async () => {
    expect((await fail(`sym"a*x" sym"x" "x" sym:poly-gcd`)).code).toBe("E_TYPE");
    expect((await fail(`sym"0.5*x" sym"x" "x" sym:poly-gcd`)).code).toBe("E_TYPE");
  });
});

describe("limits and the charge", () => {
  test("the degree cap is 256 and an expansion over 5000 products is refused", async () => {
    expect(await str(`sym"x^256" "x" sym:coeffs len`)).toBe("int:257");
    let err = await fail(`sym"x^257" "x" sym:coeffs`);
    expect(err.code).toBe("E_LIMIT_VALUE");
    expect(err.detail).toMatchObject({ limit: 256, value: 257, what: "degree" });
    err = await fail(`sym"(x+1)^300" "x" sym:coeffs`);
    expect(err.detail).toMatchObject({ limit: 256, what: "degree" });
    err = await fail(`sym"x^200*x^100" "x" sym:coeffs`);
    expect(err.code).toBe("E_LIMIT_VALUE");
    const big = Array.from({ length: 258 }, () => "1").join(" ");
    err = await fail(`{ ${big} } "x" sym:from-coeffs`);
    expect(err.detail).toMatchObject({ limit: 256, what: "degree" });
    // 80 terms times 80 terms is 6400 products
    const dense = (k: number): string =>
      Array.from({ length: k }, (_, i) => `x^${i + 1}`).join("+");
    err = await fail(
      `sym"(${dense(80)})*(${dense(80)})" "x" sym:coeffs`.replace("x^80)*", "x^80)*"),
    );
    expect(err.code).toBe("E_LIMIT_VALUE");
    expect(err.detail).toMatchObject({ limit: 5000, what: "terms" });
  });

  test("a degree-256 polynomial divides and has a gcd", async () => {
    const mk = (k: number): string =>
      `{ ${Array.from({ length: k + 1 }, (_, i) => (i % 3) + 1).join(" ")} } "x" sym:from-coeffs`;
    expect(
      await str(
        `${mk(256)} ${mk(100)} "x" sym:poly-divmod "x" sym:coeffs len swap "x" sym:coeffs len swap`,
      ),
    ).toBe("int:157 int:100");
    expect(await str(`${mk(256)} ${mk(256)} "x" sym:poly-gcd "x" sym:coeffs len`)).toBe("int:257");
  });

  test("the work cap and maxSteps stop a call", async () => {
    const err = await fail(`sym"(x+1)^200" "x" sym:coeffs len`, { maxSteps: 3_000 });
    expect(err.code).toBe("E_LIMIT_STEPS");
  });

  test("an expression over the node cap of the run is E_LIMIT_VALUE", async () => {
    const e = Array.from({ length: 20 }, (_, i) => `x^${i}`).join("+");
    const err = await fail(`sym"${e}" "x" sym:coeffs`, { maxValueBytes: 1024 });
    expect(err.code).toBe("E_LIMIT_VALUE");
  });

  test("the charge is deterministic: the same call, the same steps", async () => {
    const src = `{ 3 sym"1/2" -4 7 } "x" sym:from-coeffs { 1 2 5 } "x" sym:from-coeffs "x" sym:poly-gcd "x" sym:coeffs`;
    const a = await r.run(src);
    const b = await r.run(src);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.steps).toBe(b.steps);
  });
});

describe("the rewrite words under their sym: names", () => {
  const lib = `"[simplify]\\n?a+0 -> ?a\\n?a*1 -> ?a\\n[swap]\\n?a+?b -> ?b+?a\\n" symlib:parse`;
  const same = async (word: string, args: string): Promise<void> => {
    const a = await str(`${args} sym:${word}`);
    const b = await str(`${args} symlib:${word}`);
    expect(a, word).toBe(b);
    expect(a.startsWith("error"), `${word}: ${a}`).toBe(false);
  };

  test("each wrapper gives the same result as the symlib word", async () => {
    await same("match", `sym"x+a+b" "x+?y"`);
    await same("match", `sym"sin(x)" "sin(?u)"`);
    await same("rewrite-down", `sym"(x+0)*1" ${lib} "simplify"`);
    await same("rewrite-up", `sym"(x+0)*1" ${lib} "simplify"`);
    await same("rewrite", `sym"(x+0)*1+0" ${lib} "simplify"`);
  });

  test("the same errors", async () => {
    for (const w of ["rewrite-down", "rewrite-up", "rewrite"]) {
      const a = await fail(`sym"x" ${lib} "nope" sym:${w}`);
      const b = await fail(`sym"x" ${lib} "nope" symlib:${w}`);
      expect(a.code).toBe(b.code);
      expect(a.code).toBe("E_RANGE");
    }
  });
});
