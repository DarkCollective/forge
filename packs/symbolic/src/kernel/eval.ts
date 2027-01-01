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
 * Substitution and evaluation of an expression (MATH.md section 6.3: `sym:where`, `sym:eval`, `sym:define`, and the
 * numeric pass of the `>num` verb). Like the rest of this directory it is dependency-free: everything that touches a
 * number goes through `NumOps` (canon.ts) and `EvalServices` (below), which the kind supplies over the math and qty
 * kinds.
 *
 * Evaluation is one bottom-up walk. Each node gives a result `R`: a plain value (an `int`, `num`, `rat`, `cplx` or `qty`)
 * while everything under it is a number, else a tree. So the unit `i` is a value (the exact complex number i), and
 * `i^2 + 1` is the value 0, with the rules of the math kinds (exactness, demotion), where the tree `x + i` keeps the
 * constant `i`. A value that has to go into a tree becomes a leaf (a complex value becomes `re + im*i`, as everywhere in
 * the kernel).
 *
 * What exact evaluation does (MATH.md section 5.5, "exactness rule", and MD10):
 *  - a bound variable is replaced by its value; a call of a lambda of the environment is expanded (depth at most
 *    `MAX_EXPAND_DEPTH`, each expansion charged); the built-in functions are applied to a number argument exactly where the
 *    math kinds give an exact result (`sqrt(4)` is 2, `sin(0)` is 0, `abs(-3)` is 3, `sin(30[deg])` is 1/2), and the node
 *    is kept where they have none (`sqrt(2)`, `ln(2)`, `sin(1)`). `math.mode` approx makes the math kinds return a `num`
 *    for such an argument, as it does for them.
 *  - a call of a function of the base library (`sec`, `cot`, ..., section `fn`) that the environment does not define is
 *    expanded like a lambda (`Scope.baseFn`; charged and depth-capped the same; an environment definition wins).
 *  - `pi` and `e` stay symbols. The trigonometric functions are exact at a rational multiple of `pi` that is a known angle
 *    (a multiple of pi/6 for `sin` and `cos`, of pi/4 for `tan`; `sin(pi/6)` is 1/2), whatever `math.angle` says: `pi`
 *    names radians. `asin`, `acos` and `atan` give a multiple of `pi` at the known values (`asin(1/2)` is `pi/6`), in
 *    radians mode; in degrees mode a number argument follows the math kinds (`asin(1/2)` is 30).
 *  - In `deg` mode a number argument of `sin`, `cos` and `tan` is in degrees, exact or float alike (`sin(30.0)` is the
 *    `num` for `sin(30)`), and `asin`, `acos`, `atan` and `atan2` return degrees. An argument that names `pi` (`namesPi`:
 *    in a sum, a product, the base of a power, `abs` or `sqrt`, after variables and lambdas are replaced, not inside any
 *    other function) is wholly in radians, in the exact and the numeric pass: `sin(pi/6 + 1/10)` reads radians. The
 *    numeric pass keeps the symbol `pi` in such an argument while it has an unknown, so that a later substitution
 *    still reads radians. The rules that finish a library function (`sec`, ...) keep that meaning (`Env.degrees`).
 *  - `d`, `int` and `sum` are never evaluated (they are rewritten by the topic packs); their arguments are evaluated as
 *    any other, so a variable that is bound is replaced even where it is an index. Bind only names that are not indices.
 *  - A float anywhere makes the numbers it meets floats (`2.0*x` keeps its coefficient 2.0; `sin(0.5)` is a `num`).
 *
 * The numeric pass (`numeric = true`) turns every leaf into a `num`, `pi` and `e` into their doubles, and applies every
 * function to a number argument; what has a free variable keeps its shape with float coefficients. It is run after an
 * exact pass, so an exact result is never lost to a function that only works in floats.
 *
 * Every walker is iterative; the only recursion is the expansion of a lambda, at most `MAX_EXPAND_DEPTH` deep.
 */
