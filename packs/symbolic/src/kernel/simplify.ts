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
 * `collect`, `expand`, `simplify` and `zero?` of the symbolic kernel (MATH.md section 6.3, SYMBOLIC.md section 3.9). C1'
 * does not combine like terms or like factors and applies no identity; these are the words that do, each with a fixed,
 * documented behaviour so that vectors can pin it. Dependency-free like `rules.ts`: the canonical constructors, the
 * rewrite engine and the types, nothing else. Every walker is iterative with an explicit stack.
 *
 * `collect` combines, bottom-up, the terms of a sum that differ only in a numeric coefficient (`2*x+3*x` is `5*x`, an
 * `x+x` is `2*x`) and the factors of a product that have the same base (`x*x^2` is `x^3`, `x*x^-1` is `1`, `x^a*x^b` is
 * `x^(a+b)`). Nothing else: it is exact, it applies no function identity, and it leaves a combination it cannot make (a
 * dimension mismatch in the coefficients, an exponent above the limit) as it was.
 *
 * `expand` distributes products over sums and expands an integer power of a sum by the multinomial theorem. The result is
 * a sum of terms, each a coefficient times factors that are not sums, with the like factors of a term merged
 * (`x*(x+1)` is `x^2+x`); like TERMS are not combined (`(x+1)*(x-1)` is `x^2-x+x-1`: that is `collect`). The number of
 * terms is predicted first, in bigint, from the shape of the tree alone (the product of the term counts of a product, the
 * multinomial count `C(m+k-1, k)` of the `k`-th power of a sum of `m` terms), and a prediction above `MAX_EXPAND_TERMS`
 * is `E_LIMIT_VALUE` before any term is built. The `k`-th power of a sum is expanded only for `k` up to
 * `EXPAND_MAX_POWER` (SYMBOLIC.md section 3.9), so `(x+1)^500` (501 terms, but 500 bits of coefficient and 500 passes
 * of the multinomial) is refused at once, by the exponent. The prediction is exact: it is the number of terms built, before
 * the constants among them are folded into one by the sum.
 *
 * `simplify` is a fixed strategy: `collect`, then the rules of the `simplify` section of a library, bottom-up passes to
 * a fixed point (the engine's cycle detection applies), then `collect` again, all of it repeated until nothing changes.
 * The result is therefore a fixed point of the whole strategy, so `simplify(simplify(e))` is `simplify(e)`. It is not
 * guaranteed to be minimal.
 */
import { ForgeError } from "@forge/lang";
import type { Value } from "@forge/lang";
import {
  TRIG_FNS,
  expandParts,
  equalNodes,
  limitError,
  mkAdd,
  mkEq,
  mkFn,
  mkLambda,
  mkMul,
  mkPow,
  mkVal,
  namesPi,
  sameAngleVars,
} from "./canon.js";
import type { Env } from "./canon.js";
import { printNode } from "./print.js";
import { rewriteFixpoint } from "./rules.js";
import type { CompiledRules } from "./rules.js";
import {
  CHARGE,
  CYCLE_WINDOW,
  MAX_EXPAND_TERMS,
  MAX_REWRITE_PASSES,
  WHERE,
  bigOpCost,
} from "./types.js";
import type { SymNode } from "./types.js";

/** The largest `k` for which the `k`-th power of a sum of several terms is expanded (SYMBOLIC.md section 3.9). */
export const EXPAND_MAX_POWER = 64;

/** The most passes `collect` and `expand` make over a tree while it still changes (they settle in two or three). */
const SETTLE_PASSES = 16;

const CYCLE_TEXT = 200;

// ---------------------------------------------------------------------------------------------------------------------
// Walkers
// ---------------------------------------------------------------------------------------------------------------------

function kids(n: SymNode): readonly SymNode[] {
  switch (n.t) {
    case "add":
    case "mul":
    case "pow":
    case "fn":
    case "eq":
      return n.args;
    case "lambda":
      return [n.body];
    default:
      return [];
  }
}

/**
 * The function node with new arguments, or the node as it was where `deg` mode is on and the change would alter the unit
 * of a trigonometric argument (`pi-pi+30` collects to `30`, which is degrees and not radians; `x-x+30` too, when `x` is later bound to `pi/5`).
 */
function mkFnKeeping(env: Env, n: SymNode & { t: "fn" }, args: readonly SymNode[]): SymNode {
  if (env.degrees !== undefined && TRIG_FNS.has(n.name)) {
    const was = n.args[0] as SymNode;
    const now = args[0] as SymNode;
    if (namesPi(was) !== namesPi(now) || !sameAngleVars(was, now)) return n;
  }
  return mkFn(env, n.name, args);
}

/** The node rebuilt through the canonical constructors from its (already transformed) children. */
function rebuild(env: Env, n: SymNode, out: readonly SymNode[]): SymNode {
  switch (n.t) {
    case "add":
      return mkAdd(env, out);
    case "mul":
      return mkMul(env, out);
    case "pow":
      return mkPow(env, out[0] as SymNode, out[1] as SymNode);
    case "fn":
      return mkFnKeeping(env, n, out);
    case "eq":
      return mkEq(env, out[0] as SymNode, out[1] as SymNode);
    case "lambda":
      return mkLambda(env, n.params, out[0] as SymNode);
    default:
      return n;
  }
}

/**
 * A bottom-up transformation: `f(node, children)` is called once per node of the tree (a subtree that is shared is
 * visited each time it occurs) with the node and its already transformed children, and returns the node's replacement.
 */
function bottomUp(
  env: Env,
  root: SymNode,
  f: (n: SymNode, out: readonly SymNode[]) => SymNode,
): SymNode {
  interface Frame {
    readonly node: SymNode;
    i: number;
    readonly out: SymNode[];
  }
  const stack: Frame[] = [{ node: root, i: 0, out: [] }];
  let result: SymNode | undefined;
  while (stack.length > 0) {
    const fr = stack[stack.length - 1] as Frame;
    const ks = kids(fr.node);
    if (fr.i < ks.length) {
      stack.push({ node: ks[fr.i++] as SymNode, i: 0, out: [] });
      continue;
    }
    stack.pop();
    env.meter.add(CHARGE.nodeVisit);
    const built = f(fr.node, fr.out);
    const parent = stack[stack.length - 1];
    if (parent === undefined) result = built;
    else parent.out.push(built);
  }
  return result as SymNode;
}

/** The exact integer an exponent node holds, else `undefined`. */
function intOf(env: Env, n: SymNode): bigint | undefined {
  return n.t === "val" ? env.ops.intValue(n.v) : undefined;
}

const intNode = (env: Env, k: bigint): SymNode => mkVal(env, env.ops.intOf(k));

/** A coefficient value as a node (a complex result of a fold is `re + im*i`). */
function coefNode(env: Env, v: Value): SymNode {
  return env.ops.isLeaf(v) ? mkVal(env, v) : expandParts(env, v);
}

/** True for the failures of a combination that `collect` leaves undone instead of raising. */
function isSkippable(e: unknown): boolean {
  return (
    e instanceof ForgeError &&
    (e.code === "E_UNITS" || (e.code === "E_LIMIT_VALUE" && e.detail.what === "exponent"))
  );
}

/** Groups equal nodes by hash then structure: the groups are index lists, in order of first appearance. */
function groupEqual(env: Env, nodes: readonly SymNode[]): number[][] {
  const groups: number[][] = [];
  const buckets = new Map<number, number[]>();
  nodes.forEach((n, j) => {
    env.meter.add(CHARGE.term);
    const b = buckets.get(n.h);
    if (b !== undefined) {
      for (const g of b) {
        const first = nodes[(groups[g] as number[])[0] as number] as SymNode;
        if (equalNodes(env.ops, first, n)) {
          (groups[g] as number[]).push(j);
          return;
        }
      }
      b.push(groups.length);
    } else buckets.set(n.h, [groups.length]);
    groups.push([j]);
  });
  return groups;
}

// ---------------------------------------------------------------------------------------------------------------------
// collect
// ---------------------------------------------------------------------------------------------------------------------

/** The terms of a sum, flattened one level (a child that is itself a sum contributes its arguments). */
function flatArgs(t: "add" | "mul", items: readonly SymNode[]): SymNode[] {
  const out: SymNode[] = [];
  for (const it of items) {
    if (it.t === t) for (const a of (it as { args: readonly SymNode[] }).args) out.push(a);
    else out.push(it);
  }
  return out;
}

/** A sum of the terms with the terms that differ only in a numeric coefficient combined. */
function collectTerms(env: Env, items: readonly SymNode[]): SymNode {
  const flat = flatArgs("add", items);
  const consts: SymNode[] = [];
  const rest: SymNode[] = []; // the non-numeric part of each other term
  const coefs: Value[] = []; // its coefficient (the int 1 when it has none)
  const origin: SymNode[] = []; // the term as it was
  const one = env.ops.intOf(1n);
  for (const t of flat) {
    if (t.t === "val") {
      consts.push(t);
      continue;
    }
    origin.push(t);
    const first = t.t === "mul" ? (t.args[0] as SymNode) : undefined;
    if (t.t === "mul" && first !== undefined && first.t === "val") {
      coefs.push(first.v);
      rest.push(t.args.length === 2 ? (t.args[1] as SymNode) : mkMul(env, t.args.slice(1)));
    } else {
      coefs.push(one);
      rest.push(t);
    }
  }
  const out: SymNode[] = [...consts];
  for (const g of groupEqual(env, rest)) {
    if (g.length === 1) {
      out.push(origin[g[0] as number] as SymNode);
      continue;
    }
    try {
      let c = coefs[g[0] as number] as Value;
      for (let i = 1; i < g.length; i++) {
        env.meter.add(CHARGE.term);
        c = env.ops.add(c, coefs[g[i] as number] as Value);
      }
      out.push(mkMul(env, [coefNode(env, c), rest[g[0] as number] as SymNode]));
    } catch (e) {
      if (!isSkippable(e)) throw e;
      for (const j of g) out.push(origin[j] as SymNode);
    }
  }
  return mkAdd(env, out);
}

/** A product with the factors of the same base combined: `x^a*x^b` is `x^(a+b)`. */
function collectFactors(env: Env, items: readonly SymNode[]): SymNode {
  const flat = flatArgs("mul", items);
  const plain: SymNode[] = [];
  const bases: SymNode[] = [];
  const exps: SymNode[] = [];
  const origin: SymNode[] = [];
  for (const f of flat) {
    if (f.t === "val") {
      plain.push(f);
      continue;
    }
    origin.push(f);
    if (f.t === "pow") {
      bases.push(f.args[0]);
      exps.push(f.args[1]);
    } else {
      bases.push(f);
      exps.push(intNode(env, 1n));
    }
  }
  const out: SymNode[] = [...plain];
  for (const g of groupEqual(env, bases)) {
    if (g.length === 1) {
      out.push(origin[g[0] as number] as SymNode);
      continue;
    }
    try {
      const sum = mkAdd(
        env,
        g.map((j) => exps[j] as SymNode),
      );
      out.push(mkPow(env, bases[g[0] as number] as SymNode, sum));
    } catch (e) {
      if (!isSkippable(e)) throw e;
      for (const j of g) out.push(origin[j] as SymNode);
    }
  }
  return mkMul(env, out);
}

function collectPass(env: Env, root: SymNode): SymNode {
  return bottomUp(env, root, (n, out) => {
    if (n.t === "add") return collectTerms(env, out);
    if (n.t === "mul") return collectFactors(env, out);
    return rebuild(env, n, out);
  });
}

/** Repeats a pass until the tree stops changing (at most `SETTLE_PASSES` times). */
function settle(env: Env, root: SymNode, pass: (env: Env, r: SymNode) => SymNode): SymNode {
  let cur = root;
  for (let i = 0; i < SETTLE_PASSES; i++) {
    const next = pass(env, cur);
    if (equalNodes(env.ops, next, cur)) return cur;
    cur = next;
  }
  return cur;
}

/** Combines like terms and like factors, exactly. Deterministic; applies no identity of any function. */
export function collect(env: Env, root: SymNode): SymNode {
  return settle(env, root, collectPass);
}

// ---------------------------------------------------------------------------------------------------------------------
// expand
// ---------------------------------------------------------------------------------------------------------------------

/** `a ^ k` for an integer `k`: a power of a power multiplies the exponents, a number folds. */
function powInt(env: Env, a: SymNode, k: SymNode): SymNode {
  if (a.t === "pow") return mkPow(env, a.args[0], mkMul(env, [a.args[1], k]));
  return mkPow(env, a, k);
}

/**
 * Before the count: the integer power of a product is the product of the powers, and the integer power of a power is the
 * power with the exponents multiplied (`(x*(y+1))^2` is `x^2*(y+1)^2`; both are identities for an integer exponent).
 */
function distributePowers(env: Env, root: SymNode): SymNode {
  return bottomUp(env, root, (n, out) => {
    if (n.t === "mul") return collectFactors(env, out); // x+1 times x+1 is (x+1)^2, the multinomial case
    if (n.t !== "pow") return rebuild(env, n, out);
    const base = out[0] as SymNode;
    const ex = out[1] as SymNode;
    if (intOf(env, ex) === undefined) return rebuild(env, n, out);
    if (base.t === "mul")
      return mkMul(
        env,
        base.args.map((a) => powInt(env, a, ex)),
      );
    if (base.t === "pow") return powInt(env, base, ex);
    return rebuild(env, n, out);
  });
}

/** `C(m + k - 1, k)` as a bigint, or `cap + 1` as soon as it is known to pass `cap`. */
function multichoose(m: bigint, k: bigint, cap: bigint): bigint {
  // C(m+k-1, k) = C(m+k-1, m-1); walk the smaller index up, the running value never decreases
  const small = k < m - 1n ? k : m - 1n;
  const top = m + k - 1n;
  let r = 1n;
  for (let j = 1n; j <= small; j++) {
    r = (r * (top - small + j)) / j;
    if (r > cap) return cap + 1n;
  }
  return r;
}

/** The exact exponent an exponent node holds when it is a positive integer small enough to expand, else `undefined`. */
function powerOf(env: Env, ex: SymNode): bigint | undefined {
  const k = intOf(env, ex);
  return k !== undefined && k >= 2n ? k : undefined;
}

/**
 * The number of terms `expand` will build for the root, from the shape alone. A node that is not a sum, a product or a
 * power of a sum is one term; a sum is the sum of its arguments' counts; a product is the product; the `k`-th power of a
 * sum of `m` terms is `C(m+k-1, k)`. Every count is checked against `MAX_EXPAND_TERMS` as it is made (so no product is
 * ever formed above the cap), and the power of a sum above `EXPAND_MAX_POWER` is refused. `E_LIMIT_VALUE` with
 * `detail.what` `terms` or `exponent`. The tree is the one `distributePowers` returned.
 */
export function predictTerms(env: Env, root: SymNode): bigint {
  const cap = BigInt(MAX_EXPAND_TERMS);
  const memo = new Map<SymNode, bigint>();
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack[stack.length - 1] as SymNode;
    if (memo.has(n)) {
      stack.pop();
      continue;
    }
    const pending = kids(n).filter((k) => !memo.has(k));
    if (pending.length > 0) {
      for (const k of pending) stack.push(k);
      continue;
    }
    stack.pop();
    env.meter.add(CHARGE.nodeVisit);
    let t = 1n;
    switch (n.t) {
      case "add":
        t = n.args.reduce((s, a) => s + (memo.get(a) as bigint), 0n);
        break;
      case "mul":
        t = n.args.reduce((s, a) => s * (memo.get(a) as bigint), 1n);
        break;
      case "pow": {
        const m = memo.get(n.args[0]) as bigint;
        const k = powerOf(env, n.args[1]);
        if (k !== undefined && m >= 2n) {
          if (k > BigInt(EXPAND_MAX_POWER)) {
            throw limitError("exponent of a sum to expand", EXPAND_MAX_POWER, Number(k));
          }
          t = multichoose(m, k, cap);
        }
        break;
      }
      default:
        break;
    }
    if (t > cap)
      throw limitError("terms to expand", MAX_EXPAND_TERMS, Number(t > 1n << 52n ? 1n << 52n : t));
    memo.set(n, t);
  }
  return memo.get(root) as bigint;
}

