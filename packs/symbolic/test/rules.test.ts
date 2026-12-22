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
 * The rewrite engine (`src/kernel/rules.ts`): the matcher modulo C1', the conditions, the three strategies, cycle
 * detection and the budget. The kernel is driven directly (the words are in `symlib.test.ts`).
 */
import { ForgeError } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { makeEnv } from "../src/kernel/canon.js";
import type { Env } from "../src/kernel/canon.js";
import { parse } from "../src/kernel/parse.js";
import { printNode } from "../src/kernel/print.js";
import {
  CompiledRules,
  Matcher,
  evalCond,
  matchAll,
  rewriteDown,
  rewriteFixpoint,
  rewriteNode,
  rewriteUp,
  substitute,
} from "../src/kernel/rules.js";
import { CYCLE_WINDOW, MAX_MATCHES, MAX_NODES, MAX_REWRITE_PASSES } from "../src/kernel/types.js";
import type { RuleEntry, SymNode } from "../src/kernel/types.js";
import { defaultOps } from "../src/kinds/sym/payload.js";
import { parseSymlib } from "../src/kinds/symlib/parse.js";
import { loadRuntime } from "./helpers/runtime.js";

// the math and qty kinds, which the leaves of an expression need, are registered by the real loader
beforeAll(async () => {
  await loadRuntime();
});

const ops = defaultOps();
const env = (o: { workCap?: number; charge?: (n: number) => void } = {}): Env =>
  makeEnv(ops, { nodeCap: MAX_NODES, allowPattern: true, ...o });
const P = (text: string, e: Env = env()): SymNode => parse(text, e);
const T = (n: SymNode): string => printNode(ops, n);

