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
 * The polynomial kernel (M4.5, MATH.md sections 6.3 and 10): an expression read as a dense univariate polynomial in one
 * variable, the exact arithmetic that division and gcd need, and the expression built back from coefficients.
 *
 * Coefficient domain (decided here, documented in the words):
 *  - `coeffs` and `from-coeffs` take any coefficient free of the variable: a number, a quantity, or an expression in
 *    other variables (`a*x^2+b` has the coefficients `[b 0 a]`). Coefficients are combined with the canonical
 *    constructors only, so `a*x+a*x` has the single coefficient `a+a` (like terms of a symbolic coefficient are not
 *    collected; numbers fold). A coefficient is a number leaf (a number or a quantity) or an expression.
 *  - `poly-divmod` and `poly-gcd` need a field: every coefficient must be an exact `int` or `rat`. A float, a quantity,
 *    a complex number or a symbolic coefficient is `E_TYPE` (Gaussian rationals are not supported).
 *
 * Limits: a degree above `MAX_POLY_DEGREE` (256) at any point is `E_LIMIT_VALUE` (`what` is `degree`); a product that
 * would make more than `MAX_EXPAND_TERMS` (5000) products of terms is `E_LIMIT_VALUE` (`what` is `terms`), predicted
 * before the work is done; the work cap of the call is `E_LIMIT_STEPS`. The only recursion is over the nesting of the
 * expression, which `MAX_DEPTH` bounds.
 *
 * Charges: one unit per term made (`CHARGE.term`), the constructors' own charges, and for the rational arithmetic
 * `bigOpCost` of the operand bits per operation. The charge depends only on the input and the algorithm.
 */
import { ForgeError } from "@forge/lang";
import type { Value } from "@forge/lang";
import { limitError, mkAdd, mkDiv, mkMul, mkPow, mkVal, mkVar } from "./canon.js";
import type { Env } from "./canon.js";
import { printNode } from "./print.js";
import { CHARGE, MAX_EXPAND_TERMS, MAX_POLY_DEGREE, bigOpCost } from "./types.js";
import type { SymNode } from "./types.js";

/** A dense polynomial: the coefficient of `x^k` at index `k`; no trailing zero; the zero polynomial is `[]`. */
export type Poly = readonly SymNode[];

const typeError = (word: string, name: string, message: string, actual: string): ForgeError =>
  new ForgeError({
    code: "E_TYPE",
    message: `${word}: ${message}`,
    detail: { expected: "polynomial", actual, word, var: name },
  });

const isZero = (env: Env, n: SymNode): boolean => n.t === "val" && env.ops.intValue(n.v) === 0n;

function checkDegree(d: number | bigint): void {
  if (d > MAX_POLY_DEGREE) {
    throw limitError("degree", MAX_POLY_DEGREE, d > 1n << 40n ? 1 << 30 : Number(d));
  }
}

const zero = (env: Env): SymNode => mkVal(env, env.ops.intOf(0n));

function trim(env: Env, p: SymNode[]): SymNode[] {
  while (p.length > 0 && isZero(env, p[p.length - 1] as SymNode)) p.pop();
  return p;
}

// ---------------------------------------------------------------------------------------------------------------------
// Does a tree hold the variable
// ---------------------------------------------------------------------------------------------------------------------

/** For each node of the tree: does its subtree hold the variable `name`? Iterative, each distinct node once. */
function holdsVar(env: Env, root: SymNode, name: string): Map<SymNode, boolean> {
  const memo = new Map<SymNode, boolean>();
  const stack: { n: SymNode; done: boolean }[] = [{ n: root, done: false }];
  while (stack.length > 0) {
    const top = stack[stack.length - 1] as { n: SymNode; done: boolean };
    const n = top.n;
    if (memo.has(n)) {
      stack.pop();
      continue;
    }
    const kids: readonly SymNode[] =
      n.t === "add" || n.t === "mul" || n.t === "pow" || n.t === "fn" || n.t === "eq"
        ? n.args
        : n.t === "lambda"
          ? [n.body]
          : [];
    if (!top.done) {
      top.done = true;
      env.meter.add(CHARGE.nodeVisit);
      for (const k of kids) if (!memo.has(k)) stack.push({ n: k, done: false });
      continue;
    }
    stack.pop();
    memo.set(n, n.t === "var" ? n.name === name : kids.some((k) => memo.get(k) === true));
  }
  return memo;
}