const factorials: bigint[] = [1n];
function factorial(k: number): bigint {
  while (factorials.length <= k)
    factorials.push((factorials[factorials.length - 1] as bigint) * BigInt(factorials.length));
  return factorials[k] as bigint;
}

/** The product of two terms, with like factors merged. */
function mulTerm(env: Env, a: SymNode, b: SymNode): SymNode {
  env.meter.add(CHARGE.term);
  return collectFactors(env, [a, b]);
}

/** A term to the integer power `k`, distributed over its factors. */
function powTerm(env: Env, t: SymNode, k: bigint): SymNode {
  env.meter.add(CHARGE.term);
  const kn = intNode(env, k);
  if (t.t === "mul")
    return collectFactors(
      env,
      t.args.map((a) => powInt(env, a, kn)),
    );
  return collectFactors(env, [powInt(env, t, kn)]);
}

/** The compositions of `k` into `m` non-negative parts, in lexicographic order, each handed to `emit`. */
function compositions(m: number, k: number, emit: (parts: readonly number[]) => void): void {
  const parts = new Array<number>(m).fill(0);
  parts[0] = k;
  for (;;) {
    emit(parts);
    // the next composition: take one from the last non-zero part before the final slot, give it to the next slot
    let i = m - 2;
    while (i >= 0 && (parts[i] as number) === 0) i--;
    if (i < 0) return;
    const rest = (parts[m - 1] as number) + 1;
    parts[i] = (parts[i] as number) - 1;
    parts[m - 1] = 0;
    parts[i + 1] = (parts[i + 1] as number) + rest;
  }
}