/** The matches of a pattern against a text as sorted `?x=text` lines, plus the rest when there is one. */
function matches(pattern: string, subject: string): string[] {
  const e = env();
  return matchAll(e, P(pattern, e), P(subject, e)).map((s) => {
    const parts = [...s.bindings]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k}=${T(v)}`);
    if (s.rest.length > 0) parts.push(`rest=${s.rest.map(T).join("|")}`);
    return parts.join(" ");
  });
}

/** The rules of a section of a library text. */
function rulesOf(text: string, section = "r"): CompiledRules {
  const lib = parseSymlib(`[${section}]\n${text}`);
  const s = lib.sections.find((x) => x.name === section);
  return new CompiledRules((s?.entries ?? []).filter((x): x is RuleEntry => x.kind === "rule"));
}

describe("matching modulo commutativity and associativity", () => {
  test("a pattern variable matches anything, and the same one twice must match the same thing", () => {
    expect(matches("?x", "a+b")).toEqual(["?x=a+b"]);
    expect(matches("sin(?x)", "sin(a*b)")).toEqual(["?x=a*b"]);
    expect(matches("?x+?x", "a+a")).toEqual(["?x=a"]);
    expect(matches("?x+?x", "a+b")).toEqual([]);
    expect(matches("f(?x,?x)", "f(1,1)")).toEqual(["?x=1"]);
    expect(matches("f(?x,?x)", "f(1,2)")).toEqual([]);
    expect(matches("f(?x,?y)", "f(a,b)")).toEqual(["?x=a ?y=b"]);
    expect(matches("g(?x)", "f(a)")).toEqual([]);
  });

  test("an exact term of a sum is found in any position (commutativity)", () => {
    expect(matches("x+?y", "x+a")).toEqual(["?y=a"]);
    expect(matches("x+?y", "a+x")).toEqual(["?y=a"]);
    expect(matches("?a*x", "x*3")).toEqual(["?a=3"]);
    expect(matches("sin(?u)^2+cos(?u)^2", "cos(t)^2+sin(t)^2")).toEqual(["?u=t"]);
    expect(matches("sin(?u)^2+cos(?u)^2", "cos(t)^2+sin(s)^2")).toEqual([]);
  });

  test("a bare variable takes a share of the rest (associativity)", () => {
    expect(matches("x+?y", "x+a+b")).toEqual(["?y=a+b"]);
    expect(matches("x*?y", "x*a*b")).toEqual(["?y=a*b"]);
    expect(matches("?a+?b", "x+y")).toEqual(["?a=x ?b=y", "?a=y ?b=x"]);
    // largest share first, in canonical argument order; every distinct split once
    expect(matches("?a+?b", "x+y+z")).toEqual([
      "?a=x+y ?b=z",
      "?a=x+z ?b=y",
      "?a=x ?b=y+z",
      "?a=y+z ?b=x",
      "?a=y ?b=x+z",
      "?a=z ?b=x+y",
    ]);
    // equal arguments are counted once
    expect(matches("?a+?b", "x+x+z")).toEqual([
      "?a=2*x ?b=z".replace("2*x", "x+x"),
      "?a=x+z ?b=x",
      "?a=x ?b=x+z",
      "?a=z ?b=x+x",
    ]);
  });

  test("a bare variable that is bound elsewhere in the same node must find its value there", () => {
    expect(matches("?x+?x*2", "a+a*2")).toEqual(["?x=a"]);
    expect(matches("?x+?x*2", "a+b*2")).toEqual([]);
    expect(matches("?x+f(?x)", "a+f(a)")).toEqual(["?x=a"]);
    expect(matches("?x+f(?x)", "a+f(b)")).toEqual([]);
    // a variable bound to a sum removes all its terms
    expect(matches("f(?x)+?x+?y", "f(a+b)+a+b+c")).toEqual(["?x=a+b ?y=c"]);
  });

  test("sub-patterns of a sum or product are matched against distinct arguments", () => {
    expect(matches("?a*?x+?a*?y", "2*p+2*q")).toEqual(["?a=2 ?x=p ?y=q", "?a=2 ?x=q ?y=p"]);
    expect(matches("f(?u)+f(?v)", "f(a)+f(b)")).toEqual(["?u=a ?v=b", "?u=b ?v=a"]);
    expect(matches("f(?u)+f(?v)", "f(a)+g(b)")).toEqual([]);
  });

  test("a root sum or product with no bare variable may match some of the terms, and the rest is returned", () => {
    expect(matches("sin(?u)^2+cos(?u)^2", "sin(x)^2+cos(x)^2+y")).toEqual(["?u=x rest=y"]);
    expect(matches("x*y", "x*y*z")).toEqual(["rest=z"]);
    expect(matches("x+y", "x+y")).toEqual([""]);
    // a nested sum must match exactly
    expect(matches("f(x+y)", "f(x+y+z)")).toEqual([]);
    expect(matches("x+y+z", "x+y")).toEqual([]);
  });

  test("a number leaf matches the same number only", () => {
    expect(matches("2*?x", "2*y")).toEqual(["?x=y"]);
    expect(matches("2*?x", "3*y")).toEqual([]);
    expect(matches("f(1)", "f(1.0)")).toEqual([]);
    expect(matches("?x^2", "(a+b)^2")).toEqual(["?x=a+b"]);
    expect(matches("?x^2", "a^3")).toEqual([]);
  });

  test("the order of the matches is fixed: it does not depend on the order the subject was written in", () => {
    const a = matches("?a+?b+c", "p+q+r+c+s");
    const b = matches("?a+?b+c", "s+c+r+q+p");
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(10);
  });

  test("at the edge: exactly MAX_MATCHES matches is returned whole, one more is E_LIMIT_VALUE with the detail", () => {
    // the number of splits of a sum into two non-empty shares is the product of (copies + 1) over the distinct terms, less 2
    const sum = (a: number, b: number): string =>
      [...Array.from({ length: a }, () => "x"), ...Array.from({ length: b }, () => "y")].join("+");
    expect(matches("?a+?b", sum(15, 15)).length).toBe(16 * 16 - 2); // 254, under the cap
    const e = env();
    const at = (a: number, b: number): number => matchAll(e, P("?a+?b", e), P(sum(a, b), e)).length;
    expect(at(1, 127)).toBe(2 * 128 - 2);
    // 258 - 2 = 256: copies (1, 2, 42) of three terms
    const three = `a+${"b+".repeat(2)}${Array.from({ length: 42 }, () => "c").join("+")}`;
    expect(matchAll(e, P("?a+?b", e), P(three, e)).length).toBe(MAX_MATCHES);
    // 7 * 37 - 2 = 257: one more than the cap
    let err: unknown;
    try {
      matchAll(e, P("?a+?b", e), P(sum(6, 36), e));
    } catch (x) {
      err = x;
    }
    expect(err).toBeInstanceOf(ForgeError);
    const f = err as ForgeError;
    expect(f.code).toBe("E_LIMIT_VALUE");
    expect(f.detail).toMatchObject({ limit: MAX_MATCHES, value: MAX_MATCHES + 1, what: "matches" });
  });
});

describe("conditions", () => {
  const cond = (rule: string, subject: string): string => {
    const rules = rulesOf(rule);
    const e = env();
    const out = rewriteNode(e, rules, P(subject, e));
    return out === undefined ? "no" : T(out);
  };

  test("num?, int?, rat?, const?", () => {
    expect(cond("f(?a) -> 1 if num?(?a)", "f(3)")).toBe("1");
    expect(cond("f(?a) -> 1 if num?(?a)", "f(x)")).toBe("no");
    expect(cond("f(?a) -> 1 if num?(?a)", "f(2[m])")).toBe("no"); // a quantity is not a number leaf
    expect(cond("f(?a) -> 1 if int?(?a)", "f(3)")).toBe("1");
    expect(cond("f(?a) -> 1 if int?(?a)", "f(3.0)")).toBe("no");
    expect(cond("f(?a) -> 1 if rat?(?a)", "f(1/2)")).toBe("1");
    expect(cond("f(?a) -> 1 if rat?(?a)", "f(0.5)")).toBe("no");
    expect(cond("f(?a) -> 1 if const?(?a)", "f(pi)")).toBe("1");
    expect(cond("f(?a) -> 1 if const?(?a)", "f(x)")).toBe("no");
  });

  test("free(e, x): no variable of x occurs in e", () => {
    expect(cond("f(?c, ?x) -> 1 if free(?c, ?x)", "f(a+b, x)")).toBe("1");
    expect(cond("f(?c, ?x) -> 1 if free(?c, ?x)", "f(a+x, x)")).toBe("no");
    expect(cond("f(?c, ?x) -> 1 if free(?c, ?x)", "f(2, x)")).toBe("1");
  });

  test("neq, lt, gt compare exactly; a non-number makes lt and gt false", () => {
    expect(cond("f(?a,?b) -> 1 if neq(?a, ?b)", "f(x,y)")).toBe("1");
    expect(cond("f(?a,?b) -> 1 if neq(?a, ?b)", "f(x,x)")).toBe("no");
    expect(cond("f(?a,?b) -> 1 if lt(?a, ?b)", "f(1,2)")).toBe("1");
    expect(cond("f(?a,?b) -> 1 if lt(?a, ?b)", "f(2,1)")).toBe("no");
    expect(cond("f(?a,?b) -> 1 if lt(?a, ?b)", "f(1,1.0)")).toBe("no");
    expect(cond("f(?a,?b) -> 1 if lt(?a, ?b)", "f(1/3,0.34)")).toBe("1");
    expect(cond("f(?a,?b) -> 1 if gt(?a, ?b)", "f(3,1/2)")).toBe("1");
    expect(cond("f(?a,?b) -> 1 if gt(?a, ?b)", "f(x,1)")).toBe("no");
    expect(cond("f(?a,?b) -> 1 if lt(?a, ?b)", "f(pi,4)")).toBe("no");
  });

  test("and, or, not, parentheses; a failing condition lets the next match or the next rule try", () => {
    const r = "f(?a,?b) -> 1 if num?(?a) and not (neq(?a,?b) or lt(?b, 0))";
    expect(cond(r, "f(2,2)")).toBe("1");
    expect(cond(r, "f(2,3)")).toBe("no");
    expect(cond(r, "f(x,x)")).toBe("no");
    expect(cond("f(?a) -> 1 if num?(?a) or const?(?a)", "f(e)")).toBe("1");
    // the first match fails the condition, the next one satisfies it
    expect(cond("?a+?b -> 7 if num?(?a)", "x+3")).toBe("7");
    // the next rule is tried when the condition of the first fails
    expect(cond("f(?a) -> 1 if num?(?a)\nf(?a) -> 2", "f(x)")).toBe("2");
  });

  test("evalCond on a parsed condition, with bindings", () => {
    const lib = parseSymlib("[r]\nf(?a,?b) -> 1 if not (num?(?a) and lt(?a, ?b))");
    const rule = lib.sections[0]?.entries[0] as RuleEntry;
    const e = env();
    const bind = (a: string, b: string): Map<string, SymNode> =>
      new Map([
        ["?a", P(a, e)],
        ["?b", P(b, e)],
      ]);
    expect(evalCond(e, rule.cond as never, bind("1", "2"))).toBe(false);
    expect(evalCond(e, rule.cond as never, bind("3", "2"))).toBe(true);
    expect(evalCond(e, rule.cond as never, bind("x", "2"))).toBe(true);
  });
});

describe("substitution and rewriting a node", () => {
  test("the result is canonical: numbers fold, sums flatten, terms sort", () => {
    const e = env();
    const b = new Map<string, SymNode>([
      ["?a", P("2", e)],
      ["?b", P("3", e)],
      ["?s", P("y+x", e)],
    ]);
    expect(T(substitute(e, P("?a*?b", e), b))).toBe("6");
    expect(T(substitute(e, P("z+?s", e), b))).toBe("x+y+z");
    expect(T(substitute(e, P("f(?s)^?a", e), b))).toBe("f(x+y)^2");
    // a tree with no pattern variable is the same object
    const t = P("sin(x)", e);
    expect(substitute(e, t, b)).toBe(t);
  });

  test("a partial match keeps the left-over terms", () => {
    const rules = rulesOf("sin(?u)^2+cos(?u)^2 -> 1");
    const e = env();
    const out = rewriteNode(e, rules, P("sin(x)^2+y+cos(x)^2", e));
    expect(T(out as SymNode)).toBe("1+y");
    expect(T(rewriteNode(e, rulesOf("x*y -> 7"), P("x*y*z", e)) as SymNode)).toBe("7*z");
  });

  test("the first rule that applies wins, in library order", () => {
    const rules = rulesOf("f(?a) -> 1\nf(?a) -> 2");
    const e = env();
    expect(T(rewriteNode(e, rules, P("f(x)", e)) as SymNode)).toBe("1");
  });

  test("a deep tree is not a recursion problem", () => {
    const e = env();
    let t = "x";
    for (let i = 0; i < 400; i++) t = `f(${t})`;
    const rules = rulesOf("f(?a) -> ?a");
    const out = rewriteDown(e, rules, P(t, e));
    expect(T(out)).toBe(T(P(t.slice(2, -1), e)));
  });
});

describe("rewrite strategies", () => {
  const run = (f: typeof rewriteDown, rules: string, subject: string): string => {
    const e = env();
    return T(f(e, rulesOf(rules), P(subject, e)));
  };

  test("rewrite-down tries a node before its children and does not look into the result", () => {
    // the result of the outer rule is final for the pass: the f inside g is not rewritten again
    expect(run(rewriteDown, "f(?a) -> g(f(?a))", "f(x)")).toBe("g(f(x))");
    expect(run(rewriteDown, "f(?a) -> ?a", "f(f(x))")).toBe("f(x)");
    expect(run(rewriteDown, "x -> y", "x+f(x)")).toBe("y+f(y)");
  });

  test("rewrite-up rewrites the children first, then the node built from them", () => {
    expect(run(rewriteUp, "f(?a) -> ?a", "f(f(x))")).toBe("x");
    expect(run(rewriteUp, "f(?a) -> g(f(?a))", "f(x)")).toBe("g(f(x))");
    expect(run(rewriteUp, "x -> 2\n?a+?b -> 0 if num?(?a) and num?(?b)", "x+3")).toBe("5");
  });

  test("a rule applies to the leaves too", () => {
    expect(run(rewriteDown, "x -> 2", "x*y+x")).toBe("2+2*y");
    expect(run(rewriteDown, "pi -> 3", "pi*r^2")).toBe("3*r^2");
  });

  test("rewrite repeats to a fixed point", () => {
    const e = env();
    const rules = rulesOf("f(?a) -> ?a");
    expect(T(rewriteFixpoint(e, rules, P("f(f(f(x)))", e)))).toBe("x");
    expect(T(rewriteFixpoint(e, rules, P("f(f(f(x)))", e), "up"))).toBe("x");
    // a rule that rewrites to itself settles at once
    expect(T(rewriteFixpoint(e, rulesOf("?x -> ?x"), P("a+b", e)))).toBe("a+b");
    // an expression no rule touches comes back as it was
    const same = P("a+b", e);
    expect(rewriteFixpoint(e, rulesOf("f(?a) -> ?a"), same)).toBe(same);
  });

  test("the rules are indexed by head but keep their order, a wildcard rule among them", () => {
    const rules = rulesOf("?w -> ?w\nf(?a) -> 1");
    const e = env();
    // the first rule (a wildcard) applies first, to a node of any head
    expect(T(rewriteNode(e, rules, P("f(x)", e)) as SymNode)).toBe("f(x)");
    const rules2 = rulesOf("f(?a) -> 1\n?w -> 2");
    expect(T(rewriteNode(e, rules2, P("f(x)", e)) as SymNode)).toBe("1");
    expect(T(rewriteNode(e, rules2, P("g(x)", e)) as SymNode)).toBe("2");
  });
});

describe("cycles and caps", () => {
  test("a non-terminating rule set reports the cycle", () => {
    const e = env();
    const rules = rulesOf("x -> y\ny -> x");
    let err: unknown;
    try {
      rewriteFixpoint(e, rules, P("x", e));
    } catch (x) {
      err = x;
    }
    const f = err as ForgeError;
    expect(f.code).toBe("E_RANGE");
    expect(f.detail).toMatchObject({ reason: "cycle", cycle: ["x", "y"], period: 2, pass: 2 });
    expect(f.message).toContain("x -> y -> x");
  });

  test("a cycle that does not start at the input is reported from where it starts", () => {
    const e = env();
    const rules = rulesOf("a -> b\nb -> c\nc -> d\nd -> c");
    let err: unknown;
    try {
      rewriteFixpoint(e, rules, P("f(a)", e));
    } catch (x) {
      err = x;
    }
    expect((err as ForgeError).detail).toMatchObject({ reason: "cycle", cycle: ["f(c)", "f(d)"] });
  });

  test("a sum whose terms swap forever is a cycle of period 2 in the rewrite, found at once", () => {
    const e = env();
    const rules = rulesOf("f(?a, ?b) -> f(?b, ?a)");
    expect(() => rewriteFixpoint(e, rules, P("f(x, y)", e))).toThrow(/cycles/);
  });

  test("a rewrite that grows without bound ends in a limit, not a hang", () => {
    const e = env();
    const rules = rulesOf("x -> f(x)");
    let err: unknown;
    try {
      rewriteFixpoint(e, rules, P("x", e));
    } catch (x) {
      err = x;
    }
    // 500 levels of nesting is the depth cap: E_LIMIT_VALUE comes before the 1000 passes
    expect((err as ForgeError).code).toBe("E_LIMIT_VALUE");
  });

  test("the pass cap is E_LIMIT_STEPS with where sym; a cycle longer than the window is not seen and ends there", () => {
    const e = env({ workCap: 50_000_000 });
    // a counter that never repeats within 1000 passes: n -> n+1 on a number leaf
    const rules = rulesOf("?n -> ?n+1 if num?(?n)");
    let err: unknown;
    try {
      rewriteFixpoint(e, rules, P("0", e));
    } catch (x) {
      err = x;
    }
    const f = err as ForgeError;
    expect(f.code).toBe("E_LIMIT_STEPS");
    expect(f.detail).toMatchObject({ where: "sym", limit: MAX_REWRITE_PASSES });
    expect(CYCLE_WINDOW).toBe(64);
  });

  test("a cycle of period 64 is found; a cycle of period 65 is not (it runs to the pass cap)", () => {
    const cyc = (n: number): string => {
      const lines: string[] = [];
      for (let i = 0; i < n; i++) lines.push(`k${i} -> k${(i + 1) % n}`);
      return lines.join("\n");
    };
    const e = env({ workCap: 50_000_000 });
    let err: unknown;
    try {
      rewriteFixpoint(e, rulesOf(cyc(64)), P("k0", e));
    } catch (x) {
      err = x;
    }
    expect((err as ForgeError).detail).toMatchObject({ reason: "cycle", period: 64 });
    try {
      rewriteFixpoint(e, rulesOf(cyc(65)), P("k0", e));
    } catch (x) {
      err = x;
    }
    expect((err as ForgeError).code).toBe("E_LIMIT_STEPS");
  });

  test("the work cap stops a search that would not end: E_LIMIT_STEPS with where sym", () => {
    // 20 distinct terms against ?a+?b+?c: a million splits, none of which satisfies the condition
    const terms = Array.from({ length: 20 }, (_, i) => `t${i}`).join("+");
    const rules = rulesOf("?a+?b+?c -> 0 if lt(1, 0)");
    const e = env({ workCap: 100_000 });
    let err: unknown;
    try {
      rewriteNode(e, rules, P(terms, e));
    } catch (x) {
      err = x;
    }
    expect((err as ForgeError).code).toBe("E_LIMIT_STEPS");
    expect((err as ForgeError).detail).toMatchObject({ where: "sym", limit: 100_000 });
  });

  test("charges depend only on the input: the same work gives the same total", () => {
    const total = (): number => {
      let n = 0;
      const e = env({ charge: (k) => (n += k) });
      rewriteFixpoint(e, rulesOf("?a*?x+?a*?y -> ?a*(?x+?y)"), P("2*p+2*q+3*r", e));
      e.meter.flush();
      return n;
    };
    const a = total();
    expect(a).toBeGreaterThan(0);
    expect(total()).toBe(a);
  });
});

describe("the matcher object", () => {
  test("next() is lazy: the first match does not enumerate the others", () => {
    let n = 0;
    const e = env({ charge: (k) => (n += k) });
    const terms = Array.from({ length: 24 }, (_, i) => `t${i}`).join("+");
    const m = new Matcher(e, P("?a+?b", e), P(terms, e), true);
    expect(m.next()).toBeDefined();
    e.meter.flush();
    expect(n).toBeLessThan(2_000);
  });
});