/** True when the tree does not hold the variable `name` (a lambda's parameters are not looked at: its body is). */
export function freeOf(env: Env, root: SymNode, name: string): boolean {
  return holdsVar(env, root, name).get(root) !== true;
}

// ---------------------------------------------------------------------------------------------------------------------
// Generic polynomials (coefficients are expressions free of the variable)
// ---------------------------------------------------------------------------------------------------------------------

function polyAdd(env: Env, a: Poly, b: Poly): SymNode[] {
  const n = Math.max(a.length, b.length);
  const out: SymNode[] = [];
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    env.meter.add(CHARGE.term);
    out.push(
      x === undefined || isZero(env, x)
        ? ((y as SymNode | undefined) ?? zero(env))
        : y === undefined || isZero(env, y)
          ? x
          : mkAdd(env, [x, y]),
    );
  }
  return trim(env, out);
}

function polyMul(env: Env, a: Poly, b: Poly): SymNode[] {
  if (a.length === 0 || b.length === 0) return [];
  checkDegree(a.length - 1 + (b.length - 1));
  const na = a.filter((c) => !isZero(env, c)).length;
  const nb = b.filter((c) => !isZero(env, c)).length;
  if (na * nb > MAX_EXPAND_TERMS) throw limitError("terms", MAX_EXPAND_TERMS, na * nb);
  const parts: SymNode[][] = Array.from({ length: a.length + b.length - 1 }, () => []);
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as SymNode;
    if (isZero(env, x)) continue;
    for (let j = 0; j < b.length; j++) {
      const y = b[j] as SymNode;
      if (isZero(env, y)) continue;
      env.meter.add(CHARGE.term);
      (parts[i + j] as SymNode[]).push(mkMul(env, [x, y]));
    }
  }
  return trim(
    env,
    parts.map((ts) => (ts.length === 0 ? mkVal(env, env.ops.intOf(0n)) : mkAdd(env, ts))),
  );
}

function polyPow(env: Env, p: Poly, k: bigint): SymNode[] {
  if (k === 0n) return [mkVal(env, env.ops.intOf(1n))];
  if (p.length === 0) return [];
  const d = BigInt(p.length - 1);
  checkDegree(d * k);
  const kInt = mkVal(env, env.ops.intOf(k));
  if (p.length === 1) return trim(env, [mkPow(env, p[0] as SymNode, kInt)]);
  const nonzero = p.filter((c) => !isZero(env, c));
  if (nonzero.length === 1) {
    // a monomial c*x^m: c^k * x^(m*k), without any multiplication
    const out: SymNode[] = Array.from({ length: p.length * Number(k) - Number(k) + 1 }, () =>
      mkVal(env, env.ops.intOf(0n)),
    );
    out[(p.length - 1) * Number(k)] = mkPow(env, nonzero[0] as SymNode, kInt);
    return out;
  }
  let result: SymNode[] = [mkVal(env, env.ops.intOf(1n))];
  let base: SymNode[] = [...p];
  let e = k;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = polyMul(env, result, base);
    e >>= 1n;
    if (e > 0n) base = polyMul(env, base, base);
  }
  return result;
}

/**
 * The polynomial of `root` in the variable `name`. `E_TYPE` (message names the offending part) when it is not one: a
 * function of the variable, a negative or non-integer exponent of it, the variable in an exponent, an equation.
 */