function foldTerms(env: Env, terms: readonly SymNode[]): SymNode {
  return terms.length === 1 ? (terms[0] as SymNode) : mkAdd(env, terms);
}

/** The terms of the expansion of a tree that `predictTerms` has accepted, before the sum folds the constants. */
function buildTerms(env: Env, root: SymNode): readonly SymNode[] {
  const memo = new Map<SymNode, readonly SymNode[]>();
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack[stack.length - 1] as SymNode;
    if (memo.has(n)) {
      stack.pop();
      continue;
    }
    const pending = kids(n).filter((k) => !memo.has(k));
    if (pending.length > 0) {
      for (const k of pending) stack.push(k);
      continue;
    }
    stack.pop();
    env.meter.add(CHARGE.nodeVisit);
    const lists = kids(n).map((k) => memo.get(k) as readonly SymNode[]);
    let terms: readonly SymNode[];
    switch (n.t) {
      case "add":
        terms = lists.flat();
        break;
      case "mul": {
        let acc: readonly SymNode[] = lists[0] as readonly SymNode[];
        for (let i = 1; i < lists.length; i++) {
          const next: SymNode[] = [];
          for (const a of acc)
            for (const b of lists[i] as readonly SymNode[]) next.push(mulTerm(env, a, b));
          acc = next;
        }
        terms = acc;
        break;
      }
      case "pow": {
        const base = lists[0] as readonly SymNode[];
        const k = powerOf(env, n.args[1]);
        if (k !== undefined && base.length === 1) {
          terms = [powTerm(env, base[0] as SymNode, k)];
        } else if (k !== undefined) {
          const kk = Number(k);
          const out: SymNode[] = [];
          compositions(base.length, kk, (parts) => {
            let c = factorial(kk);
            for (const p of parts) c /= factorial(p);
            env.meter.add(bigOpCost(c.toString(2).length));
            const factors: SymNode[] = [mkVal(env, env.ops.intOf(c))];
            parts.forEach((p, j) => {
              if (p > 0) factors.push(powTerm(env, base[j] as SymNode, BigInt(p)));
            });
            let term = factors[0] as SymNode;
            for (let j = 1; j < factors.length; j++)
              term = mulTerm(env, term, factors[j] as SymNode);
            out.push(term);
          });
          terms = out;
        } else {
          terms = [
            mkPow(env, foldTerms(env, base), foldTerms(env, lists[1] as readonly SymNode[])),
          ];
        }
        break;
      }
      case "fn":
        terms = [
          mkFnKeeping(
            env,
            n,
            lists.map((l) => foldTerms(env, l)),
          ),
        ];
        break;
      case "eq":
        terms = [
          mkEq(
            env,
            foldTerms(env, lists[0] as readonly SymNode[]),
            foldTerms(env, lists[1] as readonly SymNode[]),
          ),
        ];
        break;
      case "lambda":
        terms = [mkLambda(env, n.params, foldTerms(env, lists[0] as readonly SymNode[]))];
        break;
      default:
        terms = [n];
        break;
    }
    memo.set(n, terms);
  }
  return memo.get(root) as readonly SymNode[];
}

