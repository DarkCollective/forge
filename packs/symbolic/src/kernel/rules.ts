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
 * The rewrite engine of the symbolic kernel (MATH.md section 6.3, SYMBOLIC.md section 3.10): the matcher with pattern
 * variables, the closed set of rule conditions, substitution, and the three rewrite strategies. Dependency-free like
 * `canon.ts`: it imports only the types and the canonical constructors.
 *
 * Matching is modulo C1' (the commutativity and associativity the canonical form encodes), as a backtracking search that
 * enumerates every binding in a fixed order, so the first match and the list of all matches are the same on every host:
 *
 *  - A pattern variable (`?x`) matches any subexpression, and every occurrence in one rule matches the same one (compared
 *    structurally, canonical form against canonical form).
 *  - `pow`, `fn`, `eq` match argument by argument; a leaf matches an equal leaf (`1` and `1.0` are different, as for `=`).
 *  - An `add` or `mul` pattern matches an `add` or `mul` subject by choosing, for each argument of the pattern that is not
 *    a bare pattern variable, a distinct argument of the subject that it matches (the order of the arguments is
 *    irrelevant); each bare pattern variable among the arguments (`?a` in `?a+x`) then takes a non-empty share of what is
 *    left, the last one all of it, and a share of several arguments is the sum or the product of them (`?b` matches
 *    `y+z` in `x+y+z` against `x+?b`). Several shares are tried from the largest to the smallest, in the order of the
 *    canonical arguments, equal arguments counted once (so `x+x+z` against `?a+?b` gives each distinct split once).
 *  - At the ROOT of the match only, a pattern `add` or `mul` with no bare pattern variable may match a SUBSET of the
 *    arguments of the subject, and then the arguments that are left over are returned with the match (`rest`): a rule
 *    `sin(?u)^2+cos(?u)^2 -> 1` matches inside `sin(x)^2+cos(x)^2+y`, and the rewrite is `1+y`. A nested `add` or `mul`
 *    must match exactly, since a left-over has nowhere to go.
 *
 * Every walker is iterative with an explicit stack, as the rest of the kernel (types.ts): the matcher keeps its goals in
 * a persistent list and its choice points in an array, so no recursion limit is reachable. Work is charged to the meter of
 * the environment per `CHARGE`: one step per goal and per candidate, one per rule tried, one per rule applied.
 */
import { ForgeError } from "@forge/lang";
import {
  TRIG_FNS,
  cpCompare,
  equalNodes,
  mkAdd,
  mkEq,
  mkFn,
  mkLambda,
  mkMul,
  mkPow,
  namesPi,
  angleKids,
  sameAngleVars,
} from "./canon.js";
import type { Env } from "./canon.js";
import { printNode } from "./print.js";
import { CHARGE, CYCLE_WINDOW, MAX_MATCHES, MAX_REWRITE_PASSES, WHERE } from "./types.js";
import type { Cond, RuleEntry, SymNode, VarNode } from "./types.js";

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------------

/** True for a pattern variable: a `var` whose name starts with `?`. */
export function isPattern(n: SymNode): n is VarNode {
  return n.t === "var" && n.name.charCodeAt(0) === 63;
}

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

const patMemo = new WeakMap<SymNode, boolean>();

/** True when the tree holds a pattern variable. Memoised per node; iterative. */
export function hasPattern(root: SymNode): boolean {
  const hit = patMemo.get(root);
  if (hit !== undefined) return hit;
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack[stack.length - 1] as SymNode;
    if (patMemo.has(n)) {
      stack.pop();
      continue;
    }
    if (n.t === "var") {
      patMemo.set(n, isPattern(n));
      stack.pop();
      continue;
    }
    let pending = false;
    let any = false;
    for (const k of kids(n)) {
      const m = patMemo.get(k);
      if (m === undefined) {
        stack.push(k);
        pending = true;
      } else if (m) any = true;
    }
    if (pending) continue;
    patMemo.set(n, any);
    stack.pop();
  }
  return patMemo.get(root) as boolean;
}

/** The names of the pattern variables of a tree, added to `into`. */
export function patternVars(root: SymNode, into: Set<string> = new Set()): Set<string> {
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    if (!hasPattern(n)) continue;
    if (isPattern(n)) {
      into.add(n.name);
      continue;
    }
    for (const k of kids(n)) stack.push(k);
  }
  return into;
}

