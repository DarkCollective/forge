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
 * `sym:collect`, `sym:expand`, `sym:simplify`, `sym:simplify-with`, `sym:zero?` and the base library (M4.4): vectors for
 * each word and for each rule of the library, the rule table of MATH.md section 7.2 against the library text, the recorded
 * hash of the base library, idempotence and term-count properties on seeded random expressions, the limits, and the
 * determinism of the charge.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { makeEnv } from "../src/kernel/canon.js";
import type { Env } from "../src/kernel/canon.js";
import { parse } from "../src/kernel/parse.js";
import { CompiledRules } from "../src/kernel/rules.js";
import {
  EXPAND_MAX_POWER,
  collect,
  expand,
  expandTerms,
  expandedTermCount,
  simplify,
} from "../src/kernel/simplify.js";
import { MAX_EXPAND_TERMS, MAX_NODES } from "../src/kernel/types.js";
import type { RuleEntry, SymNode } from "../src/kernel/types.js";
import { baseLibrary } from "../src/kinds/symlib/base.js";
import { parseSymlib } from "../src/kinds/symlib/parse.js";
import { defaultOps } from "../src/kinds/sym/payload.js";
import { createRng } from "./helpers/rng.js";
import type { Rng } from "./helpers/rng.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

/** The text of the result of a word applied to an expression text (`sym:>str` lifts a demoted number). */
const run = (word: string, e: string): Promise<string> => r.text(`sym"${e}" ${word} sym:>str`);
const out = async (word: string, e: string): Promise<string> =>
  (await run(word, e)).replace(/^str:/, "");

// ---------------------------------------------------------------------------------------------------------------------
// The base library: its hash, its rule table, a vector per rule
// ---------------------------------------------------------------------------------------------------------------------

const BASE_HASH = "069afe4d5c32c7e366c9d1641849b9236275b03be363bf15bd98cc8946ec0bf2";

const docRules = (): { section: string; rule: string }[] => {
  const md = readFileSync(fileURLToPath(new URL("../../../docs/MATH.md", import.meta.url)), "utf8");
  const a = md.indexOf("<!-- base-rules:start -->");
  const b = md.indexOf("<!-- base-rules:end -->");
  expect(a).toBeGreaterThan(0);
  const rows = md
    .slice(a, b)
    .split("\n")
    .filter((l) => /^\| `/.test(l));
  return rows.map((l) => {
    const cells = l.split(/\s*\|\s*/);
    return {
      section: (cells[1] as string).replace(/`/g, ""),
      rule: (cells[2] as string).replace(/^`|`$/g, ""),
    };
  });
};

describe("the base library", () => {
  test("its hash is recorded (Gate M4)", () => {
    expect(baseLibrary().hash).toBe(BASE_HASH);
  });

  test("it has the sections expand, fn and simplify, and every entry but those of fn is a rule", () => {
    expect(baseLibrary().sections.map((s) => s.name)).toEqual(["expand", "fn", "simplify"]);
    for (const s of baseLibrary().sections)
      for (const e of s.entries) expect(e.kind).toBe(s.name === "fn" ? "fn" : "rule");
  });

  test("the rule table of MATH.md section 7.2 is the library text, rule for rule and in order", () => {
    const doc = docRules();
    const lib = baseLibrary();
    const fromDoc = new Map<string, string[]>();
    for (const { section, rule } of doc) {
      const text = parseSymlib(`[${section}]\n${rule}`).sections[0]?.entries[0]?.text as string;
      fromDoc.set(section, [...(fromDoc.get(section) ?? []), text]);
    }
    const ruleSections = lib.sections.filter((s) => s.name !== "fn");
    for (const s of ruleSections) {
      expect(fromDoc.get(s.name), s.name).toEqual(s.entries.map((e) => e.text));
    }
    expect([...fromDoc.keys()].sort()).toEqual(ruleSections.map((s) => s.name).sort());
  });
});