export function toPoly(env: Env, root: SymNode, name: string, word: string): Poly {
  if (root.t === "eq" || root.t === "lambda") {
    throw typeError(
      word,
      name,
      `expected an expression, got ${root.t === "eq" ? "an equation" : "a function"}`,
      root.t,
    );
  }
  const has = holdsVar(env, root, name);
  const show = (n: SymNode): string => printNode(env.ops, n, 40);
  const go = (n: SymNode): Poly => {
    env.meter.add(CHARGE.nodeVisit);
    if (has.get(n) !== true) return isZero(env, n) ? [] : [n];
    switch (n.t) {
      case "var":
        return [mkVal(env, env.ops.intOf(0n)), mkVal(env, env.ops.intOf(1n))];
      case "add":
        return n.args.reduce<Poly>((acc, a) => polyAdd(env, acc, go(a)), []);
      case "mul":
        return n.args.reduce<Poly>(
          (acc, a) => polyMul(env, acc, go(a)),
          [mkVal(env, env.ops.intOf(1n))],
        );
      case "pow": {
        const e = n.args[1];
        const k = e.t === "val" ? env.ops.intValue(e.v) : undefined;
        if (k === undefined || k < 0n) {
          throw typeError(
            word,
            name,
            `not a polynomial in ${name}: the exponent of ${show(n.args[0])} is ${show(e)}, not a whole number of at least 0`,
            "pow",
          );
        }
        return polyPow(env, go(n.args[0]), k);
      }
      case "fn":
        throw typeError(
          word,
          name,
          `not a polynomial in ${name}: ${show(n)} is a function of ${name}`,
          "fn",
        );
      default:
        throw typeError(word, name, `not a polynomial in ${name}: ${show(n)}`, n.t);
    }
  };
  return go(root);
}

/** The expression `sum c[k] * x^k` in canonical form (a zero coefficient leaves its term out; none at all is 0). */
export function fromPoly(env: Env, coeffs: readonly SymNode[], name: string): SymNode {
  checkDegree(Math.max(0, coeffs.length - 1));
  const x = mkVar(env, name);
  const terms: SymNode[] = [];
  coeffs.forEach((c, k) => {
    if (isZero(env, c)) return;
    env.meter.add(CHARGE.term);
    terms.push(
      k === 0
        ? c
        : mkMul(env, [c, k === 1 ? x : mkPow(env, x, mkVal(env, env.ops.intOf(BigInt(k))))]),
    );
  });
  return terms.length === 0 ? mkVal(env, env.ops.intOf(0n)) : mkAdd(env, terms);
}

// ---------------------------------------------------------------------------------------------------------------------
// Exact rational polynomials, for division and gcd
// ---------------------------------------------------------------------------------------------------------------------

/** A rational in lowest terms, `d > 0`. */
interface Q {
  readonly n: bigint;
  readonly d: bigint;
}
const ZQ: Q = { n: 0n, d: 1n };

const bitsOf = (x: bigint): number => (x < 0n ? -x : x).toString(16).length * 4;

function bigGcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

class Rat {
  constructor(private readonly env: Env) {}
  private charge(...xs: Q[]): void {
    const bits = Math.max(...xs.map((x) => Math.max(bitsOf(x.n), bitsOf(x.d))));
    this.env.meter.add(bigOpCost(bits) * (1 + Math.ceil(bits / 64)));
  }
  make(n: bigint, d: bigint): Q {
    if (n === 0n) return ZQ;
    const g = bigGcd(n, d);
    const s = d < 0n ? -1n : 1n;
    return { n: (s * n) / g, d: (s * d) / g };
  }
  add(a: Q, b: Q): Q {
    this.charge(a, b);
    return this.make(a.n * b.d + b.n * a.d, a.d * b.d);
  }
  sub(a: Q, b: Q): Q {
    this.charge(a, b);
    return this.make(a.n * b.d - b.n * a.d, a.d * b.d);
  }
  mul(a: Q, b: Q): Q {
    this.charge(a, b);
    return this.make(a.n * b.n, a.d * b.d);
  }
  div(a: Q, b: Q): Q {
    this.charge(a, b);
    return this.make(a.n * b.d, a.d * b.n);
  }
}

/** The rational polynomial of a generic one, or `E_TYPE` when a coefficient is not an exact `int` or `rat`. */
function toRational(env: Env, p: Poly, name: string, word: string): Q[] {
  return p.map((c) => {
    if (c.t === "val") {
      const v = c.v;
      if (v.tag === "int") return { n: BigInt(v.v), d: 1n };
      if (v.tag === "ext" && v.kind === "rat") {
        const r = v.v as { n: bigint; d: bigint };
        return { n: r.n, d: r.d };
      }
    }
    throw typeError(
      word,
      name,
      `the coefficients must be exact integers or fractions, got ${printNode(env.ops, c, 40)}`,
      c.t === "val" ? (c.v.tag === "ext" ? `ext{${c.v.kind}}` : c.v.tag) : "sym",
    );
  });
}