/** The plain (non-pattern) variable names of a tree, added to `into`. */
function plainVars(root: SymNode, into: Set<string>): Set<string> {
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    if (n.t === "var") {
      into.add(n.name);
      continue;
    }
    for (const k of kids(n)) stack.push(k);
  }
  return into;
}

/** The tree rebuilt through the canonical constructors from its (already built) children. */
function rebuild(env: Env, n: SymNode, out: readonly SymNode[]): SymNode {
  switch (n.t) {
    case "add":
      return mkAdd(env, out);
    case "mul":
      return mkMul(env, out);
    case "pow":
      return mkPow(env, out[0] as SymNode, out[1] as SymNode);
    case "fn":
      return mkFn(env, n.name, out);
    case "eq":
      return mkEq(env, out[0] as SymNode, out[1] as SymNode);
    case "lambda":
      return mkLambda(env, n.params, out[0] as SymNode);
    default:
      return n;
  }
}

/** A sum or a product of the given canonical arguments (the argument itself when there is one). */
function join(env: Env, t: "add" | "mul", nodes: readonly SymNode[]): SymNode {
  if (nodes.length === 1) return nodes[0] as SymNode;
  return t === "add" ? mkAdd(env, nodes) : mkMul(env, nodes);
}

/** Groups equal nodes: each group is the indices (ascending) of equal nodes, the groups in order of first appearance. */
function classify(env: Env, nodes: readonly SymNode[]): number[][] {
  const groups: number[][] = [];
  const buckets = new Map<number, number[]>(); // hash -> group numbers
  nodes.forEach((n, j) => {
    env.meter.add(CHARGE.matchStep);
    const b = buckets.get(n.h);
    if (b !== undefined) {
      for (const g of b) {
        if (equalNodes(env.ops, nodes[(groups[g] as number[])[0] as number] as SymNode, n)) {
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
// Substitution
// ---------------------------------------------------------------------------------------------------------------------

/** What a match binds: pattern variable name (with its `?`) to the canonical subexpression it stands for. */
export type Bindings = ReadonlyMap<string, SymNode>;

/**
 * The tree with every pattern variable replaced by its binding, rebuilt through the canonical constructors (so the result
 * is canonical: `?a*?b` with `?a = 2` and `?b = 3` is `6`). A subtree without a pattern variable is shared, not copied. A
 * pattern variable that is not bound is `E_INTERNAL` (the library parser checks that every variable of a right side or a
 * condition occurs in the left side).
 */
export function substitute(env: Env, root: SymNode, b: Bindings): SymNode {
  if (!hasPattern(root)) return root;
  interface Frame {
    readonly node: SymNode;
    i: number;
    readonly out: SymNode[];
  }
  const stack: Frame[] = [{ node: root, i: 0, out: [] }];
  let result: SymNode | undefined;
  while (stack.length > 0) {
    const f = stack[stack.length - 1] as Frame;
    const ks = kids(f.node);
    if (f.i === 0) env.meter.add(CHARGE.nodeVisit);
    while (f.i < ks.length && !hasPattern(ks[f.i] as SymNode)) f.out.push(ks[f.i++] as SymNode);
    if (f.i < ks.length) {
      stack.push({ node: ks[f.i++] as SymNode, i: 0, out: [] });
      continue;
    }
    stack.pop();
    const n = f.node;
    let built: SymNode;
    if (isPattern(n)) {
      const v = b.get(n.name);
      if (v === undefined) {
        throw new ForgeError({
          code: "E_INTERNAL",
          message: `the pattern variable ${n.name} is not bound`,
          detail: { name: n.name },
        });
      }
      built = v;
    } else built = rebuild(env, n, f.out);
    const parent = stack[stack.length - 1];
    if (parent === undefined) result = built;
    else parent.out.push(built);
  }
  return result as SymNode;
}

// ---------------------------------------------------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Evaluates a rule condition under bindings. The predicates (types.ts, `PRED_ARITY`) work on the operands after
 * substitution:
 *  - `num?(e)`: `e` is a number leaf (an int, a float or a fraction; not a quantity).
 *  - `int?(e)`: `e` is an int leaf. `rat?(e)`: an int or a fraction leaf (a float is not rational here).
 *  - `const?(e)`: `e` is one of the named constants `pi`, `e`, `i`.
 *  - `free(e, x)`: no variable that occurs in `x` occurs in `e` (for a variable `x` the usual meaning).
 *  - `neq(a, b)`: the two canonical forms differ.
 *  - `lt(a, b)`, `gt(a, b)`: both are number leaves and the first is below (above) the second, compared by value; any
 *    other operand makes the predicate false, so the rule does not apply. A float and an int compare by value.
 */
export function evalCond(env: Env, cond: Cond, b: Bindings): boolean {
  // iterative over the condition tree: a post-order walk with a stack of results
  interface Frame {
    readonly c: Cond;
    i: number;
  }
  const stack: Frame[] = [{ c: cond, i: 0 }];
  const results: boolean[] = [];
  while (stack.length > 0) {
    const f = stack[stack.length - 1] as Frame;
    const c = f.c;
    if (c.c === "pred") {
      stack.pop();
      results.push(predicate(env, c.name, c.args, b));
      continue;
    }
    const subs: readonly Cond[] = c.c === "not" ? [c.arg] : c.args;
    if (f.i < subs.length) {
      stack.push({ c: subs[f.i++] as Cond, i: 0 });
      continue;
    }
    stack.pop();
    if (c.c === "not") results.push(!(results.pop() as boolean));
    else {
      const parts = results.splice(results.length - subs.length, subs.length);
      results.push(c.c === "and" ? parts.every(Boolean) : parts.some(Boolean));
    }
  }
  return results[0] as boolean;
}

function predicate(env: Env, name: string, args: readonly SymNode[], b: Bindings): boolean {
  env.meter.add(CHARGE.nodeVisit);
  const a = args.map((x) => substitute(env, x, b));
  const x = a[0] as SymNode;
  const y = a[1] as SymNode;
  const ops = env.ops;
  switch (name) {
    case "num?":
      return x.t === "val" && ops.isNumber(x.v);
    case "int?":
      return x.t === "val" && x.v.tag === "int";
    case "rat?":
      return x.t === "val" && (x.v.tag === "int" || (x.v.tag === "ext" && x.v.kind === "rat"));
    case "const?":
      return x.t === "const";
    case "free": {
      const bound = plainVars(y, new Set());
      if (bound.size === 0) return true;
      const stack: SymNode[] = [x];
      while (stack.length > 0) {
        const n = stack.pop() as SymNode;
        env.meter.add(CHARGE.nodeVisit);
        if (n.t === "var" && bound.has(n.name)) return false;
        for (const k of kids(n)) stack.push(k);
      }
      return true;
    }
    case "neq":
      return !equalNodes(ops, x, y);
    case "lt":
    case "gt": {
      if (x.t !== "val" || y.t !== "val" || !ops.isNumber(x.v) || !ops.isNumber(y.v)) return false;
      const d = ops.add(x.v, ops.negate(y.v)); // x - y: its sign is the order of x and y
      const zero = ops.intValue(d) === 0n || (d.tag === "num" && d.v === 0);
      if (zero) return false;
      return name === "lt" ? ops.isNegative(d) : !ops.isNegative(d);
    }
    default:
      throw new ForgeError({
        code: "E_INTERNAL",
        message: `unknown predicate ${name}`,
        detail: { name },
      });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The matcher
// ---------------------------------------------------------------------------------------------------------------------

type GoalItem =
  | { readonly k: "m"; readonly p: SymNode; readonly s: SymNode; readonly root: boolean }
  | {
      readonly k: "r";
      readonly t: "add" | "mul";
      readonly names: readonly string[];
      readonly rem: readonly SymNode[];
    };

interface Goals {
  readonly g: GoalItem;
  readonly next: Goals | null;
}

interface Step {
  readonly binds: readonly (readonly [string, SymNode])[];
  readonly push: readonly GoalItem[];
  readonly rest?: readonly SymNode[];
}

/** A lazy list of alternatives for one nondeterministic step. */
interface Alt {
  next(): Step | undefined;
}

interface Choice {
  readonly goals: Goals | null;
  readonly trail: number;
  readonly alt: Alt;
}

/** One match: the bindings, and the arguments of the subject that the pattern did not take (a root `add`/`mul` only). */
export interface Solution {
  readonly bindings: Bindings;
  readonly rest: readonly SymNode[];
}

/** Whether pattern `p` could match subject `s` at all: a cheap head test used to prune the candidates of an argument. */
function compatible(env: Env, p: SymNode, s: SymNode): boolean {
  if (isPattern(p)) return true;
  if (!hasPattern(p)) return equalNodes(env.ops, p, s);
  if (p.t !== s.t) return false;
  if (p.t === "fn")
    return p.name === (s as typeof p).name && p.args.length === (s as typeof p).args.length;
  return true;
}

/**
 * The alternatives of an `add` or `mul` pattern against the arguments of a subject: every injective assignment of the
 * pattern's non-bare arguments to subject arguments (equal subject arguments counted once), in a fixed order. Each
 * alternative makes the goals that match the pairs and, when there are bare pattern variables, one goal that shares the
 * rest among them.
 */
class AcAlt implements Alt {
  private readonly conc: SymNode[] = [];
  private readonly bare: string[] = [];
  private readonly cand: number[][] = [];
  private readonly members = new Map<number, number[]>();
  private readonly cls: number[] = [];
  private readonly used: boolean[];
  private readonly pos: number[] = [];
  private readonly chosen: number[] = [];
  private started = false;
  private done = false;

  constructor(
    private readonly env: Env,
    private readonly t: "add" | "mul",
    pArgs: readonly SymNode[],
    private readonly sArgs: readonly SymNode[],
    private readonly root: boolean,
    private readonly allowRest: boolean,
  ) {
    for (const p of pArgs) {
      if (isPattern(p)) this.bare.push(p.name);
      else this.conc.push(p);
    }
    this.used = sArgs.map(() => false);
    const left = sArgs.length - this.conc.length;
    const ok =
      left >= 0 &&
      (this.bare.length > 0 ? left >= this.bare.length : left === 0 || (root && allowRest));
    if (!ok) {
      this.done = true;
      return;
    }
    for (const g of classify(env, sArgs)) {
      for (const j of g) this.cls[j] = g[0] as number;
      this.members.set(g[0] as number, g);
    }
    for (const p of this.conc) {
      const list: number[] = [];
      for (let j = 0; j < sArgs.length; j++) {
        env.meter.add(CHARGE.matchStep);
        if (compatible(env, p, sArgs[j] as SymNode)) list.push(j);
      }
      this.cand.push(list);
      if (list.length === 0) this.done = true;
    }
  }

  /** True when `j` is the first unused argument of its class (so equal arguments are tried once). */
  private firstUnused(j: number): boolean {
    const mem = this.members.get(this.cls[j] as number) as number[];
    for (const x of mem) {
      if (!this.used[x]) return x === j;
    }
    return false;
  }

  next(): Step | undefined {
    if (this.done) return undefined;
    const c = this.conc.length;
    if (c === 0) {
      this.done = true;
      return this.step();
    }
    let lvl: number;
    if (!this.started) {
      this.started = true;
      lvl = 0;
      this.pos[0] = -1;
    } else {
      lvl = c - 1;
      this.used[this.chosen[lvl] as number] = false;
    }
    for (;;) {
      const list = this.cand[lvl] as number[];
      let p = (this.pos[lvl] as number) + 1;
      let found = -1;
      for (; p < list.length; p++) {
        this.env.meter.add(CHARGE.matchStep);
        const j = list[p] as number;
        if (!this.used[j] && this.firstUnused(j)) {
          found = j;
          break;
        }
      }
      if (found < 0) {
        if (lvl === 0) {
          this.done = true;
          return undefined;
        }
        lvl--;
        this.used[this.chosen[lvl] as number] = false;
        continue;
      }
      this.pos[lvl] = p;
      this.chosen[lvl] = found;
      this.used[found] = true;
      if (lvl < c - 1) {
        lvl++;
        this.pos[lvl] = -1;
        continue;
      }
      return this.step();
    }
  }

  private step(): Step {
    const push: GoalItem[] = this.conc.map((p, i) => ({
      k: "m",
      p,
      s: this.sArgs[this.chosen[i] as number] as SymNode,
      root: false,
    }));
    const rem: SymNode[] = [];
    this.sArgs.forEach((s, j) => {
      if (!this.used[j]) rem.push(s);
    });
    if (this.bare.length > 0) push.push({ k: "r", t: this.t, names: this.bare, rem });
    return {
      binds: [],
      push,
      ...(this.root ? { rest: this.bare.length === 0 && this.allowRest ? rem : [] } : {}),
    };
  }
}

/**
 * The alternatives of sharing `rem` among several unbound bare pattern variables: the first variable takes a non-empty
 * sub-multiset (as large as possible first, equal arguments counted once), leaving at least one argument for each of the
 * others, which a further goal shares out.
 */
class SubsetAlt implements Alt {
  private readonly classes: number[][];
  private readonly max: number[];
  private readonly counts: number[];
  private size: number;
  private readonly maxSize: number;
  private first = true;
  private done = false;

  constructor(
    private readonly env: Env,
    private readonly t: "add" | "mul",
    private readonly names: readonly string[],
    private readonly rem: readonly SymNode[],
  ) {
    this.classes = classify(env, rem);
    this.max = this.classes.map((g) => g.length);
    this.counts = [...this.max];
    this.size = rem.length;
    this.maxSize = rem.length - (names.length - 1);
  }

  private decrement(): boolean {
    for (let k = this.counts.length - 1; k >= 0; k--) {
      const n = this.counts[k] as number;
      if (n > 0) {
        this.counts[k] = n - 1;
        this.size--;
        return true;
      }
      this.counts[k] = this.max[k] as number;
      this.size += this.max[k] as number;
    }
    return false;
  }

  next(): Step | undefined {
    for (;;) {
      if (this.done) return undefined;
      if (this.first) this.first = false;
      else if (!this.decrement()) {
        this.done = true;
        return undefined;
      }
      this.env.meter.add(CHARGE.matchStep);
      if (this.size < 1 || this.size > this.maxSize) continue;
      const take = new Set<number>();
      this.classes.forEach((g, k) => {
        for (let x = 0; x < (this.counts[k] as number); x++) take.add(g[x] as number);
      });
      const mine: SymNode[] = [];
      const others: SymNode[] = [];
      this.rem.forEach((n, j) => (take.has(j) ? mine : others).push(n));
      return {
        binds: [[this.names[0] as string, join(this.env, this.t, mine)]],
        push: [{ k: "r", t: this.t, names: this.names.slice(1), rem: others }],
      };
    }
  }
}

/**
 * A backtracking matcher of one pattern against one subject. `next()` returns the matches one at a time, in a fixed order,
 * and `undefined` once there are no more. With `allowRest` a root `add` or `mul` pattern may take a subset of the
 * subject's arguments (see the file comment).
 */
export class Matcher {
  private goals: Goals | null;
  private readonly map = new Map<string, SymNode>();
  private readonly trail: string[] = [];
  private readonly choices: Choice[] = [];
  private rest: readonly SymNode[] = [];
  private started = false;

  constructor(
    private readonly env: Env,
    pattern: SymNode,
    subject: SymNode,
    private readonly allowRest: boolean,
  ) {
    this.goals = { g: { k: "m", p: pattern, s: subject, root: true }, next: null };
  }

  next(): Solution | undefined {
    if (this.started) {
      if (!this.backtrack()) return undefined;
    } else this.started = true;
    for (;;) {
      if (this.goals === null) return { bindings: new Map(this.map), rest: this.rest };
      const cell = this.goals;
      this.goals = cell.next;
      if (!this.run(cell.g) && !this.backtrack()) return undefined;
    }
  }

  private pushGoals(items: readonly GoalItem[]): void {
    for (let i = items.length - 1; i >= 0; i--) {
      this.goals = { g: items[i] as GoalItem, next: this.goals };
    }
  }

  private undo(mark: number): void {
    while (this.trail.length > mark) this.map.delete(this.trail.pop() as string);
  }

  private bind(name: string, node: SymNode): boolean {
    const old = this.map.get(name);
    if (old !== undefined) return old === node || equalNodes(this.env.ops, old, node);
    this.map.set(name, node);
    this.trail.push(name);
    return true;
  }

  /** Takes the next alternative of the newest choice that has one; false when there is none. */
  private backtrack(): boolean {
    while (this.choices.length > 0) {
      const c = this.choices[this.choices.length - 1] as Choice;
      this.undo(c.trail);
      const step = c.alt.next();
      if (step === undefined) {
        this.choices.pop();
        continue;
      }
      this.goals = c.goals;
      let ok = true;
      for (const [n, v] of step.binds) {
        if (!this.bind(n, v)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (step.rest !== undefined) this.rest = step.rest;
      this.pushGoals(step.push);
      return true;
    }
    return false;
  }

  private run(g: GoalItem): boolean {
    this.env.meter.add(CHARGE.matchStep);
    if (g.k === "r") return this.share(g);
    const { p, s } = g;
    // a root sum or product may match some of the terms of the subject, whether or not it holds a variable
    const partial = g.root && this.allowRest && (p.t === "add" || p.t === "mul");
    if (!partial && !hasPattern(p)) return equalNodes(this.env.ops, p, s);
    switch (p.t) {
      case "var":
        return this.bind(p.name, s);
      case "pow":
      case "eq": {
        if (s.t !== p.t) return false;
        const sa = (s as typeof p).args;
        this.pushGoals([
          { k: "m", p: p.args[0], s: sa[0], root: false },
          { k: "m", p: p.args[1], s: sa[1], root: false },
        ]);
        return true;
      }
      case "fn": {
        if (s.t !== "fn" || s.name !== p.name || s.args.length !== p.args.length) return false;
        this.pushGoals(
          p.args.map((a, i) => ({ k: "m", p: a, s: s.args[i] as SymNode, root: false })),
        );
        return true;
      }
      case "add":
      case "mul": {
        if (s.t !== p.t) return false;
        const alt = new AcAlt(this.env, p.t, p.args, s.args, g.root, this.allowRest);
        this.choices.push({ goals: this.goals, trail: this.trail.length, alt });
        return this.backtrack();
      }
      default:
        return equalNodes(this.env.ops, p, s);
    }
  }

  /** Shares the arguments left over by an `add` or `mul` among its bare pattern variables. */
  private share(g: Extract<GoalItem, { k: "r" }>): boolean {
    const ops = this.env.ops;
    const rem = [...g.rem];
    const unbound: string[] = [];
    for (const name of g.names) {
      const b = this.map.get(name);
      if (b === undefined) {
        unbound.push(name);
        continue;
      }
      const parts: readonly SymNode[] =
        b.t === g.t ? (b as { args: readonly SymNode[] }).args : [b];
      for (const part of parts) {
        const idx = rem.findIndex((x) => equalNodes(ops, x, part));
        this.env.meter.add(CHARGE.matchStep + (idx < 0 ? rem.length : idx));
        if (idx < 0) return false;
        rem.splice(idx, 1);
      }
    }
    if (unbound.length === 0) return rem.length === 0;
    if (rem.length < unbound.length) return false;
    if (unbound.length === 1) return this.bind(unbound[0] as string, join(this.env, g.t, rem));
    this.choices.push({
      goals: this.goals,
      trail: this.trail.length,
      alt: new SubsetAlt(this.env, g.t, unbound, rem),
    });
    return this.backtrack();
  }
}

/**
 * Every match of `pattern` against `subject` (at the root), in the fixed order, at most `MAX_MATCHES`: one more is
 * `E_LIMIT_VALUE` (`detail { limit, value, what: "matches" }`), never a silent cut.
 */
export function matchAll(env: Env, pattern: SymNode, subject: SymNode): Solution[] {
  const m = new Matcher(env, pattern, subject, true);
  const out: Solution[] = [];
  for (let s = m.next(); s !== undefined; s = m.next()) {
    if (out.length >= MAX_MATCHES) {
      throw new ForgeError({
        code: "E_LIMIT_VALUE",
        message: `more than ${MAX_MATCHES} matches: narrow the pattern or the expression`,
        detail: { limit: MAX_MATCHES, value: out.length + 1, what: "matches" },
      });
    }
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------------------------------

/** The head of a pattern, for indexing: `undefined` for a bare pattern variable (it can match any node). */
function headKey(n: SymNode): string | undefined {
  if (n.t === "var" && n.name.charCodeAt(0) === 63) return undefined;
  switch (n.t) {
    case "fn":
      return `fn:${n.name}`;
    case "var":
    case "const":
      return `${n.t}:${n.name}`;
    default:
      return n.t;
  }
}

/**
 * A list of rules indexed by the head of their left side, so a node is tried only against the rules that could match it
 * (a rule whose left side is a bare pattern variable is tried against every node). The order of the rules is kept: the
 * first rule that applies wins.
 */
export class CompiledRules {
  readonly rules: readonly RuleEntry[];
  private readonly byKey = new Map<string, number[]>();
  private readonly wild: number[] = [];
  private readonly merged = new Map<string, readonly number[]>();

  constructor(rules: readonly RuleEntry[]) {
    this.rules = rules;
    rules.forEach((r, i) => {
      const k = headKey(r.lhs);
      if (k === undefined) this.wild.push(i);
      else {
        const l = this.byKey.get(k);
        if (l === undefined) this.byKey.set(k, [i]);
        else l.push(i);
      }
    });
  }

  /** The indices of the rules to try on a node, in rule order. */
  candidates(n: SymNode): readonly number[] {
    const k = headKey(n) as string;
    const own = this.byKey.get(k);
    if (own === undefined) return this.wild;
    if (this.wild.length === 0) return own;
    let m = this.merged.get(k);
    if (m === undefined) {
      m = [...own, ...this.wild].sort((a, b) => a - b);
      this.merged.set(k, m);
    }
    return m;
  }
}

/**
 * Whether a rule of the base library keeps the value of `node` in `deg` mode. An argument that names `pi` is read as
 * radians and any other as degrees, so the rewrite must not change whether its node names `pi` (`asin(1) -> pi/2` would
 * make a number an angle in radians); and a shift by `pi` (`sin(u+pi) -> -sin(u)`) holds only where `u` names `pi` too.
 */
function keepsAngles(
  rule: RuleEntry,
  bindings: Bindings,
  node: SymNode,
  out: SymNode,
  inAngle: boolean,
): boolean {
  if (namesPi(node) !== namesPi(out)) return false;
  // inside an argument a variable must not come or go: it may later be bound to an expression with `pi`
  if (inAngle && !sameAngleVars(node, out)) return false;
  const lhs = rule.lhs;
  if (lhs.t !== "fn" || !TRIG_FNS.has(lhs.name)) return true;
  const arg = lhs.args[0] as SymNode;
  if (arg.t !== "add" || !namesPi(arg)) return true;
  return arg.args.every((a) => !isPattern(a) || namesPi(bindings.get(a.name) as SymNode));
}

/**
 * Applies the first rule that matches the node (and whose condition holds) once, and returns the result; `undefined`
 * when none applies. A match of a subset of an `add` or `mul` keeps the left-over arguments: the result is the sum or the
 * product of the right side and them. Charged: one step per rule tried, one per match step, one per rule applied.
 */
export function rewriteNode(
  env: Env,
  rules: CompiledRules,
  node: SymNode,
  inAngle = false,
): SymNode | undefined {
  for (const i of rules.candidates(node)) {
    const rule = rules.rules[i] as RuleEntry;
    env.meter.add(CHARGE.ruleTry);
    const m = new Matcher(env, rule.lhs, node, true);
    for (let s = m.next(); s !== undefined; s = m.next()) {
      if (rule.cond !== null && !evalCond(env, rule.cond, s.bindings)) continue;
      env.meter.add(CHARGE.ruleApply);
      let out = substitute(env, rule.rhs, s.bindings);
      if (s.rest.length > 0) {
        out = node.t === "add" ? mkAdd(env, [out, ...s.rest]) : mkMul(env, [out, ...s.rest]);
      }
      if (env.degrees?.has(rule) === true && !keepsAngles(rule, s.bindings, node, out, inAngle)) {
        continue;
      }
      return out;
    }
  }
  return undefined;
}

/** Whether `kid` of `parent` is (part of) a trigonometric argument, given that of the parent. */
function isInAngle(parent: SymNode, inherited: boolean, kid: SymNode): boolean {
  if (parent.t === "fn" && TRIG_FNS.has(parent.name)) return true;
  if (!inherited) return false;
  return parent.t === "add" || parent.t === "mul" || angleKids(parent)[0] === kid;
}

/** One pass over the tree: `down` tries the rules on a node before its children, `up` after them. */
function pass(env: Env, rules: CompiledRules, root: SymNode, mode: "down" | "up"): SymNode {
  interface Frame {
    readonly node: SymNode;
    /** Whether the node is (part of) the argument of a trigonometric function, where `pi` names the angle. */
    readonly inAngle: boolean;
    visited: boolean;
    i: number;
    readonly out: SymNode[];
    changed: boolean;
  }
  const stack: Frame[] = [
    { node: root, inAngle: false, visited: false, i: 0, out: [], changed: false },
  ];
  let result: SymNode | undefined;
  const deliver = (built: SymNode, from: SymNode): void => {
    const parent = stack[stack.length - 1];
    if (parent === undefined) result = built;
    else {
      parent.out.push(built);
      if (built !== from) parent.changed = true;
    }
  };
  while (stack.length > 0) {
    const f = stack[stack.length - 1] as Frame;
    if (!f.visited) {
      f.visited = true;
      env.meter.add(CHARGE.nodeVisit);
      if (mode === "down") {
        const r = rewriteNode(env, rules, f.node, f.inAngle);
        if (r !== undefined) {
          stack.pop();
          deliver(r, f.node);
          continue;
        }
      }
    }
    const ks = kids(f.node);
    if (f.i < ks.length) {
      const kid = ks[f.i++] as SymNode;
      const inAngle = isInAngle(f.node, f.inAngle, kid);
      stack.push({ node: kid, inAngle, visited: false, i: 0, out: [], changed: false });
      continue;
    }
    stack.pop();
    let built = f.changed ? rebuild(env, f.node, f.out) : f.node;
    if (mode === "up") {
      const r = rewriteNode(env, rules, built, f.inAngle);
      if (r !== undefined) built = r;
    }
    deliver(built, f.node);
  }
  return result as SymNode;
}

/**
 * One top-down pass: a node is tried against the rules first (the first rule that applies is applied once), and when one
 * applies its result is final for this pass (the pass does not look inside the result); otherwise the pass goes on into
 * the children. Pre-order, one visit per node of the input.
 */
export function rewriteDown(env: Env, rules: CompiledRules, root: SymNode): SymNode {
  return pass(env, rules, root, "down");
}

/**
 * One bottom-up pass: the children are rewritten first, the node is rebuilt from them and then tried against the rules,
 * once, and the result is final for this pass. Post-order.
 */
export function rewriteUp(env: Env, rules: CompiledRules, root: SymNode): SymNode {
  return pass(env, rules, root, "up");
}

const CYCLE_TEXT = 200;

/**
 * Repeats a pass until the canonical form stops changing (a pass that returns a tree equal to its input, even when a rule
 * fired). At most `MAX_REWRITE_PASSES` passes (`E_LIMIT_STEPS`, `detail.where = "sym"`). The last `CYCLE_WINDOW` forms are
 * kept, and a form that is seen again is a cycle, reported as `E_RANGE` with `detail { reason: "cycle", cycle, period,
 * pass }`, where `cycle` is the texts of the forms of the cycle in order (each cut at 200 code units).
 */
export function rewriteFixpoint(
  env: Env,
  rules: CompiledRules,
  root: SymNode,
  strategy: "down" | "up" = "down",
): SymNode {
  const window: SymNode[] = [root];
  let cur = root;
  for (let passes = 1; ; passes++) {
    if (passes > MAX_REWRITE_PASSES) {
      throw new ForgeError({
        code: "E_LIMIT_STEPS",
        message: `the rewrite did not settle in ${MAX_REWRITE_PASSES} passes`,
        detail: { where: WHERE, limit: MAX_REWRITE_PASSES, reason: "passes" },
      });
    }
    const next = pass(env, rules, cur, strategy);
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
          message: `the rewrite cycles after ${passes} passes: ${texts.join(" -> ")} -> ${texts[0]}`,
          detail: { reason: "cycle", cycle: texts, period: texts.length, pass: passes },
        });
      }
    }
    window.push(next);
    if (window.length > CYCLE_WINDOW) window.shift();
    cur = next;
  }
}

/** The names of two sets of pattern variables sorted by code point (for stable messages). */
export function sortedNames(names: Iterable<string>): string[] {
  return [...names].sort(cpCompare);
}