/** [section, rule as in the table, input, simplified or expanded]. One row at least per rule. */
const VECTORS: readonly (readonly [string, string, string, string])[] = [
  ["simplify", "sin(?u)^2 + cos(?u)^2 -> 1", "sin(x)^2+cos(x)^2", "1"],
  ["simplify", "sin(?u)^2 + cos(?u)^2 -> 1", "y+cos(x+1)^2+sin(x+1)^2", "1+y"],
  ["simplify", "?c*sin(?u)^2 + ?c*cos(?u)^2 -> ?c", "3*sin(x)^2+3*cos(x)^2", "3"],
  ["simplify", "?c*sin(?u)^2 + ?c*cos(?u)^2 -> ?c", "a*sin(x)^2+a*cos(x)^2", "a"],
  ["simplify", "1 - sin(?u)^2 -> cos(?u)^2", "1-sin(x)^2", "cos(x)^2"],
  ["simplify", "1 - cos(?u)^2 -> sin(?u)^2", "1-cos(x)^2", "sin(x)^2"],
  ["simplify", "cosh(?u)^2 - sinh(?u)^2 -> 1", "cosh(x)^2-sinh(x)^2", "1"],
  ["simplify", "sin(0) -> 0", "sin(0)", "0"],
  ["simplify", "cos(0) -> 1", "cos(0)", "1"],
  ["simplify", "tan(0) -> 0", "tan(0)", "0"],
  ["simplify", "asin(0) -> 0", "asin(0)", "0"],
  ["simplify", "atan(0) -> 0", "atan(0)", "0"],
  ["simplify", "sinh(0) -> 0", "sinh(0)", "0"],
  ["simplify", "cosh(0) -> 1", "cosh(0)", "1"],
  ["simplify", "tanh(0) -> 0", "tanh(0)", "0"],
  ["simplify", "sin(pi) -> 0", "sin(pi)", "0"],
  ["simplify", "cos(pi) -> -1", "cos(pi)", "-1"],
  ["simplify", "tan(pi) -> 0", "tan(pi)", "0"],
  ["simplify", "sin(pi/2) -> 1", "sin(pi/2)", "1"],
  ["simplify", "cos(pi/2) -> 0", "cos(pi/2)", "0"],
  ["simplify", "sin(?n) -> -sin(-?n) if num?(?n) and lt(?n, 0)", "sin(-3)", "-sin(3)"],
  ["simplify", "sin(?c*?u) -> -sin(-?c*?u) if num?(?c) and lt(?c, 0)", "sin(-2*x)", "-sin(2*x)"],
  ["simplify", "sin(?c*?u) -> -sin(-?c*?u) if num?(?c) and lt(?c, 0)", "sin(-x)", "-sin(x)"],
  ["simplify", "tan(?n) -> -tan(-?n) if num?(?n) and lt(?n, 0)", "tan(-3)", "-tan(3)"],
  ["simplify", "tan(?c*?u) -> -tan(-?c*?u) if num?(?c) and lt(?c, 0)", "tan(-x)", "-tan(x)"],
  [
    "simplify",
    "asin(?n) -> -asin(-?n) if num?(?n) and lt(?n, 0) and not lt(?n, -1)",
    "asin(-1/3)",
    "-asin(1/3)",
  ],
  ["simplify", "asin(?c*i) -> -asin(-?c*i) if num?(?c) and lt(?c, 0)", "asin(-2*i)", "-asin(2*i)"],
  ["simplify", "atan(?n) -> -atan(-?n) if num?(?n) and lt(?n, 0)", "atan(-2)", "-atan(2)"],
  [
    "simplify",
    "atan(?c*?u) -> -atan(-?c*?u) if num?(?c) and lt(?c, 0) and const?(?u) and neq(?u, i)",
    "atan(-pi)",
    "-atan(pi)",
  ],
  [
    "simplify",
    "atan(?c*i) -> -atan(-?c*i) if num?(?c) and lt(?c, 0) and gt(?c, -1)",
    "atan(-i/2)",
    "-atan(1/2*i)",
  ],
  ["simplify", "sinh(?n) -> -sinh(-?n) if num?(?n) and lt(?n, 0)", "sinh(-2)", "-sinh(2)"],
  ["simplify", "sinh(?c*?u) -> -sinh(-?c*?u) if num?(?c) and lt(?c, 0)", "sinh(-x)", "-sinh(x)"],
  ["simplify", "tanh(?n) -> -tanh(-?n) if num?(?n) and lt(?n, 0)", "tanh(-2)", "-tanh(2)"],
  ["simplify", "tanh(?c*?u) -> -tanh(-?c*?u) if num?(?c) and lt(?c, 0)", "tanh(-x)", "-tanh(x)"],
  ["simplify", "cos(?n) -> cos(-?n) if num?(?n) and lt(?n, 0)", "cos(-3)", "cos(3)"],
  ["simplify", "cos(?c*?u) -> cos(-?c*?u) if num?(?c) and lt(?c, 0)", "cos(-2*x)", "cos(2*x)"],
  ["simplify", "cosh(?n) -> cosh(-?n) if num?(?n) and lt(?n, 0)", "cosh(-3)", "cosh(3)"],
  ["simplify", "cosh(?c*?u) -> cosh(-?c*?u) if num?(?c) and lt(?c, 0)", "cosh(-x)", "cosh(x)"],
  ["simplify", "sin(asin(?u)) -> ?u", "sin(asin(x+1))", "1+x"],
  ["simplify", "cos(acos(?u)) -> ?u", "cos(acos(x))", "x"],
  ["simplify", "tan(atan(?u)) -> ?u", "tan(atan(2*x))", "2*x"],
  ["simplify", "exp(ln(?u)) -> ?u", "exp(ln(x+1))", "1+x"],
  ["simplify", "ln(exp(?n)) -> ?n if num?(?n)", "ln(exp(5))", "5"],
  ["simplify", "ln(exp(?n)) -> ?n if num?(?n)", "ln(exp(x))", "ln(exp(x))"],
  ["simplify", "sqrt(?u)^2 -> ?u", "sqrt(x+1)^2", "1+x"],
  ["simplify", "exp(0) -> 1", "exp(0)", "1"],
  ["simplify", "ln(1) -> 0", "ln(1)", "0"],
  ["simplify", "ln(e) -> 1", "ln(e)", "1"],
  ["simplify", "exp(?a)*exp(?b) -> exp(?a+?b)", "exp(x)*exp(y)", "exp(x+y)"],
  ["simplify", "exp(?u)^?n -> exp(?n*?u) if int?(?n)", "exp(x)*exp(x)*exp(x)", "exp(3*x)"],
  ["simplify", "sqrt(0) -> 0", "sqrt(0)", "0"],
  ["simplify", "sqrt(1) -> 1", "sqrt(1)", "1"],
  ["simplify", "abs(0) -> 0", "abs(0)", "0"],
  ["simplify", "abs(?n) -> ?n if num?(?n) and gt(?n, 0)", "abs(3)", "3"],
  ["simplify", "abs(?n) -> -?n if num?(?n) and lt(?n, 0)", "abs(-3)", "3"],
  ["simplify", "abs(abs(?u)) -> abs(?u)", "abs(abs(x))", "abs(x)"],
  ["simplify", "(?u^?a)^?n -> ?u^(?a*?n) if int?(?n)", "(x^y)^3", "x^(3*y)"],
  ["simplify", "1^?u -> 1", "1^x", "1"],
  ["simplify", "i^2 -> -1", "i*i", "-1"],
  ["simplify", "i^3 -> -i", "i^3", "-i"],
  ["simplify", "i^4 -> 1", "i^4", "1"],
  ["simplify", "i^-1 -> -i", "1/i", "-i"],
  ["simplify", "i^-2 -> -1", "i^-2", "-1"],
  ["simplify", "i^-3 -> i", "i^-3", "i"],
  ["simplify", "i^-4 -> 1", "i^-4", "1"],
  ["simplify", "i^?n -> i^(?n-4) if int?(?n) and gt(?n, 4)", "i^7", "-i"],
  ["simplify", "i^?n -> i^(?n+4) if int?(?n) and lt(?n, -4)", "i^-7", "i"],
  ["expand", "exp(?a+?b) -> exp(?a)*exp(?b)", "exp(x+y)", "exp(x)*exp(y)"],
  ["expand", "sin(2*?u) -> 2*sin(?u)*cos(?u)", "sin(2*x)", "2*cos(x)*sin(x)"],
  ["expand", "cos(2*?u) -> cos(?u)^2 - sin(?u)^2", "cos(2*x)", "cos(x)^2-sin(x)^2"],
  ["expand", "ln(?c*?u) -> ln(?c) + ln(?u) if num?(?c) and gt(?c, 0)", "ln(2*x)", "ln(2)+ln(x)"],
  ["expand", "ln(?c*?u) -> ln(?c) + ln(?u) if num?(?c) and gt(?c, 0)", "ln(-2*x)", "ln(-2*x)"],
];

