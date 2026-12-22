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
 * The contract file of the symbolic kernel (`src/kernel/types.ts`, MATH.md sections 6.3, 7.2 and 10): the limits have the
 * values the document gives, the charge weights and the work cap behave as section 4.3 says, every exported constant and
 * function is documented, and the payload types hold the shapes of section 6.3 (checked by compiling values of them).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_LIMITS } from "@forge/lang";
import { describe, expect, test } from "vitest";
import * as types from "../src/kernel/types.js";
import type {
  AddNode,
  Cond,
  EqNode,
  FnEntry,
  LambdaNode,
  PowNode,
  RuleEntry,
  SymNode,
  SymPayload,
  SymlibPayload,
  ValNode,
  VarNode,
} from "../src/kernel/types.js";
import { int } from "@forge/lang";

const source = readFileSync(
  fileURLToPath(new URL("../src/kernel/types.ts", import.meta.url)),
  "utf8",
);

describe("the limits (MATH.md section 10)", () => {
  test("have the values the document gives", () => {
    expect(types.MAX_TEXT).toBe(64 * 1024);
    expect(types.MAX_NODES).toBe(20_000);
    expect(types.MAX_NODES_UNTRUSTED).toBe(10_000);
    expect(types.MAX_DEPTH).toBe(500);
    expect(types.MAX_POW_EXPONENT).toBe(1_000);
    expect(types.MAX_EXPAND_TERMS).toBe(5_000);
    expect(types.MAX_REWRITE_PASSES).toBe(1_000);
    expect(types.MAX_EXPAND_DEPTH).toBe(100);
    expect(types.MAX_SECTIONS).toBe(64);
    expect(types.MAX_ENTRIES).toBe(4_096);
    expect(types.MAX_NAME).toBe(64);
  });

  test("an untrusted run is held to the smaller node cap, as the matrix cap is", () => {
    expect(types.nodeCap({ maxValueBytes: DEFAULT_LIMITS.maxValueBytes })).toBe(types.MAX_NODES);
    expect(types.nodeCap({ maxValueBytes: DEFAULT_LIMITS.maxValueBytes - 1 })).toBe(
      types.MAX_NODES_UNTRUSTED,
    );
    expect(types.MAX_NODES_UNTRUSTED).toBeLessThan(types.MAX_NODES);
  });
});

describe("the budget (MATH.md sections 4.3 and 6.3)", () => {
  test("the work cap is min(2 000 000, maxSteps)", () => {
    expect(types.WORK_CAP).toBe(2_000_000);
    expect(types.workCap({ maxSteps: 10_000_000 })).toBe(2_000_000);
    expect(types.workCap({ maxSteps: 500 })).toBe(500);
    expect(types.workCap({ maxSteps: 2_000_000 })).toBe(2_000_000);
    expect(types.workCap(DEFAULT_LIMITS)).toBe(Math.min(2_000_000, DEFAULT_LIMITS.maxSteps));
  });

  test("a big-integer operation costs 1 + ceil(bits / 64)", () => {
    expect(types.bigOpCost(0)).toBe(1);
    expect(types.bigOpCost(1)).toBe(2);
    expect(types.bigOpCost(64)).toBe(2);
    expect(types.bigOpCost(65)).toBe(3);
    expect(types.bigOpCost(65_536)).toBe(1 + 1024);
  });

  test("every weight is a positive integer, and the table is frozen", () => {
    expect(Object.isFrozen(types.CHARGE)).toBe(true);
    for (const [name, w] of Object.entries(types.CHARGE)) {
      expect(Number.isInteger(w) && w >= 1, name).toBe(true);
    }
    expect(types.WHERE).toBe("sym");
  });
});