/** The number of terms the expansion of an expression has (before constants fold): what `expand` predicts and builds. */
export function expandedTermCount(env: Env, root: SymNode): bigint {
  return predictTerms(env, distributePowers(env, root));
}

/** The terms `expand` builds for an expression before the sum folds the constants: as many as `expandedTermCount` says. */
export function expandTerms(env: Env, root: SymNode): readonly SymNode[] {
  const tree = distributePowers(env, root);
  predictTerms(env, tree);
  return buildTerms(env, tree);
}

/** One expansion by distribution and the multinomial theorem. */
function expandCore(env: Env, root: SymNode): SymNode {
  return foldTerms(env, expandTerms(env, root));
}

function expandPass(env: Env, root: SymNode): SymNode {
  return expandCore(env, root);
}

/**
 * Distributes products over sums and expands integer powers of sums; with the rules of an `expand` section, rewrites
 * with them (bottom-up, to a fixed point) and expands again until nothing changes.
 */
export function expand(env: Env, root: SymNode, rules?: CompiledRules): SymNode {
  const cur = settle(env, root, expandPass);
  if (rules === undefined || rules.rules.length === 0) return cur;
  return fixedPoint(env, cur, (e, r) => settle(e, rewriteFixpoint(e, rules, r, "up"), expandPass));
}