describe("a vector for each rule of the base library", () => {
  test("every rule of the table has a vector and every vector names a rule of the table", () => {
    const canon = (section: string, rule: string): string =>
      parseSymlib(`[${section}]\n${rule}`).sections[0]?.entries[0]?.text as string;
    const have = new Set(VECTORS.map(([s, rule]) => `${s}: ${canon(s, rule)}`));
    const table = new Set(
      docRules().map(({ section, rule }) => `${section}: ${canon(section, rule)}`),
    );
    // the rules added after M4.4 have their vectors in baserules.test.ts (rules.vectors.json), the first 62 `simplify` rules here
    const later = new Set(
      (baseLibrary().sections.find((s) => s.name === "simplify")?.entries ?? [])
        .slice(62)
        .map((e) => `simplify: ${e.text}`),
    );
    expect([...table].filter((x) => !have.has(x) && !later.has(x))).toEqual([]);
    expect([...have].filter((x) => !table.has(x))).toEqual([]);
  });

  test.each(VECTORS)("%s: %s : %s gives %s", async (section, _rule, input, want) => {
    expect(await out(section === "expand" ? "sym:expand" : "sym:simplify", input)).toBe(want);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------------------------------------------------

describe("sym:collect", () => {
  test.each([
    ["x+x", "2*x"],
    ["2*x+3*x", "5*x"],
    ["x*x", "x^2"],
    ["x*x^2", "x^3"],
    ["x/x", "1"],
    ["x^2/x", "x"],
    ["x^a*x^b", "x^(a+b)"],
    ["2*x+3*x+y-y", "5*x"],
    ["x*y+y*x", "2*x*y"],
    ["x-x", "0"],
    ["sin(x)+2*sin(x)", "3*sin(x)"],
    ["(x+1)*(x+1)", "(1+x)^2"],
    ["sin(x*x)", "sin(x^2)"],
    ["x+1+x+2", "3+2*x"],
    ["2^(1/2)*2^(1/2)", "2"],
    ["1/2*x+1/3*x", "5/6*x"],
    ["x^600*x^600", "x^600*x^600"], // the exponent 1200 is over the limit: left as it is
    ["2[m]*x+3[m]*x", "5[m]*x"],
    ["2[m]*x+3[s]*x", "2[m]*x+3[s]*x"], // the units do not match: left apart
  ])("%s gives %s", async (e, want) => {
    expect(await out("sym:collect", e)).toBe(want);
  });

  test("a number stays a number, an equation is collected on both sides", async () => {
    expect(await r.text("3 sym:collect")).toBe("int:3");
    expect(await out("sym:collect", "x+x=y+y")).toBe("2*x=2*y");
  });
});

describe("sym:expand", () => {
  test.each([
    ["(x+1)*(x+1)", "1+x^2+2*x"],
    ["(x+1)^3", "1+x^3+3*x+3*x^2"],
    ["x*(x+1)", "x+x^2"],
    ["2*(x+y)", "2*x+2*y"],
    ["(x+1)*(x-1)", "-1+x+x^2-x"], // like terms are not combined: that is collect
    ["(2*x)^3", "8*x^3"],
    ["((x+1)*y)^2", "y^2+x^2*y^2+2*x*y^2"],
    ["sin(x*(x+1))", "sin(x+x^2)"],
    ["x*(x+1)=y*(y+1)", "x+x^2=y+y^2"],
    ["(x+1)^-2", "(1+x)^-2"],
    ["(x+1)^(1/2)", "(1+x)^(1/2)"],
    ["(a+b)^2", "a^2+b^2+2*a*b"],
  ])("%s gives %s", async (e, want) => {
    expect(await out("sym:expand", e)).toBe(want);
  });

  test("the like terms left by expand are combined by collect", async () => {
    expect(await r.text('sym"(x+1)*(x-1)" sym:expand sym:collect sym:>str')).toBe("str:-1+x^2");
  });
});

describe("sym:simplify", () => {
  test.each([
    ["x+x", "2*x"],
    ["sin(x)^2+cos(x)^2+1", "2"],
    ["2*(sin(x)^2+cos(x)^2)", "2"],
    ["sin(x)^2+cos(x)^2+sin(x)^2+cos(x)^2", "2"],
    ["exp(ln(x))*exp(ln(x))", "x^2"],
    ["sqrt(x)*sqrt(x)", "x"],
    ["(x^2)^3", "x^6"],
    ["x*x^-1+y-y", "1"],
    ["sin(0)+cos(0)", "1"],
    ["sin(x)", "sin(x)"],
    ["sqrt(x^2)", "sqrt(x^2)"], // not abs(x): that holds for real x only
  ])("%s gives %s", async (e, want) => {
    expect(await out("sym:simplify", e)).toBe(want);
  });
});

describe("sym:simplify-with", () => {
  test("uses the section simplify of the library it is given, and nothing else", async () => {
    const lib = 'symlib"[simplify]\nf(?u) -> ?u^2"';
    expect(await r.text(`sym"f(x)+sin(x)^2+cos(x)^2" ${lib} sym:simplify-with sym:>str`)).toBe(
      "str:x^2+cos(x)^2+sin(x)^2",
    );
  });
  test("the base library merged in keeps the base rules", async () => {
    const src =
      'sym"f(x)+sin(x)^2+cos(x)^2" symlib"[simplify]\nf(?u) -> ?u^2" symlib:base symlib:merge sym:simplify-with sym:>str';
    expect(await r.text(src)).toBe("str:1+x^2");
  });
  test("the base library gives simplify, a library without the section gives collect", async () => {
    expect(await r.text('sym"sin(x)^2+cos(x)^2" symlib:base sym:simplify-with')).toBe("int:1");
    expect(
      await r.text('sym"x+x+sin(x)^2+cos(x)^2" symlib"[a]\nx -> 1" sym:simplify-with sym:>str'),
    ).toBe("str:cos(x)^2+sin(x)^2+2*x");
  });
  test("a rule that loops is E_RANGE with the cycle", async () => {
    const res = await r.fail(
      'sym"f(x)" symlib"[simplify]\nf(?u) -> g(?u)\ng(?u) -> f(?u)" sym:simplify-with',
    );
    expect(res.error.code).toBe("E_RANGE");
    expect(res.error.detail.reason).toBe("cycle");
  });
  test("a value that is not a library is E_TYPE", async () => {
    expect((await r.fail('sym"x" 3 sym:simplify-with')).error.code).toBe("E_TYPE");
  });
});

describe("sym:zero?", () => {
  test.each([
    ["x-x", true],
    ["(x+1)^2-x^2-2*x-1", true], // needs expand and collect
    ["(x+y)*(x-y)-x^2+y^2", true],
    ["sin(x)^2+cos(x)^2-1", true],
    ["(x+1)^2-x^2-2*x", false],
    ["x", false],
    ["sin(x)", false],
    ["exp(x)*exp(y)-exp(x+y)", true],
    ["x=x", false],
    ["(x+1)^500-(x+1)^500", true],
    ["(x+1)^100-(x+1)^99*(x+1)-1", false], // expansion refused, not shown: false
  ])("%s is %s", async (e, want) => {
    expect(await r.text(`sym"${e}" sym:zero?`)).toBe(`bool:${want}`);
  });
  test("a number is lifted", async () => {
    expect(await r.text("0 sym:zero?")).toBe("bool:true");
    expect(await r.text("3 sym:zero?")).toBe("bool:false");
    expect(await r.text("0.0 sym:zero?")).toBe("bool:true");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Limits and the charge
// ---------------------------------------------------------------------------------------------------------------------

function kernelEnv(sink?: (n: number) => void): Env {
  return makeEnv(defaultOps(), { nodeCap: MAX_NODES, ...(sink ? { charge: sink } : {}) });
}
const tree = (env: Env, text: string): SymNode => parse(text, env);
const baseRules = (section: string): CompiledRules =>
  new CompiledRules(
    (baseLibrary().sections.find((s) => s.name === section)?.entries ?? []).filter(
      (e): e is RuleEntry => e.kind === "rule",
    ),
  );

describe("limits", () => {
  test("(x+1)^500 is refused before any work: the exponent of a sum is at most 64", async () => {
    const res = await r.fail('sym"(x+1)^500" sym:expand');
    expect(res.error.code).toBe("E_LIMIT_VALUE");
    expect(res.error.detail).toMatchObject({ limit: EXPAND_MAX_POWER, value: 500 });
    let charged = 0;
    const env = kernelEnv((n) => (charged += n));
    const t = tree(env, "(x+1)^500");
    const before = charged + 0;
    expect(() => expand(env, t)).toThrow();
    env.meter.flush();
    expect(charged - before).toBeLessThan(40);
  });

  test("the exponent 64 is expanded, 65 is refused; a monomial has no such limit", async () => {
    expect((await r.text('sym"(x+1)^64" sym:expand')).startsWith("sym:")).toBe(true);
    expect((await r.fail('sym"(x+1)^65" sym:expand')).error.code).toBe("E_LIMIT_VALUE");
    expect(await out("sym:expand", "(2*x)^100")).toBe(`${2n ** 100n}*x^100`);
  });

  test("a prediction above 5000 terms is refused before the terms are built", async () => {
    // (a+b+c+d)^30 has C(33,3) = 5456 terms; (a+b+c+d)^16 has C(19,3) = 969
    const bad = await r.fail('sym"(a+b+c+d)^30" sym:expand');
    expect(bad.error.code).toBe("E_LIMIT_VALUE");
    expect(bad.error.detail).toMatchObject({ limit: MAX_EXPAND_TERMS });
    expect((await r.text('sym"(a+b+c+d)^16" sym:expand')).startsWith("sym:")).toBe(true);
    // a product of two sums of 80 terms is 6400 terms
    const s80 = (v: string): string => Array.from({ length: 80 }, (_, i) => `${v}${i}`).join("+");
    expect((await r.fail(`sym"(${s80("a")})*(${s80("b")})" sym:expand`)).error.code).toBe(
      "E_LIMIT_VALUE",
    );
  });

  test("the work cap and maxSteps bound a call", async () => {
    const res = await r.fail('sym"(a+b+c+d)^16" sym:expand', undefined, { maxSteps: 2000 });
    expect(res.error.code).toBe("E_LIMIT_STEPS");
  });

  test("an operand over the node cap of an untrusted run is E_LIMIT_VALUE", async () => {
    const big = Array.from({ length: 6000 }, (_, i) => `x${i}`).join("+");
    expect((await r.text(`sym"${big}" sym:collect sym:>str drop 1`)).startsWith("int:")).toBe(true);
    const res = await r.fail(`sym"${big}" sym:collect`, undefined, { maxValueBytes: 100_000 });
    expect(res.error.code).toBe("E_LIMIT_VALUE");
  });
});

describe("the charge is a function of the input and the algorithm", () => {
  test("two runs of each word charge the same", () => {
    const total = (f: (env: Env, t: SymNode) => unknown, text: string): number => {
      let n = 0;
      const env = kernelEnv((k) => (n += k));
      f(env, tree(env, text));
      env.meter.flush();
      return n;
    };
    const cases: [string, (env: Env, t: SymNode) => unknown][] = [
      ["collect", (e, t) => collect(e, t)],
      ["expand", (e, t) => expand(e, t, baseRules("expand"))],
      ["simplify", (e, t) => simplify(e, t, baseRules("simplify"))],
    ];
    for (const [name, f] of cases) {
      const text = "(x+1)^4*(y-1)+sin(x)^2+cos(x)^2+2*x+3*x";
      const a = total(f, text);
      expect(a, name).toBeGreaterThan(0);
      expect(total(f, text), name).toBe(a);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Properties on seeded random expressions
// ---------------------------------------------------------------------------------------------------------------------

function genPoly(rng: Rng, depth: number): string {
  if (depth <= 0 || rng.int(0, 4) === 0) {
    return rng.pick(["a", "b", "c", "x", "x", "1", "2", "3", "(1/2)", "pi"]);
  }
  const p = genPoly(rng, depth - 1);
  switch (rng.int(0, 5)) {
    case 0:
      return `(${p}+${genPoly(rng, depth - 1)})`;
    case 1:
      return `(${p}-${genPoly(rng, depth - 1)})`;
    case 2:
    case 3:
      return `(${p}*${genPoly(rng, depth - 1)})`;
    case 4:
      return `(${p})^${rng.int(-1, 3)}`;
    default:
      return `${rng.pick(["sin", "cos", "exp", "abs"])}(${p})`;
  }
}

describe("properties (seeded)", () => {
  const CASES = 400;
  test("collect and simplify are idempotent", () => {
    const rng = createRng(0x51a1);
    const rules = baseRules("simplify");
    let done = 0;
    for (let i = 0; i < CASES; i++) {
      const text = genPoly(rng, rng.int(1, 4));
      const env = kernelEnv();
      let e: SymNode;
      try {
        e = tree(env, text);
      } catch {
        continue;
      }
      const c = collect(env, e);
      expect(collect(env, c) === c || collect(env, c).h === c.h, `collect ${text}`).toBe(true);
      const s = simplify(env, e, rules);
      const s2 = simplify(env, s, rules);
      expect(s2.h === s.h && s2.n === s.n, `simplify ${text}: ${s.h} then ${s2.h}`).toBe(true);
      done++;
    }
    expect(done).toBeGreaterThan(CASES * 0.8);
  });

  test("simplify is idempotent on expressions built from the rule patterns", () => {
    const rng = createRng(0x77);
    const rules = baseRules("simplify");
    const atoms = ["x", "y", "2*x", "x+1", "pi", "-x", "-2"];
    const shapes = [
      (u: string, v: string) => `sin(${u})^2+cos(${u})^2+${v}`,
      (u: string, v: string) => `1-sin(${u})^2+${v}*cos(${u})`,
      (u: string, v: string) => `exp(${u})*exp(${v})*exp(${u})`,
      (u: string, v: string) => `sin(${u})*sin(${v})+cos(${u})^2`,
      (u: string, v: string) => `i^(${rng.int(-9, 9)})*${u}+${v}`,
      (u: string, v: string) => `abs(${u})+abs(abs(${v}))`,
      (u: string, v: string) => `tan(atan(${u}))+sqrt(${v})^2`,
    ];
    for (let i = 0; i < 200; i++) {
      const text = rng.pick(shapes)(rng.pick(atoms), rng.pick(atoms));
      const env = kernelEnv();
      const s = simplify(env, tree(env, text), rules);
      const s2 = simplify(env, s, rules);
      expect(s2.h === s.h && s2.n === s.n, text).toBe(true);
    }
  });

  test("the predicted number of terms is exactly the number built, and the sum has no more arguments", () => {
    const rng = createRng(0xe4a);
    let checked = 0;
    for (let i = 0; i < CASES; i++) {
      const text = genPoly(rng, rng.int(1, 4));
      const env = kernelEnv();
      let e: SymNode;
      try {
        e = tree(env, text);
      } catch {
        continue;
      }
      let predicted: bigint;
      try {
        predicted = expandedTermCount(env, e);
      } catch (err) {
        expect((err as { code?: string }).code, text).toBe("E_LIMIT_VALUE");
        continue;
      }
      const built = expandTerms(env, e);
      expect(BigInt(built.length), text).toBe(predicted);
      const result = expand(env, e);
      const args = result.t === "add" ? result.args.length : 1;
      expect(args <= built.length, text).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(CASES * 0.6);
  });

  test("the term count of a power of a sum is the multinomial count", () => {
    for (const [m, k] of [
      [2, 5],
      [3, 4],
      [4, 6],
      [5, 3],
    ] as const) {
      const sum = Array.from({ length: m }, (_, i) => `v${i}`).join("+");
      const env = kernelEnv();
      const expected = BigInt(
        [...Array(k).keys()].reduce((acc, j) => (acc * BigInt(m + j)) / BigInt(j + 1), 1n),
      );
      expect(expandedTermCount(env, tree(env, `(${sum})^${k}`))).toBe(expected);
      expect(expandTerms(env, tree(env, `(${sum})^${k}`)).length).toBe(Number(expected));
    }
  });

  const close = (a: number, b: number): boolean =>
    Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

  test("collect, expand and simplify keep the value (compared as floats at a point)", async () => {
    const rng = createRng(0xf10a);
    let compared = 0;
    for (let i = 0; i < 250; i++) {
      const text = genPoly(rng, rng.int(1, 3));
      const x = rng.int(1, 9);
      const env = `{ { "a" 2 } { "b" 3 } { "c" 5 } { "x" ${x} } } >record`;
      const val = async (pre: string): Promise<number | undefined> => {
        const res = await r.run(`sym"${text}" ${pre} ${env} sym:eval math:>num`);
        if (!res.ok) return undefined;
        const top = res.stack[res.stack.length - 1];
        return top?.tag === "num" ? top.v : undefined;
      };
      const base = await val("");
      if (base === undefined || !Number.isFinite(base) || Math.abs(base) > 1e8) continue;
      for (const word of ["sym:collect", "sym:expand", "sym:simplify"]) {
        const got = await val(word);
        if (got === undefined) continue; // the rewritten form may be undefined where the original is not (and the reverse)
        expect(close(got, base), `${word} ${text}: ${got} vs ${base}`).toBe(true);
        compared++;
      }
    }
    expect(compared).toBeGreaterThan(300);
  }, 120_000);
});
