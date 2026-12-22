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

import { beforeAll, describe, expect, test } from "vitest";
import { MAX_LINES, layoutLines } from "../src/kernel/layout.js";
import { MAX_NODES } from "../src/kernel/types.js";
import { defaultOps, parsePayload } from "../src/kinds/sym/payload.js";
import { makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  r = await makeRunner();
});

const lay = (src: string, width = 80): string[] =>
  layoutLines(defaultOps(), parsePayload(src).root, width);

describe("the rules (vectors)", () => {
  const vectors: readonly (readonly [string, readonly string[]])[] = [
    ["x*y^-1", [" x", "───", " y"]],
    ["(x+1)/(x-1)", [" 1 + x", "────────", " -1 + x"]],
    ["-x/y", ["  x", "-───", "  y"]],
    ["1/2*x", [" x", "───", " 2"]],
    ["x^-1", [" 1", "───", " x"]],
    ["x^-2*y", [" y", "────", "  2", " x"]],
    ["x^(y^2)", ["  2", " y", "x"]],
    ["(x+1)^2", ["       2", "(1 + x)"]],
    ["pi*r^2", ["   2", "π·r"]],
    ["sqrt(x+1)", [" ─────", "√1 + x"]],
    ["x^(1/2)", [" ─", "√x"]],
    ["sin(x/y)=1/2", ["   / x \\    1", "sin|───| = ───", "   \\ y /    2"]],
    ["abs(x-1)", ["|-1 + x|"]],
    ["a-b-(c+d)*e", ["a - b - e·(c + d)"]],
    ["2[m]*x", ["2[m]·x"]],
    ["x^2+3*x-1/2", ["  1     2", "-─── + x  + 3·x", "  2"]],
  ];
  for (const [src, lines] of vectors) {
    test(src, () => expect(lay(src)).toEqual(lines));
  }

  test("a nested fraction and a power of a fraction grow the parentheses", () => {
    const l = lay("(x/y)^2");
    expect(l).toHaveLength(4);
    expect(l.join("\n")).toContain("/");
    expect(l.join("\n")).toContain("\\");
  });

  test("the same expression and width give the same lines", () => {
    expect(lay("x^2/(y+1)+sqrt(z)")).toEqual(lay("x^2/(y+1)+sqrt(z)"));
  });
});

describe("width", () => {
  const sum = Array.from({ length: 40 }, (_, i) => `a${i}`).join("+");

  test("a sum wider than the width wraps between terms, each continuation starts with its operator", () => {
    const l = lay(sum, 40);
    expect(l.length).toBeGreaterThan(1);
    for (const line of l) expect(line.length).toBeLessThanOrEqual(40);
    for (const line of l.slice(1)) expect(line).toMatch(/^[+-] /);
    // nothing lost: every term is still there
    for (let i = 0; i < 40; i++) expect(l.join(" ")).toContain(`a${i}`);
  });

  test("an equation wraps before its right side", () => {
    const l = lay(`${sum}=y`, 40);
    for (const line of l) expect(line.length).toBeLessThanOrEqual(40);
    expect(l.at(-1)).toMatch(/= y$/);
    expect(l.slice(0, -1).some((x) => x.includes("="))).toBe(false);
  });

  test("a single factor wider than the width is cut with an ellipsis", () => {
    expect(lay("abcdefghijklmnopqrstuvwxyz", 8)).toEqual(["abcdefg…"]);
    expect(lay("abcdefghijklmnopqrstuvwxyz*y", 12)).toEqual(["abcdefghijk…"]);
  });

  test("a tall term that is too wide is cut line by line", () => {
    const l = lay("(aaaaaaaaaa+bbbbbbbbbb)/(cccccccccc+dddddddddd)", 8);
    for (const line of l) expect(line.length).toBeLessThanOrEqual(8);
    expect(l.some((x) => x.endsWith("…"))).toBe(true);
  });

  test("the edges 8 and 512 are accepted, and nothing is longer than the cap", () => {
    for (const w of [8, 512]) {
      for (const line of lay(sum, w)) expect(line.length).toBeLessThanOrEqual(w);
    }
    expect(lay("x", 8)).toEqual(["x"]);
  });

  test("the words refuse a width outside 8 to 512 with E_RANGE, and show the lines inside it", async () => {
    for (const w of [7, 513, 0, -1]) {
      expect((await r.fail(`sym"x" ${w} symlayout:layout`)).error.code).toBe("E_RANGE");
    }
    expect(await r.text('sym"x/y" 8 symlayout:layout')).toBe("[str: x str:─── str: y]");
    expect(await r.text("3 8 symlayout:layout")).toBe("[str:3]");
    expect((await r.fail('"x" 80 symlayout:layout')).error.code).toBe("E_TYPE");
  });

  test("a surrogate pair is never split by a cut", () => {
    const l = lay(`${"𝑥".repeat(20)}*y^2`, 9);
    for (const line of l) expect(line).not.toMatch(/[\ud800-\udbff]…$/);
  });
});

describe("hostile and huge trees", () => {
  const tower = (k: number): string => {
    let s = "x";
    for (let i = 0; i < k; i++) s = `1/(1+${s})`;
    return s;
  };

  test("a tower of fractions is laid out within the cap, with no recursion", () => {
    const l = layoutLines(defaultOps(), parsePayload(tower(60)).root, 80);
    for (const line of l) expect(line.length).toBeLessThanOrEqual(80);
    expect(l.length).toBeLessThanOrEqual(MAX_LINES);
  });

  test("a tower too tall for the cell limit is E_LIMIT_VALUE, not a huge picture", () => {
    const root = parsePayload(tower(240)).root;
    expect(() => layoutLines(defaultOps(), root, 80)).toThrowError(
      expect.objectContaining({
        code: "E_LIMIT_VALUE",
        detail: expect.objectContaining({ what: "layout cells" }),
      }),
    );
  });

  test("a tree of the node cap is laid out in bounded lines, or refused with the cell limit", () => {
    const terms = Array.from({ length: Math.floor(MAX_NODES / 4) }, (_, i) => `x${i}*y`).join("+");
    const p = parsePayload(terms);
    const l = layoutLines(defaultOps(), p.root, 512);
    expect(l.length).toBeLessThanOrEqual(MAX_LINES);
    for (const line of l) expect(line.length).toBeLessThanOrEqual(512);
  });

  test("charges work for the nodes and lines", () => {
    let charged = 0;
    layoutLines(defaultOps(), parsePayload("x^2/(y+1)+z").root, 80, (n) => (charged += n));
    expect(charged).toBeGreaterThan(5);
  });

  test("the word charges and honours the step limit", async () => {
    const e = await r.fail(
      `sym"${Array.from({ length: 300 }, (_, i) => `x${i}`).join("+")}" 80 symlayout:layout`,
      undefined,
      {
        maxSteps: 50,
      },
    );
    expect(e.error.code).toBe("E_LIMIT_STEPS");
  });
});