// ---------------------------------------------------------------------------------------------------------------------
// simplify and zero?
// ---------------------------------------------------------------------------------------------------------------------

/** Applies a step until the result stops changing; a form that comes back is a cycle (`E_RANGE`), too many passes `E_LIMIT_STEPS`. */
function fixedPoint(env: Env, root: SymNode, step: (env: Env, r: SymNode) => SymNode): SymNode {
  const window: SymNode[] = [root];
  let cur = root;
  for (let passes = 1; ; passes++) {
    if (passes > MAX_REWRITE_PASSES) {
      throw new ForgeError({
        code: "E_LIMIT_STEPS",
        message: `the strategy did not settle in ${MAX_REWRITE_PASSES} passes`,
        detail: { where: WHERE, limit: MAX_REWRITE_PASSES, reason: "passes" },
      });
    }
    const next = step(env, cur);
    if (equalNodes(env.ops, next, cur)) return cur;
    for (let w = 0; w < window.length; w++) {
      const seen = window[w] as SymNode;
      env.meter.add(CHARGE.compare);
      if (seen.h === next.h && equalNodes(env.ops, seen, next)) {
        const texts = window.slice(w).map((n) => {
          const t = printNode(env.ops, n, CYCLE_TEXT);
          return t.length > CYCLE_TEXT ? `${t.slice(0, CYCLE_TEXT - 3)}...` : t;
        });
        throw new ForgeError({
          code: "E_RANGE",
          message: `the strategy cycles after ${passes} passes: ${texts.join(" -> ")} -> ${texts[0]}`,
          detail: { reason: "cycle", cycle: texts, period: texts.length, pass: passes },
        });
      }
    }
    window.push(next);
    if (window.length > CYCLE_WINDOW) window.shift();
    cur = next;
  }
}