describe("the vocabulary of the nodes", () => {
  test("constants, built-ins and unevaluated forms are disjoint and reserved", () => {
    expect([...types.CONST_NAMES]).toEqual(["pi", "e", "i"]);
    const all = [...types.CONST_NAMES, ...types.BUILTIN_FNS, ...types.UNEVALUATED_FNS];
    expect(new Set(all).size).toBe(all.length);
    expect(types.RESERVED_NAMES.size).toBe(all.length);
  });

  test("names: the grammar, and the pattern variable", () => {
    for (const n of ["x", "_t", "x1", "αβ", "Foo_bar2"]) expect(types.NAME_RE.test(n)).toBe(true);
    for (const n of ["", "1x", "x-y", "?x", "x y"]) expect(types.NAME_RE.test(n)).toBe(false);
    expect(types.PATTERN_NAME_RE.test("?x")).toBe(true);
    expect(types.PATTERN_NAME_RE.test("x")).toBe(false);
    expect(types.PATTERN_NAME_RE.test("?")).toBe(false);
  });

  test("the sort classes are in the order of SYMBOLIC.md section 3.2 rule 3", () => {
    const c = types.SORT_CLASS;
    const order = [c.number, c.cplx, c.const, c.var, c.qty, c.pow, c.fn, c.mul, c.add, c.eq];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(new Set(order).size).toBe(order.length);
  });

  test("rule conditions use a closed predicate set", () => {
    expect(Object.keys(types.PRED_ARITY).sort()).toEqual(
      ["const?", "free", "gt", "int?", "lt", "neq", "num?", "rat?"].sort(),
    );
  });

  test("the sections the kernel reads", () => {
    expect([...types.KERNEL_SECTIONS]).toEqual(["fn", "simplify", "expand"]);
  });
});

describe("the payload types have the shapes of MATH.md section 6.3", () => {
  // These values compile only if the types allow them; the assertions check the cached fields a walker relies on.
  const v = (name: string): VarNode => ({ t: "var", name, h: 1, n: 1 });
  const x = v("x");
  const two: ValNode = { t: "val", v: int(2), h: 2, n: 1 };
  const sum: AddNode = { t: "add", args: [two, x], h: 3, n: 3 };
  const pw: PowNode = { t: "pow", args: [x, two], h: 4, n: 3 };
  const eq: EqNode = { t: "eq", args: [sum, pw], h: 5, n: 7 };
  const lam: LambdaNode = { t: "lambda", params: ["x"], body: pw, h: 6, n: 4 };
  const nodes: SymNode[] = [x, two, sum, pw, eq, lam];

  test("every node kind of the section is a member of the union, with a hash and a count", () => {
    expect(new Set(nodes.map((n) => n.t))).toEqual(
      new Set(["var", "val", "add", "pow", "eq", "lambda"]),
    );
    for (const n of nodes) expect(n.n).toBeGreaterThanOrEqual(1);
  });

  test("the payload caches the hash, the node count, the depth and the byte size", () => {
    const p: SymPayload = {
      root: eq,
      hash: eq.h,
      nodes: eq.n,
      depth: 3,
      bytes: 7 * types.NODE_BYTES,
    };
    expect(Object.keys(p).sort()).toEqual(["bytes", "depth", "hash", "nodes", "root"]);
  });

  test("a library: sections of ordered rules and function definitions, a canonical text and a hash", () => {
    const cond: Cond = { c: "not", arg: { c: "pred", name: "free", args: [x, x] } };
    const rule: RuleEntry = {
      kind: "rule",
      lhs: x,
      rhs: two,
      cond,
      text: "x -> 2 if not(free(x, x))",
    };
    const fn: FnEntry = { kind: "fn", name: "f", params: ["?a"], body: x, text: "fn f(?a) = x" };
    const lib: SymlibPayload = {
      sections: [
        { name: "fn", entries: [fn] },
        { name: "simplify", entries: [rule] },
      ],
      text: "",
      hash: "",
      entries: 2,
      bytes: 0,
    };
    expect(lib.sections.map((s) => s.name)).toEqual(["fn", "simplify"]);
  });
});

describe("every export is documented", () => {
  test("a doc comment stands directly above each exported constant, function and interface", () => {
    const lines = source.split("\n");
    const missing: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const m = /^export (?:const|function|interface) (\w+)/.exec(lines[i] ?? "");
      if (!m) continue;
      // walk up over blank-free lines to a closing comment
      let j = i - 1;
      while (j >= 0 && /^(?:\s*\| |\s*export type \w+ = $)/.test(lines[j] ?? "")) j--;
      const prev = (lines[j] ?? "").trim();
      if (!prev.endsWith("*/") && !prev.startsWith("//")) missing.push(m[1] ?? "");
    }
    // the second of a pair of constants documented by one comment is allowed (MAX_LAYOUT_WIDTH/MIN_LAYOUT_WIDTH,
    // MAX_SECTIONS/MAX_ENTRIES/MAX_LINE): they are listed here so a new undocumented one still fails
    expect(
      missing.filter((n) => !["MIN_LAYOUT_WIDTH", "MAX_ENTRIES", "MAX_LINE"].includes(n)),
    ).toEqual([]);
  });
});