function qValue(env: Env, q: Q): SymNode {
  if (q.d === 1n) return mkVal(env, env.ops.intOf(q.n));
  return mkDiv(env, mkVal(env, env.ops.intOf(q.n)), mkVal(env, env.ops.intOf(q.d)));
}

const qTrim = (p: Q[]): Q[] => {
  while (p.length > 0 && (p[p.length - 1] as Q).n === 0n) p.pop();
  return p;
};

/** Long division over the rationals: `a = q*b + r` with `deg r < deg b`. `b` is not zero. */
function qDivmod(rat: Rat, env: Env, a: readonly Q[], b: readonly Q[]): { q: Q[]; r: Q[] } {
  const r = [...a];
  const db = b.length - 1;
  const lead = b[db] as Q;
  const q: Q[] = r.length > db ? Array.from({ length: r.length - db }, () => ZQ) : [];
  for (let i = r.length - 1; i >= db; i--) {
    const top = r[i] as Q;
    if (top.n === 0n) continue;
    const c = rat.div(top, lead);
    q[i - db] = c;
    for (let j = 0; j <= db; j++) {
      env.meter.add(CHARGE.term);
      r[i - db + j] = rat.sub(r[i - db + j] as Q, rat.mul(c, b[j] as Q));
    }
  }
  return { q: qTrim(q), r: qTrim(r.slice(0, db)) };
}

/** The same polynomial scaled to integer coefficients with no common factor and a positive leading one. */
function primitive(rat: Rat, p: readonly Q[]): Q[] {
  if (p.length === 0) return [];
  let lcm = 1n;
  for (const c of p) lcm = (lcm / bigGcd(lcm, c.d)) * c.d;
  const ints = p.map((c) => (c.n * lcm) / c.d);
  let g = 0n;
  for (const x of ints) g = bigGcd(g, x);
  const s = (ints[ints.length - 1] as bigint) < 0n ? -g : g;
  return ints.map((x) => rat.make(x / s, 1n));
}

function monic(rat: Rat, p: Q[]): Q[] {
  if (p.length === 0) return p;
  const lead = p[p.length - 1] as Q;
  return p.map((c) => rat.div(c, lead));
}

const nodes = (env: Env, p: readonly Q[]): SymNode[] => p.map((c) => qValue(env, c));

/** `a = q*b + r`, `deg r < deg b`, over exact rational coefficients. `E_DIV_ZERO` when `b` is 0. */
export function polyDivmod(
  env: Env,
  a: Poly,
  b: Poly,
  name: string,
  word: string,
): { q: SymNode[]; r: SymNode[] } {
  const A = toRational(env, a, name, word);
  const B = toRational(env, b, name, word);
  if (B.length === 0) {
    throw new ForgeError({
      code: "E_DIV_ZERO",
      message: `${word}: division by the zero polynomial`,
      detail: { word },
    });
  }
  const rat = new Rat(env);
  const { q, r } = qDivmod(rat, env, A, B);
  return { q: nodes(env, q), r: nodes(env, r) };
}

/**
 * The monic greatest common divisor over the rationals (the zero polynomial when both are zero), by the Euclidean
 * algorithm on primitive integer remainders so the coefficients stay small. Unique, so `gcd(a*c, b*c)` equals the
 * monic form of `c*gcd(a, b)`.
 */
export function polyGcd(env: Env, a: Poly, b: Poly, name: string, word: string): SymNode[] {
  const rat = new Rat(env);
  let x = primitive(rat, toRational(env, a, name, word));
  let y = primitive(rat, toRational(env, b, name, word));
  while (y.length > 0) {
    const { r } = qDivmod(rat, env, x, y);
    x = y;
    y = primitive(rat, r);
  }
  return nodes(env, monic(rat, x));
}

/** A value of a coefficient: a number or quantity leaf is itself, anything else is an expression (the caller wraps). */
export const leafValue = (n: SymNode): Value | undefined => (n.t === "val" ? n.v : undefined);