/**
 * The fixed strategy: collect; the rules of the library's `simplify` section (`rules`, none for a library without one) to a
 * fixed point; collect; repeated until the form no longer changes, so the result is a fixed point of the strategy and
 * `simplify` is idempotent.
 */
export function simplify(env: Env, root: SymNode, rules?: CompiledRules): SymNode {
  const start = collect(env, root);
  if (rules === undefined || rules.rules.length === 0) return start;
  return fixedPoint(env, start, (e, r) => collect(e, rewriteFixpoint(e, rules, r, "up")));
}

/** True for an exact or float zero leaf. */
export function isZeroNode(env: Env, n: SymNode): boolean {
  if (n.t !== "val") return false;
  return env.ops.intValue(n.v) === 0n || (n.v.tag === "num" && n.v.v === 0);
}

/**
 * Simplify, then test for 0; when that does not show it, expand and simplify again (an identity such as
 * `(x+1)^2-x^2-2*x-1` needs the expansion). `true` is a proof; `false` is "not shown zero". An expansion over the limits is
 * not an error here: it shows nothing, so the answer is `false`.
 */
export function isZero(
  env: Env,
  root: SymNode,
  simplifyRules: CompiledRules | undefined,
  expandRules: CompiledRules | undefined,
): boolean {
  const s = simplify(env, root, simplifyRules);
  if (isZeroNode(env, s)) return true;
  if (s.t === "eq" || s.t === "lambda") return false;
  let e: SymNode;
  try {
    e = expand(env, s, expandRules);
  } catch (err) {
    if (err instanceof ForgeError && err.code === "E_LIMIT_VALUE") return false;
    throw err;
  }
  return isZeroNode(env, simplify(env, e, simplifyRules));
}