import { ForgeError } from "@forge/lang";
import type { Value } from "@forge/lang";
import {
  TRIG_FNS,
  angleKids,
  checkVarName,
  coerceError,
  expandParts,
  mkAdd,
  mkConst,
  mkEq,
  mkFn,
  mkLambda,
  mkMul,
  mkPow,
  mkVal,
  namesPi,
} from "./canon.js";
import type { Env, NumOps } from "./canon.js";
import {
  BUILTIN_FNS,
  CHARGE,
  MAX_EXPAND_DEPTH,
  MAX_POW_EXPONENT,
  RESERVED_NAMES,
  WHERE,
  bigOpCost,
} from "./types.js";
import type { LambdaNode, SymNode } from "./types.js";
import { COMPARISON_TEXT, VALUE_FNS, applyValueFn, isValueFn } from "./valuefns.js";

// ---------------------------------------------------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------------------------------------------------

/** What the evaluator needs from the math and qty kinds, on top of `NumOps`. */
export interface EvalServices {
  readonly ops: NumOps;
  /** True when `math.angle` is `deg` or `grad`: a plain number is then read in that unit by the math kinds. */
  readonly angleDeg: boolean;
  /** The exact complex number i. */
  imag(): Value;
  /** The doubles `pi` and `e`. */
  piNum(): Value;
  eNum(): Value;
  /** The value of an exact `int` or `rat` as a fraction in lowest terms, else `undefined`. */
  fraction(v: Value): { readonly n: bigint; readonly d: bigint } | undefined;
  /** The fraction `n/d` (`d >= 1`) as an `int` or a `rat`, demoted. */
  fromFraction(n: bigint, d: bigint): Value;
  /** The correctly rounded `num` of an `int`, `rat` or `qty` value, the `num` parts of a `cplx`. */
  toNum(v: Value): Value;
  /** True for a complex number (a `cplx` value, not a leaf). */
  isComplex(v: Value): boolean;
  /** True for a leaf or complex value that holds no float. */
  isExactValue(v: Value): boolean;
  /** A `num` or complex value with every `-0.0` part made `+0.0`. */
  positiveZeros(v: Value): Value;
  /** `base ^ k` of a value for a non-zero integer `k`, or `undefined` when it does not fold. */
  powValue(base: Value, k: bigint): Value | undefined;
  /** The real part, the imaginary part, the conjugate or the argument of a number, or `undefined` for "no exact result". */
  complexPart(name: "re" | "im" | "conj" | "arg", v: Value): Value | undefined;
  /**
   * The float power `a ^ b` of two values. A fractional power of a negative number is its principal complex value, as
   * the square root of one is, unless `math.complex` is off (`E_RANGE`).
   */
  fpowValue(a: Value, b: Value): Value;
  /**
   * The function `name` of a number value: an exact result, or `undefined` for "no exact result" (exact pass); a `num`
   * or complex result (numeric pass). Errors of the math kinds (`E_RANGE` for a domain error, `E_UNITS`) are raised.
   * In `deg` mode a real angle read or returned is in degrees, unless `radians` says the argument was written with `pi`.
   */
  applyFn(name: string, arg: Value, numeric: boolean, radians?: boolean): Value | undefined;
  /** `atan2(y, x)` of two number values, as `applyFn`. */
  applyAtan2(y: Value, x: Value, numeric: boolean): Value | undefined;
  /** The bits of the largest integer part of a value (for charging a power). */
  bitLength(v: Value): number;
}

/** The function names the evaluator applies, and that no lambda can take: the built-ins and `atan2`. */
export const EVAL_FNS: ReadonlySet<string> = new Set<string>([...BUILTIN_FNS, "atan2"]);

/** True for a name a lambda or an environment function cannot take (MATH.md section 6.3). */
export function isReservedFn(name: string): boolean {
  return RESERVED_NAMES.has(name) || name === "atan2" || Object.hasOwn(COMPARISON_TEXT, name);
}

// ---------------------------------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------------------------------

/** The result of evaluating a node: a plain value or a tree. */
export type R = { readonly k: "v"; readonly v: Value } | { readonly k: "n"; readonly n: SymNode };

const val = (v: Value): R => ({ k: "v", v });
const tree = (n: SymNode): R => ({ k: "n", n });

/** Refuses a call of a lambda with the wrong number of arguments, and one that is nested too deep. */
function checkCall(name: string, lambda: LambdaNode, args: number, depth: number): void {
  const { length } = lambda.params;
  if (length !== args) {
    throw coerceError(
      `${name} takes ${length} argument${length === 1 ? "" : "s"}, got ${args}`,
      0,
      {
        reason: "arity",
        name,
      },
    );
  }
  if (depth >= MAX_EXPAND_DEPTH) {
    throw new ForgeError({
      code: "E_LIMIT_STEPS",
      message: `the expansion of ${name} is nested more than ${MAX_EXPAND_DEPTH} deep`,
      detail: { where: WHERE, limit: MAX_EXPAND_DEPTH, what: "expansion depth", name },
    });
  }
}

/** The names of the functions that a tree calls and that are not built in, each once, in the order of the tree. */
export function calledFns(env: Env, root: SymNode): string[] {
  const names = new Set<string>();
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    env.meter.add(CHARGE.nodeVisit);
    if (n.t === "lambda") stack.push(n.body);
    if (!("args" in n)) continue;
    if (n.t === "fn" && !isReservedFn(n.name)) names.add(n.name);
    for (const a of [...n.args].reverse()) stack.push(a);
  }
  return [...names];
}

/** What an evaluation sees: the values of variables and the lambdas by name. */
export interface Scope {
  readonly vars: ReadonlyMap<string, R>;
  readonly fns: ReadonlyMap<string, LambdaNode>;
  /**
   * The function of the base library of that name (MATH.md section 7.2, section `fn`), or `undefined`: used for a call
   * whose name the environment does not define. Built once per evaluation, at most once per name.
   */
  readonly baseFn?: (name: string) => LambdaNode | undefined;
}

export const EMPTY_SCOPE: Scope = Object.freeze({ vars: new Map(), fns: new Map() });

// ---------------------------------------------------------------------------------------------------------------------
// Exact values of the known angles
// ---------------------------------------------------------------------------------------------------------------------

/** `sin(k * 30 degrees)` as `[numerator, denominator]`, or `undefined` when it is irrational. */
const SIN_30K: ReadonlyArray<readonly [bigint, bigint] | undefined> = [
  [0n, 1n],
  [1n, 2n],
  undefined,
  [1n, 1n],
  undefined,
  [1n, 2n],
  [0n, 1n],
  [-1n, 2n],
  undefined,
  [-1n, 1n],
  undefined,
  [-1n, 2n],
];

const mod = (a: bigint, m: bigint): number => Number(((a % m) + m) % m);

/**
 * `sin`, `cos` or `tan` of `c * pi` (`c = p/q`), exact at a known angle: `undefined` elsewhere. `tan` at an odd multiple of
 * pi/2 is `E_RANGE` (a domain error, as the quantity kind raises it).
 */
function trigOfPi(
  svc: EvalServices,
  name: string,
  c: { readonly n: bigint; readonly d: bigint },
): Value | undefined {
  if (name === "tan") {
    if ((4n * c.n) % c.d !== 0n) return undefined;
    const m = mod((4n * c.n) / c.d, 4n);
    if (m === 2) {
      throw new ForgeError({
        code: "E_RANGE",
        message: "tan: the tangent is undefined at an odd multiple of pi/2",
        detail: { reason: "domain", word: "tan" },
      });
    }
    return svc.fromFraction(m === 0 ? 0n : m === 1 ? 1n : -1n, 1n);
  }
  if ((6n * c.n) % c.d !== 0n) return undefined;
  const k = (6n * c.n) / c.d;
  const s = SIN_30K[mod(name === "sin" ? k : k + 3n, 12n)];
  return s === undefined ? undefined : svc.fromFraction(s[0], s[1]);
}

/** The inverse functions at the known values, as a multiple `[p, q]` of pi: `asin(1/2)` is `[1, 6]`. */
function inverseTable(
  name: string,
  x: { n: bigint; d: bigint },
): readonly [bigint, bigint] | undefined {
  const key = `${x.n}/${x.d}`;
  switch (name) {
    case "asin":
      return {
        "0/1": [0n, 1n],
        "1/2": [1n, 6n],
        "-1/2": [-1n, 6n],
        "1/1": [1n, 2n],
        "-1/1": [-1n, 2n],
      }[key] as readonly [bigint, bigint] | undefined;
    case "acos":
      return {
        "1/1": [0n, 1n],
        "1/2": [1n, 3n],
        "0/1": [1n, 2n],
        "-1/2": [2n, 3n],
        "-1/1": [1n, 1n],
      }[key] as readonly [bigint, bigint] | undefined;
    case "atan":
      return { "0/1": [0n, 1n], "1/1": [1n, 4n], "-1/1": [-1n, 4n] }[key] as
        readonly [bigint, bigint] | undefined;
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The evaluator
// ---------------------------------------------------------------------------------------------------------------------

/** A tree for a result: a value is a leaf (a complex value is `re + im*i`). */
export function toNode(env: Env, r: R): SymNode {
  if (r.k === "n") return r.n;
  if (env.ops.isLeaf(r.v)) return mkVal(env, r.v);
  // a pure imaginary number is `im*i`, with no zero real part (a float 0.0 would be kept as a term of the sum)
  const p = env.ops.parts(r.v);
  if (p !== undefined && (env.ops.intValue(p[0]) === 0n || (p[0].tag === "num" && p[0].v === 0))) {
    return mkMul(env, [mkVal(env, p[1]), mkConst(env, "i")]);
  }
  return expandParts(env, r.v);
}

/** A tree that is a leaf is its value, so folding goes on above it. */
function fromNode(n: SymNode): R {
  return n.t === "val" ? val(n.v) : tree(n);
}

const isInt = (ops: NumOps, v: Value): bigint | undefined => ops.intValue(v);

class Evaluator {
  constructor(
    private readonly env: Env,
    private readonly svc: EvalServices,
    private readonly scope: Scope,
    private readonly numeric: boolean,
  ) {}

  /** Evaluates `root` with the given local bindings (the parameters of a lambda being expanded). */
  run(root: SymNode, locals: ReadonlyMap<string, R> | undefined, depth: number): R {
    interface Frame {
      readonly node: SymNode;
      readonly keep: boolean;
      /** The numeric pass leaves `pi` a symbol here (`keepsPi`). */
      readonly keepPi: boolean;
      i: number;
      readonly out: R[];
    }
    const kidsOf = (n: SymNode): readonly SymNode[] => {
      switch (n.t) {
        case "add":
        case "mul":
        case "pow":
        case "eq":
          return n.args;
        case "fn":
          // only the condition of an `if`: the branch that is not taken must not be evaluated (`if(x>0,ln(x),0)`)
          return this.isIf(n) ? n.args.slice(0, 1) : n.args;
        default:
          return [];
      }
    };
    const stack: Frame[] = [{ node: root, keep: false, keepPi: false, i: 0, out: [] }];
    let result: R | undefined;
    while (stack.length > 0) {
      const f = stack[stack.length - 1] as Frame;
      const kids = kidsOf(f.node);
      if (f.i < kids.length) {
        // the exponent of a power stays an exact integer in the numeric pass: x^2 is not x^2.0
        const keep = f.node.t === "pow" && f.i === 1;
        const kid = kids[f.i++] as SymNode;
        stack.push({ node: kid, keep, keepPi: this.keepsPi(f.node, f.keepPi, kid), i: 0, out: [] });
        continue;
      }
      stack.pop();
      this.env.meter.add(CHARGE.nodeVisit);
      let r = this.combine(f.node, f.out, locals, depth, f.keep, f.keepPi);
      if (this.fromFloat(f.node, f.out, locals)) this.inexact.add(r);
      // An exact expression has no signed zero: a zero part counts as +0 (MATH.md section 6.1, the branch cut table),
      // and `-0.0` here is an artefact of the float arithmetic (`-2.0 * i`) that would pick the other side of a cut.
      else if (r.k === "v" && !this.inexact.has(r)) r = val(this.svc.positiveZeros(r.v));
      const parent = stack[stack.length - 1];
      if (parent === undefined) result = r;
      else parent.out.push(r);
    }
    return result as R;
  }

  /**
   * Whether `kid` of `parent` keeps the symbol `pi` in the numeric pass: it is (part of) an argument of a trigonometric
   * function written with `pi` that has an unknown, in `deg` mode. Turning `pi` into a double there would make the
   * expression read as degrees once the unknown is bound.
   */
  private keepsPi(parent: SymNode, inherited: boolean, kid: SymNode): boolean {
    if (!this.numeric || !this.svc.angleDeg) return false;
    if (parent.t === "fn" && TRIG_FNS.has(parent.name)) return namesPi(kid) && this.hasUnknown(kid);
    if (!inherited) return false;
    const through = angleKids(parent);
    // `through` is all of the parent's arguments, or the base of a power alone
    return parent.t === "add" || parent.t === "mul" || through[0] === kid;
  }

  /** `hasVariable` of a node of the tree being approximated, found once for all of its nodes. */
  private hasUnknown(node: SymNode): boolean {
    let known = this.unknowns.get(node);
    if (known === undefined) {
      // post-order over what is not yet known, so that nested trigonometric functions are walked once
      const stack: SymNode[] = [node];
      while (stack.length > 0) {
        const n = stack[stack.length - 1] as SymNode;
        const kids =
          n.t === "add" || n.t === "mul" || n.t === "pow" || n.t === "fn" || n.t === "eq"
            ? n.args
            : [];
        const todo = kids.filter((k) => !this.unknowns.has(k));
        if (todo.length > 0) {
          for (const k of todo) stack.push(k);
          continue;
        }
        stack.pop();
        this.unknowns.set(n, n.t === "var" || kids.some((k) => this.unknowns.get(k) === true));
      }
      known = this.unknowns.get(node) as boolean;
    }
    return known;
  }

  private readonly unknowns = new Map<SymNode, boolean>();

  /** The results that come from a float, whose signed zeros are meant and are kept. */
  private readonly inexact = new WeakSet<R>();

  /** Whether the node, or anything it is computed from, is a float. */
  private fromFloat(
    n: SymNode,
    kids: readonly R[],
    locals: ReadonlyMap<string, R> | undefined,
  ): boolean {
    if (kids.some((k) => this.inexact.has(k))) return true;
    if (n.t === "val") return !this.svc.isExactValue(n.v);
    if (n.t !== "var") return false;
    const local = locals?.get(n.name);
    if (local !== undefined) return this.inexact.has(local);
    const bound = this.scope.vars.get(n.name);
    if (bound === undefined) return false;
    return bound.k === "v" ? !this.svc.isExactValue(bound.v) : !isExactTree(this.svc, bound.n);
  }

  private combine(
    n: SymNode,
    kids: readonly R[],
    locals: ReadonlyMap<string, R> | undefined,
    depth: number,
    keep: boolean,
    keepPi: boolean,
  ): R {
    const { env, svc } = this;
    switch (n.t) {
      case "val":
        return val(
          this.numeric && !(keep && svc.ops.intValue(n.v) !== undefined) ? svc.toNum(n.v) : n.v,
        );
      case "var": {
        const bound = locals?.get(n.name) ?? this.scope.vars.get(n.name);
        return bound ?? tree(n);
      }
      case "const": {
        if (n.name === "i") return val(this.numeric ? svc.toNum(svc.imag()) : svc.imag());
        if (this.numeric && !(keepPi && n.name === "pi")) {
          return val(n.name === "pi" ? svc.piNum() : svc.eNum());
        }
        return tree(n);
      }
      case "add":
        return this.fold(kids, true);
      case "mul":
        return this.fold(kids, false);
      case "pow":
        return this.power(kids[0] as R, kids[1] as R);
      case "fn":
        if (this.isIf(n)) return this.choose(n, kids[0] as R, locals, depth);
        return this.call(n, kids, depth);
      case "eq":
        return tree(mkEq(env, toNode(env, kids[0] as R), toNode(env, kids[1] as R)));
      case "lambda":
        return tree(n);
    }
  }

  /** Whether the node is the conditional `if(condition, a, b)`, and not a function the environment calls `if`. */
  private isIf(n: SymNode & { t: "fn" }): boolean {
    return n.name === "if" && n.args.length === 3 && !this.scope.fns.has("if");
  }

  /** `if(condition, a, b)`: `a` where the condition is a number other than 0, `b` where it is 0, else the node. */
  private choose(
    n: SymNode & { t: "fn" },
    condition: R,
    locals: ReadonlyMap<string, R> | undefined,
    depth: number,
  ): R {
    const { env, svc } = this;
    if (depth >= MAX_EXPAND_DEPTH) {
      throw new ForgeError({
        code: "E_LIMIT_STEPS",
        message: `if is nested more than ${MAX_EXPAND_DEPTH} deep`,
        detail: { where: WHERE, limit: MAX_EXPAND_DEPTH, what: "expansion depth", name: "if" },
      });
    }
    const [, yes, no] = n.args as readonly [SymNode, SymNode, SymNode];
    if (condition.k === "v") {
      const zero =
        svc.ops.intValue(condition.v) === 0n || (condition.v.tag === "num" && condition.v.v === 0);
      return this.run(zero ? no : yes, locals, depth + 1);
    }
    // not decided yet: both branches are kept, and one that has no value here may be the one that is not taken
    const branch = (kid: SymNode): SymNode => {
      try {
        return toNode(env, this.run(kid, locals, depth + 1));
      } catch (e) {
        if (!(e instanceof ForgeError) || !["E_RANGE", "E_DIV_ZERO"].includes(e.code)) throw e;
        const bound = new Map<string, SymNode>();
        for (const [name, r] of [...this.scope.vars, ...(locals ?? [])]) {
          bound.set(name, toNode(env, r));
        }
        return substitute(env, kid, bound);
      }
    };
    return tree(mkFn(env, "if", [toNode(env, condition), branch(yes), branch(no)]));
  }

  /** A sum or a product: the values are folded into one value first, then the trees are built around it. */
  private fold(kids: readonly R[], isAdd: boolean): R {
    const { env, svc } = this;
    const ops = svc.ops;
    let acc: Value | undefined;
    const nodes: SymNode[] = [];
    for (const k of kids) {
      if (k.k === "v") {
        acc = acc === undefined ? k.v : isAdd ? ops.add(acc, k.v) : ops.mul(acc, k.v);
        env.meter.add(1);
      } else nodes.push(k.n);
    }
    if (nodes.length === 0) return val(acc as Value);
    const all = acc === undefined ? nodes : [toNode(env, val(acc)), ...nodes];
    return fromNode(isAdd ? mkAdd(env, all) : mkMul(env, all));
  }

  private power(b: R, e: R): R {
    const { env, svc } = this;
    const ops = svc.ops;
    if (b.k === "v" && e.k === "v") {
      const k = isInt(ops, e.v);
      if (k !== undefined) {
        if (k === 0n) return val(ops.intOf(1n));
        const a = k < 0n ? -k : k;
        if (a <= BigInt(MAX_POW_EXPONENT)) {
          env.meter.add(bigOpCost(svc.bitLength(b.v) * Number(a)));
          const r = svc.powValue(b.v, k);
          if (r !== undefined) return val(r);
        }
      } else if (this.numeric) {
        env.meter.add(1);
        return val(svc.fpowValue(b.v, e.v));
      }
    }
    return fromNode(mkPow(env, toNode(env, b), toNode(env, e)));
  }

  private call(node: SymNode & { t: "fn" }, kids: readonly R[], depth: number): R {
    const { env } = this;
    const name = node.name;
    let keep = false;
    if (isValueFn(name) && !this.scope.fns.has(name)) {
      const [min, max] = VALUE_FNS[name] as readonly [number, number];
      if (kids.length < min || kids.length > max) {
        const takes = max === Infinity ? `at least ${min}` : min === max ? min : `${min} or ${max}`;
        throw coerceError(
          `${name} takes ${takes} argument${max === 1 || takes === "at least 1" ? "" : "s"}, got ${kids.length}`,
          0,
          { reason: "arity", name },
        );
      }
      if (kids.every((k) => k.k === "v")) {
        const values = kids.map((k) => (k as R & { k: "v" }).v);
        const r = applyValueFn(this.svc, (c) => env.meter.add(c), name, values, this.numeric);
        if (r !== undefined) return val(r);
        // log10(5) stays for the numeric pass, whose decimal is nearer than that of ln(5)/ln(10)
        keep = isReal(this.svc, values[0] as Value);
      }
    }
    const lambda = this.scope.fns.get(name) ?? (keep ? undefined : this.scope.baseFn?.(name));
    if (lambda !== undefined && !isReservedFn(name)) {
      checkCall(name, lambda, kids.length, depth);
      env.meter.add(CHARGE.expansion);
      const frame = new Map<string, R>();
      lambda.params.forEach((p, i) => frame.set(p, kids[i] as R));
      // the parameters hide the variables of the environment; the other names are the environment's
      return this.run(lambda.body, frame, depth + 1);
    }
    if (EVAL_FNS.has(name)) {
      // the exact pass applies nothing to a tree with `pi` in it; the numeric pass must remember it was there
      const radians =
        this.numeric && TRIG_FNS.has(name) && kids.length === 1 && namesPi(node.args[0] as SymNode);
      const applied = this.builtin(name, kids, radians);
      if (applied !== undefined) return applied;
    }
    return fromNode(
      mkFn(
        env,
        name,
        kids.map((k) => toNode(env, k)),
      ),
    );
  }

  /** A built-in function of evaluated arguments, or `undefined` to keep the node. */
  private builtin(name: string, kids: readonly R[], radians: boolean): R | undefined {
    const { env, svc } = this;
    if (name === "atan2") {
      const [y, x] = kids as [R, R];
      if (y.k === "v" && x.k === "v") {
        env.meter.add(CHARGE.generic);
        const r = svc.applyAtan2(y.v, x.v, this.numeric);
        return r === undefined ? undefined : val(r);
      }
      return undefined;
    }
    const a = kids[0] as R;
    if (a.k === "v") {
      if (!this.numeric && !svc.angleDeg && !svc.isComplex(a.v)) {
        const fr = svc.fraction(a.v);
        const t = fr === undefined ? undefined : inverseTable(name, fr);
        if (t !== undefined) {
          if (t[0] === 0n) return val(svc.ops.intOf(0n));
          return fromNode(
            mkMul(env, [mkVal(env, svc.fromFraction(t[0], t[1])), mkConst(env, "pi")]),
          );
        }
      }
      env.meter.add(CHARGE.generic);
      const r = svc.applyFn(name, a.v, this.numeric, radians);
      return r === undefined ? undefined : val(r);
    }
    if (!this.numeric && (name === "sin" || name === "cos" || name === "tan")) {
      const c = piMultiple(svc, a.n);
      if (c !== undefined) {
        const r = trigOfPi(svc, name, c);
        if (r !== undefined) return val(r);
      }
    }
    return undefined;
  }
}

/** Whether a value is a real number (a quantity is not one here). */
const isReal = (svc: EvalServices, v: Value): boolean =>
  v.tag === "num" || svc.fraction(v) !== undefined;

/** `c` when the tree is `c*pi` for an exact fraction `c` (or `pi` alone), else `undefined`. */
function piMultiple(
  svc: EvalServices,
  n: SymNode,
): { readonly n: bigint; readonly d: bigint } | undefined {
  if (n.t === "const" && n.name === "pi") return { n: 1n, d: 1n };
  if (n.t === "mul" && n.args.length === 2) {
    const [a, b] = n.args as [SymNode, SymNode];
    if (a.t === "val" && b.t === "const" && b.name === "pi") return svc.fraction(a.v);
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------------------------------------------------------

/** Evaluates a tree: the result of the exact pass, or of the numeric pass. */
export function evaluate(
  env: Env,
  svc: EvalServices,
  root: SymNode,
  scope: Scope,
  numeric: boolean,
): R {
  try {
    return new Evaluator(env, svc, scope, numeric).run(root, undefined, 0);
  } finally {
    env.meter.flush();
  }
}

/**
 * `sym:where`: the tree with each variable of `bindings` replaced by its tree, and nothing else done beyond the
 * canonical form C1' (a sum of numbers folds, a power of a number folds). No function is applied. A call of a function in
 * `fns` is replaced by its body with the arguments in it, at most `MAX_EXPAND_DEPTH` deep; without `fns` none is.
 * Iterative, but for that expansion.
 */
export function substitute(
  env: Env,
  root: SymNode,
  bindings: ReadonlyMap<string, SymNode>,
  fns: ReadonlyMap<string, LambdaNode> = new Map(),
  depth = 0,
): SymNode {
  if (bindings.size === 0 && fns.size === 0) return root;
  interface Frame {
    readonly node: SymNode;
    i: number;
    readonly out: SymNode[];
  }
  const stack: Frame[] = [{ node: root, i: 0, out: [] }];
  let result: SymNode | undefined;
  try {
    while (stack.length > 0) {
      const f = stack[stack.length - 1] as Frame;
      const n = f.node;
      const kids: readonly SymNode[] =
        n.t === "add" || n.t === "mul" || n.t === "pow" || n.t === "fn" || n.t === "eq"
          ? n.args
          : n.t === "lambda"
            ? [n.body]
            : [];
      if (f.i < kids.length) {
        stack.push({ node: kids[f.i++] as SymNode, i: 0, out: [] });
        continue;
      }
      stack.pop();
      env.meter.add(CHARGE.nodeVisit);
      let built: SymNode;
      switch (n.t) {
        case "val":
        case "const":
          built = n;
          break;
        case "var":
          built = bindings.get(n.name) ?? n;
          break;
        case "add":
          built = mkAdd(env, f.out);
          break;
        case "mul":
          built = mkMul(env, f.out);
          break;
        case "pow":
          built = mkPow(env, f.out[0] as SymNode, f.out[1] as SymNode);
          break;
        case "fn": {
          const lambda = isReservedFn(n.name) ? undefined : fns.get(n.name);
          if (lambda === undefined) {
            built = mkFn(env, n.name, f.out);
            break;
          }
          checkCall(n.name, lambda, f.out.length, depth);
          env.meter.add(CHARGE.expansion);
          const given = new Map(lambda.params.map((p, i) => [p, f.out[i] as SymNode]));
          built = substitute(env, lambda.body, given, fns, depth + 1);
          break;
        }
        case "eq":
          built = mkEq(env, f.out[0] as SymNode, f.out[1] as SymNode);
          break;
        case "lambda":
          built = mkLambda(env, n.params, f.out[0] as SymNode);
          break;
      }
      const parent = stack[stack.length - 1];
      if (parent === undefined) result = built;
      else parent.out.push(built);
    }
  } finally {
    env.meter.flush();
  }
  return result as SymNode;
}

/** True when the tree holds no float leaf (a quantity is asked through the services). */
export function isExactTree(svc: EvalServices, root: SymNode): boolean {
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    switch (n.t) {
      case "val":
        if (!svc.isExactValue(n.v)) return false;
        break;
      case "add":
      case "mul":
      case "pow":
      case "fn":
      case "eq":
        for (const a of n.args) stack.push(a);
        break;
      case "lambda":
        stack.push(n.body);
        break;
      default:
        break;
    }
  }
  return true;
}

/** True when the tree holds a variable. */
export function hasVariable(root: SymNode): boolean {
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    switch (n.t) {
      case "var":
        return true;
      case "add":
      case "mul":
      case "pow":
      case "fn":
      case "eq":
        for (const a of n.args) stack.push(a);
        break;
      case "lambda":
        stack.push(n.body);
        break;
      default:
        break;
    }
  }
  return false;
}

/** True when the tree holds the constant `i`. */
export function hasImaginary(root: SymNode): boolean {
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    if (n.t === "const" && n.name === "i") return true;
    if (n.t === "add" || n.t === "mul" || n.t === "pow" || n.t === "fn" || n.t === "eq") {
      for (const a of n.args) stack.push(a);
    }
  }
  return false;
}

/** A lambda for `define`: the name is not reserved, the parameters are valid and distinct. */
export function makeLambda(
  env: Env,
  name: string,
  params: readonly string[],
  body: SymNode,
): LambdaNode {
  checkVarName(name, false);
  if (isReservedFn(name)) {
    throw coerceError(`'${name}' is a built-in function name and cannot be redefined`, 0, {
      reason: "reserved",
      name,
    });
  }
  return mkLambda(env, params, body);
}
