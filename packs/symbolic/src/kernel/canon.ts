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
 * The node constructors and the canonical form C1' of the symbolic kernel (MATH.md section 6.3, SYMBOLIC.md section 3.2).
 * This file, `parse.ts` and `print.ts` form one dependency-free directory (PACKS.md section 4.5): they import the types
 * of the language and `types.ts`, nothing from another pack or from the rest of this one. Everything that touches a
 * number leaf (adding, multiplying, powers, ordering, text) is behind `NumOps`, which the kind supplies from the math
 * and qty kinds, so a page helper could use this directory without them.
 *
 * C1' as built (every constructor applies it, bottom-up):
 *  1. Flatten: an `add` in an `add`, a `mul` in a `mul`.
 *  2. Fold every number and quantity argument into one coefficient, placed first (the coefficient may be a quantity).
 *     Only an exact int 0 is dropped from an `add` and an exact int 1 from a `mul`; a `mul` with an exact int 0
 *     coefficient is 0. `0.0` and `1.0` are not identities (a float keeps its marker).
 *  3. Sort the other arguments by `compareNodes`: the class (`SORT_CLASS`), then the name by code point, then the argument
 *     count, then the arguments left to right by the same order, then the leaf value. `pow`, `fn` and `eq` keep the order
 *     of their arguments; only `add` and `mul` sort.
 *  4. A one-argument `add` or `mul` is its argument, an empty one its identity.
 *  5. `pow(a, 1)` is `a`, `pow(a, 0)` is 1 (`0^0` too, as core `pow` and the math kinds give it), and a `pow` of an exact number or a quantity to an
 *     integer power folds when the result is within the size limits; otherwise it stays a node. `0^-n` is `E_DIV_ZERO`.
 *     An integer exponent above `MAX_POW_EXPONENT` in absolute value is `E_LIMIT_VALUE`.
 * Like terms are not collected and no identity is applied (`x+x` has two arguments).
 *
 * Every walker here is iterative with an explicit stack (types.ts). The depth cap and the node cap are checked when a
 * node is built, before it is allocated.
 */
import { ForgeError } from "@forge/lang";
import type { Value } from "@forge/lang";
import {
  BUILTIN_FNS,
  CONST_NAMES,
  MAX_DEPTH,
  MAX_NAME,
  MAX_PARAMS,
  MAX_POW_EXPONENT,
  NAME_RE,
  NODE_BYTES,
  PATTERN_NAME_RE,
  SORT_CLASS,
  UNEVALUATED_FNS,
  WHERE,
  WORK_CAP,
} from "./types.js";
import type {
  AddNode,
  ConstName,
  EqNode,
  FnNode,
  LambdaNode,
  MulNode,
  PowNode,
  RuleEntry,
  SymNode,
  ValNode,
  VarNode,
} from "./types.js";

// ---------------------------------------------------------------------------------------------------------------------
// Services the kernel needs from the kinds below `sym`
// ---------------------------------------------------------------------------------------------------------------------

/**
 * What the canonicaliser needs to know about number leaves (an `int`, `num`, `rat` or `qty` Value). The kind implements
 * it over `ctx.generic` and the registry; the kernel never looks inside a Value.
 */
export interface NumOps {
  /** True for the values a leaf may hold: `int`, `num`, `rat`, `qty`. */
  isLeaf(v: Value): boolean;
  /** True for `int`, `num` and `rat` (the sort class `number`); false for a `qty`. */
  isNumber(v: Value): boolean;
  intOf(n: bigint): Value;
  numOf(x: number): Value;
  /** The exact value of an `int`, else `undefined`. */
  intValue(v: Value): bigint | undefined;
  /** A quantity from its text (`2[m]`, `(3+4i)[ohm]`); `E_COERCE` offsets are relative to `text`. */
  readQty(text: string): Value;
  /** The sum, a demoted result; `E_UNITS` for a dimension mismatch. */
  add(a: Value, b: Value): Value;
  mul(a: Value, b: Value): Value;
  /** `base ^ k` folded, or `undefined` when it does not fold (a float base, a result over the size limit). */
  pow(base: Value, k: bigint): Value | undefined;
  /** A total order on leaves: by value, then by kind, then by text. */
  compare(a: Value, b: Value): number;
  /** Structural equality of two leaves (the same kind, the same value, `-0.0` different from `0.0`). */
  equals(a: Value, b: Value): boolean;
  /** The text of a leaf as the printer writes it (a `num` with the language's float rule). */
  text(v: Value): string;
  /** An upper bound of the bytes the leaf holds (for `sizeOf`). */
  bytes(v: Value): number;
  /**
   * The real and imaginary parts (each an `int`, `num` or `rat`) of a complex number that a fold produced, or
   * `undefined` for any other value. A complex number is not a leaf: the kernel writes it `re + im*i`.
   */
  parts(v: Value): readonly [re: Value, im: Value] | undefined;
  /** `-v` (the product with the int -1), for a number. */
  negate(v: Value): Value;
  /** True for a number that is strictly below zero (`-0.0` is not). Never true for a quantity. */
  isNegative(v: Value): boolean;
}

/**
 * Collects the work of a call and hands it to the host in batches (so `ctx.charge` is not called per node). It also counts
 * down the work cap of the call: `E_LIMIT_STEPS` with `detail.where = "sym"` once the total passes `cap`, whatever the host
 * allows (types.ts, `workCap`). The total depends only on the input and the algorithm.
 */
export class Meter {
  private pending = 0;
  private total = 0;
  constructor(
    private readonly sink: ((n: number) => void) | undefined,
    private readonly cap: number = WORK_CAP,
  ) {}
  add(n: number): void {
    this.pending += n;
    this.total += n;
    if (this.total > this.cap) {
      this.flush();
      throw new ForgeError({
        code: "E_LIMIT_STEPS",
        message: `the symbolic work of this call passed its cap of ${this.cap} steps`,
        detail: { where: WHERE, limit: this.cap },
      });
    }
    if (this.pending >= 512) this.flush();
  }
  flush(): void {
    const n = this.pending;
    this.pending = 0;
    if (n > 0 && this.sink !== undefined) this.sink(n);
  }
}

/** What every constructor needs. */
export interface Env {
  readonly ops: NumOps;
  /** The most nodes in one tree (`MAX_NODES`, or `MAX_NODES_UNTRUSTED`). */
  readonly nodeCap: number;
  /** True only while a symlib rule is read: a name that starts with `?` is then a pattern variable. */
  readonly allowPattern: boolean;
  readonly meter: Meter;
  /**
   * Set when `math.angle` is `deg`, holding the base library's rules (the objects, so a user's rule of the same text is
   * not one of them): those rules, `collect` and `expand` must then leave what a trigonometric argument means as it was
   * (`namesPi`). A user's own rules are not checked.
   */
  readonly degrees?: ReadonlySet<RuleEntry>;
}

export function makeEnv(
  ops: NumOps,
  o: { nodeCap: number; allowPattern?: boolean; charge?: (n: number) => void; workCap?: number },
): Env {
  return {
    ops,
    nodeCap: o.nodeCap,
    allowPattern: o.allowPattern ?? false,
    meter: new Meter(o.charge, o.workCap),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------------------------------

/** `E_COERCE` with the UTF-16 offset of the first bad character. */
export function coerceError(
  message: string,
  offset: number,
  extra?: Record<string, unknown>,
): ForgeError {
  return new ForgeError({ code: "E_COERCE", message, detail: { offset, kind: "sym", ...extra } });
}

/** The message of each `what` that is passed to `limitError`. */
const LIMIT_MESSAGES: Readonly<Record<string, (value: number, limit: number) => string>> = {
  nodes: (v, l) => `an expression of ${v} nodes is over the limit of ${l}`,
  "levels of nesting": (v, l) => `an expression nested ${v} levels deep is over the limit of ${l}`,
  "code units of text": (v, l) => `a text of ${v} code units is over the limit of ${l}`,
  "code points in a name": (v, l) => `a name of ${v} code points is over the limit of ${l}`,
  "digits in a number": (v, l) => `a number of ${v} digits is over the limit of ${l}`,
  bindings: (v, l) => `an environment of ${v} bindings is over the limit of ${l}`,
  parameters: (v, l) => `a function of ${v} parameters is over the limit of ${l}`,
  exponent: (v, l) => `an exponent of ${v} is over the limit of ${l}`,
  "exponent of a sum to expand": (v, l) =>
    `cannot expand a sum to the power ${v}: the limit is ${l}`,
  "terms to expand": (v, l) => `cannot expand to ${v} terms: the limit is ${l}`,
  degree: (v, l) => `a polynomial of degree ${v} is over the limit of ${l}`,
  terms: (v, l) => `a product of ${v} terms is over the limit of ${l}`,
};

/** `E_LIMIT_VALUE` with `detail { limit, value, what }`. */
export function limitError(
  what: string,
  limit: number,
  value: number,
  extra?: Record<string, unknown>,
): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message:
      LIMIT_MESSAGES[what]?.(value, limit) ?? `${what}: ${value} is over the limit of ${limit}`,
    detail: { limit, value, what, ...extra },
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Hash, depth and byte size, cached per node
// ---------------------------------------------------------------------------------------------------------------------

interface Metrics {
  readonly d: number;
  readonly b: number;
}
const metrics = new WeakMap<SymNode, Metrics>();

const FNV_SEED = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const mixStr = (h: number, s: string): number => {
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), FNV_PRIME);
  return h;
};
const mixInt = (h: number, x: number): number => {
  h = Math.imul(h ^ (x & 0xff), FNV_PRIME);
  h = Math.imul(h ^ ((x >>> 8) & 0xff), FNV_PRIME);
  h = Math.imul(h ^ ((x >>> 16) & 0xff), FNV_PRIME);
  return Math.imul(h ^ ((x >>> 24) & 0xff), FNV_PRIME);
};
const KIND_CODE: Record<SymNode["t"], number> = {
  val: 1,
  var: 2,
  const: 3,
  add: 4,
  mul: 5,
  pow: 6,
  fn: 7,
  eq: 8,
  lambda: 9,
};

/** The depth of a node (a leaf is 1). Nodes built here are cached; a foreign node is measured by an iterative walk. */
export function depthOf(n: SymNode): number {
  return metricsOf(n).d;
}

/** The bytes `sizeOf` counts for the subtree: `NODE_BYTES` per node plus the names and the leaf values. */
export function bytesOf(n: SymNode): number {
  return metricsOf(n).b;
}

function childrenOf(n: SymNode): readonly SymNode[] {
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

function metricsOf(root: SymNode): Metrics {
  const hit = metrics.get(root);
  if (hit !== undefined) return hit;
  // A node that was not built here (a test fixture, a payload from elsewhere): measure it, children first.
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack[stack.length - 1] as SymNode;
    if (metrics.has(n)) {
      stack.pop();
      continue;
    }
    const kids = childrenOf(n);
    const missing = kids.filter((k) => !metrics.has(k));
    if (missing.length > 0) {
      for (const k of missing) stack.push(k);
      continue;
    }
    let d = 0;
    let b = NODE_BYTES + ownBytes(n);
    for (const k of kids) {
      const m = metrics.get(k) as Metrics;
      d = Math.max(d, m.d);
      b += m.b;
    }
    metrics.set(n, { d: d + 1, b });
    stack.pop();
  }
  return metrics.get(root) as Metrics;
}

function ownBytes(n: SymNode): number {
  switch (n.t) {
    case "var":
    case "const":
      return 2 * n.name.length;
    case "fn":
      return 2 * n.name.length;
    case "lambda":
      return n.params.reduce((s, p) => s + 2 * p.length, 0);
    case "val":
      return 16; // a leaf Value's own cost is added by the constructor (`ops.bytes`); a foreign leaf gets the floor
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------------------------------------------------

/** The number of code points of a name that is at most `2 * MAX_NAME` code units long, else a value above `MAX_NAME`. */
export function nameLength(s: string): number {
  if (s.length > 2 * MAX_NAME) return s.length;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) i++;
    n++;
  }
  return n;
}

/**
 * Validates the text of a variable name: the grammar, the length, and that it is not one of the three reserved constant
 * names. `allowPattern` admits the `?x` form. Throws `E_COERCE` (`detail.reason`) or `E_LIMIT_VALUE`.
 */
export function checkVarName(name: string, allowPattern: boolean, offset = 0): void {
  const len = nameLength(name);
  if (len > MAX_NAME) throw limitError("code points in a name", MAX_NAME, len, { offset });
  if (name.startsWith("?")) {
    if (!allowPattern) {
      throw coerceError("a pattern variable (?x) is allowed only in a rule", offset, {
        reason: "pattern",
      });
    }
    if (!PATTERN_NAME_RE.test(name))
      throw coerceError(`'${name}' is not a pattern variable name`, offset, { reason: "name" });
    return;
  }
  if (!NAME_RE.test(name))
    throw coerceError(`'${name}' is not a valid name`, offset, { reason: "name" });
  if ((CONST_NAMES as readonly string[]).includes(name)) {
    throw coerceError(`'${name}' is a reserved constant, not a variable`, offset, {
      reason: "reserved",
      name,
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Raw node builders (the arguments are already canonical; these only check the limits and cache hash and size)
// ---------------------------------------------------------------------------------------------------------------------

function checkSize(env: Env, n: number, d: number): void {
  if (n > env.nodeCap) throw limitError("nodes", env.nodeCap, n);
  if (d > MAX_DEPTH) throw limitError("levels of nesting", MAX_DEPTH, d);
}

/** A leaf holding a number or a quantity. */
export function mkVal(env: Env, v: Value): ValNode {
  if (!env.ops.isLeaf(v)) {
    throw new ForgeError({
      code: "E_TYPE",
      message: "a leaf of an expression is an int, a num, a fraction or a quantity",
      detail: { expected: "number", actual: v.tag === "ext" ? `ext{${v.kind}}` : v.tag },
    });
  }
  checkSize(env, 1, 1);
  const h = mixStr(mixInt(FNV_SEED, KIND_CODE.val), env.ops.text(v));
  const node: ValNode = { t: "val", v, h: h >>> 0, n: 1 };
  metrics.set(node, { d: 1, b: NODE_BYTES + env.ops.bytes(v) });
  env.meter.add(1);
  return node;
}

export function mkVar(env: Env, name: string): VarNode {
  checkVarName(name, env.allowPattern);
  const h = mixStr(mixInt(FNV_SEED, KIND_CODE.var), name);
  const node: VarNode = { t: "var", name, h: h >>> 0, n: 1 };
  metrics.set(node, { d: 1, b: NODE_BYTES + 2 * name.length });
  env.meter.add(1);
  return node;
}

export function mkConst(env: Env, name: ConstName): SymNode {
  const h = mixStr(mixInt(FNV_SEED, KIND_CODE.const), name);
  const node: SymNode = { t: "const", name, h: h >>> 0, n: 1 };
  metrics.set(node, { d: 1, b: NODE_BYTES + 2 * name.length });
  env.meter.add(1);
  return node;
}

function assertArg(a: SymNode): void {
  if (a.t === "eq" || a.t === "lambda") {
    throw coerceError(
      a.t === "eq"
        ? "an equation cannot be an argument of another expression"
        : "a lambda is only the root of an entry",
      0,
      { reason: a.t },
    );
  }
}

type Compound = AddNode | MulNode | PowNode | FnNode | EqNode;

/** Builds a compound node over canonical arguments, with no canonicalisation. */
function raw(env: Env, t: Compound["t"], args: readonly SymNode[], name?: string): Compound {
  let n = 1;
  let d = 0;
  let b = NODE_BYTES + (name === undefined ? 0 : 2 * name.length);
  let h = mixInt(FNV_SEED, KIND_CODE[t]);
  if (name !== undefined) h = mixStr(h, name);
  h = mixInt(h, args.length);
  for (const a of args) {
    const m = metricsOf(a);
    n += a.n;
    if (m.d > d) d = m.d;
    b += m.b;
    h = mixInt(h, a.h);
  }
  checkSize(env, n, d + 1);
  const node = { t, args, h: h >>> 0, n, ...(name === undefined ? {} : { name }) } as Compound;
  metrics.set(node, { d: d + 1, b });
  env.meter.add(1);
  return node;
}

// ---------------------------------------------------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------------------------------------------------

/** Compares two strings by code point (D30), not by UTF-16 unit. */
export function cpCompare(a: string, b: string): number {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  if (i === n) return a.length < b.length ? -1 : 1;
  const fix = (u: number): number =>
    u >= 0xd800 && u <= 0xdfff ? u + 0x2000 : u >= 0xe000 ? u - 0x800 : u;
  const x = fix(a.charCodeAt(i));
  const y = fix(b.charCodeAt(i));
  return x < y ? -1 : 1;
}

function classOf(env: Env, n: SymNode): number {
  switch (n.t) {
    case "val":
      return env.ops.isNumber(n.v) ? SORT_CLASS.number : SORT_CLASS.qty;
    default:
      return SORT_CLASS[n.t];
  }
}

/**
 * The total order of C1' rule 3: class, then name (a `var`, `const` or `fn`), then argument count, then the arguments
 * left to right, then the leaf value. Iterative. Returns -1, 0 or 1; 0 only for structurally equal trees.
 */
export function compareNodes(env: Env, a: SymNode, b: SymNode): number {
  if (a === b) return 0;
  const stack: SymNode[] = [a, b];
  let steps = 1;
  try {
    while (stack.length > 0) {
      const y = stack.pop() as SymNode;
      const x = stack.pop() as SymNode;
      steps++;
      if (x === y) continue;
      const cx = classOf(env, x);
      const cy = classOf(env, y);
      if (cx !== cy) return cx < cy ? -1 : 1;
      let c = 0;
      switch (x.t) {
        case "val":
          c = env.ops.compare(x.v, (y as ValNode).v);
          break;
        case "var":
        case "const":
          c = cpCompare(x.name, (y as VarNode).name);
          break;
        case "fn":
          c = cpCompare(x.name, (y as FnNode).name);
          break;
        case "lambda": {
          const ly = y as LambdaNode;
          c = cpCompare(x.params.join(","), ly.params.join(","));
          break;
        }
        default:
          break;
      }
      if (c !== 0) return c < 0 ? -1 : 1;
      const kx = childrenOf(x);
      const ky = childrenOf(y);
      if (kx.length !== ky.length) return kx.length < ky.length ? -1 : 1;
      for (let i = kx.length - 1; i >= 0; i--) stack.push(kx[i] as SymNode, ky[i] as SymNode);
    }
    return 0;
  } finally {
    env.meter.add(steps);
  }
}

/** Structural equality of two trees (iterative; the hash and the count reject most unequal trees at once). */
export function equalNodes(ops: NumOps, a: SymNode, b: SymNode): boolean {
  if (a === b) return true;
  const stack: SymNode[] = [a, b];
  while (stack.length > 0) {
    const y = stack.pop() as SymNode;
    const x = stack.pop() as SymNode;
    if (x === y) continue;
    if (x.h !== y.h || x.n !== y.n || x.t !== y.t) return false;
    switch (x.t) {
      case "val":
        if (!ops.equals(x.v, (y as ValNode).v)) return false;
        break;
      case "var":
      case "const":
      case "fn":
        if (x.name !== (y as VarNode).name) return false;
        break;
      case "lambda": {
        const ly = y as LambdaNode;
        if (x.params.length !== ly.params.length || x.params.some((p, i) => p !== ly.params[i]))
          return false;
        break;
      }
      default:
        break;
    }
    const kx = childrenOf(x);
    const ky = childrenOf(y);
    if (kx.length !== ky.length) return false;
    for (let i = 0; i < kx.length; i++) stack.push(kx[i] as SymNode, ky[i] as SymNode);
  }
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------
// The canonical constructors
// ---------------------------------------------------------------------------------------------------------------------

/** The tree of a complex value: `re + im*i`, with the identities of C1' applied (`3+i`, `2*i`, `-i`). */
export function expandParts(env: Env, v: Value): SymNode {
  const p = env.ops.parts(v);
  if (p === undefined) return mkVal(env, v);
  const i = mkConst(env, "i");
  return mkAdd(env, [mkVal(env, p[0]), mkMul(env, [mkVal(env, p[1]), i])]);
}

/** A sum of the given terms, in canonical form (rules 1 to 4 for an `add`). */
export function mkAdd(env: Env, items: readonly SymNode[]): SymNode {
  return nary(env, "add", items);
}

/** A product of the given factors, in canonical form. */
export function mkMul(env: Env, items: readonly SymNode[]): SymNode {
  return nary(env, "mul", items);
}

function nary(env: Env, t: "add" | "mul", items: readonly SymNode[]): SymNode {
  const ops = env.ops;
  const isAdd = t === "add";
  let coef: Value | undefined;
  const rest: SymNode[] = [];
  for (const item of items) {
    const parts = item.t === t ? (item as AddNode | MulNode).args : [item];
    for (const p of parts) {
      assertArg(p);
      if (p.t === "val") {
        coef = coef === undefined ? p.v : isAdd ? ops.add(coef, p.v) : ops.mul(coef, p.v);
        env.meter.add(1);
      } else rest.push(p);
    }
  }
  if (coef !== undefined && !ops.isLeaf(coef)) {
    // a fold made a complex number (the quotient of two complex quantities): it is `re + im*i`, not a leaf
    return nary(env, t, [...rest, expandParts(env, coef)]);
  }
  const out: SymNode[] = [];
  if (coef !== undefined) {
    const iv = ops.intValue(coef);
    if (!isAdd && iv === 0n) return mkVal(env, coef);
    if (iv !== (isAdd ? 0n : 1n)) out.push(mkVal(env, coef));
  }
  if (rest.length > 1) rest.sort((a, b) => compareNodes(env, a, b));
  for (const r of rest) out.push(r);
  if (out.length === 0) return mkVal(env, ops.intOf(isAdd ? 0n : 1n));
  if (out.length === 1) return out[0] as SymNode;
  return raw(env, t, out);
}

/** `base ^ exp` in canonical form (rule 5). */
export function mkPow(env: Env, base: SymNode, exp: SymNode): SymNode {
  assertArg(base);
  assertArg(exp);
  if (exp.t === "val") {
    const k = env.ops.intValue(exp.v);
    if (k !== undefined) {
      const abs = k < 0n ? -k : k;
      if (abs > BigInt(MAX_POW_EXPONENT))
        throw limitError("exponent", MAX_POW_EXPONENT, Number(abs > 1n << 52n ? 1n << 52n : abs));
      if (k === 1n) return base;
      // 0^0 is 1, as core `pow` and the math kinds give it
      if (k === 0n) return mkVal(env, env.ops.intOf(1n));
      if (base.t === "val") {
        const r = env.ops.pow(base.v, k);
        if (r !== undefined) return env.ops.isLeaf(r) ? mkVal(env, r) : expandParts(env, r);
      }
    }
  }
  return raw(env, "pow", [base, exp]);
}

/** A function application. The name is checked; the arguments keep their order. */
export function mkFn(env: Env, name: string, args: readonly SymNode[]): SymNode {
  const len = nameLength(name);
  if (len > MAX_NAME) throw limitError("code points in a name", MAX_NAME, len);
  if (!NAME_RE.test(name) || (CONST_NAMES as readonly string[]).includes(name)) {
    throw coerceError(`'${name}' is not a valid function name`, 0, { reason: "name" });
  }
  if ((BUILTIN_FNS as readonly string[]).includes(name) && args.length !== 1) {
    throw coerceError(`${name} takes exactly one argument, got ${args.length}`, 0, {
      reason: "arity",
      name,
    });
  }
  if ((UNEVALUATED_FNS as readonly string[]).includes(name) && args.length < 1) {
    throw coerceError(`${name} needs at least one argument`, 0, { reason: "arity", name });
  }
  for (const a of args) assertArg(a);
  return raw(env, "fn", args, name);
}

/** An equation `lhs = rhs`. Neither side is an equation or a lambda. */
export function mkEq(env: Env, lhs: SymNode, rhs: SymNode): SymNode {
  assertArg(lhs);
  assertArg(rhs);
  return raw(env, "eq", [lhs, rhs]);
}

/** `-x`: `mul[-1, x]`, so a number negates and a product keeps one coefficient. */
export function mkNeg(env: Env, x: SymNode): SymNode {
  return mkMul(env, [mkVal(env, env.ops.intOf(-1n)), x]);
}

/** `a / b`: `mul[a, pow[b, -1]]`. `E_DIV_ZERO` when `b` is the exact number 0. */
export function mkDiv(env: Env, a: SymNode, b: SymNode): SymNode {
  return mkMul(env, [a, mkPow(env, b, mkVal(env, env.ops.intOf(-1n)))]);
}

/** A function of named parameters, the root of an environment entry. Not an argument of anything. */
export function mkLambda(env: Env, params: readonly string[], body: SymNode): LambdaNode {
  if (params.length > MAX_PARAMS) throw limitError("parameters", MAX_PARAMS, params.length);
  const seen = new Set<string>();
  for (const p of params) {
    checkVarName(p, false);
    if (seen.has(p))
      throw coerceError(`the parameter '${p}' is repeated`, 0, { reason: "duplicate", name: p });
    seen.add(p);
  }
  assertArg(body);
  const m = metricsOf(body);
  checkSize(env, body.n + 1, m.d + 1);
  let h = mixInt(FNV_SEED, KIND_CODE.lambda);
  let b = NODE_BYTES + m.b;
  for (const p of params) {
    h = mixStr(mixInt(h, p.length), p);
    b += 2 * p.length;
  }
  h = mixInt(h, body.h);
  const node: LambdaNode = {
    t: "lambda",
    params: Object.freeze([...params]),
    body,
    h: h >>> 0,
    n: body.n + 1,
  };
  metrics.set(node, { d: m.d + 1, b });
  env.meter.add(1);
  return node;
}

/**
 * Rebuilds a tree through the constructors, bottom-up: the canonical form of any well-shaped tree, and the identity on
 * one that is canonical already (the property the tests check). Iterative.
 */
export function canonicalise(env: Env, root: SymNode): SymNode {
  interface Frame {
    readonly node: SymNode;
    i: number;
    readonly out: SymNode[];
  }
  const stack: Frame[] = [{ node: root, i: 0, out: [] }];
  let result: SymNode | undefined;
  while (stack.length > 0) {
    const f = stack[stack.length - 1] as Frame;
    const kids = childrenOf(f.node);
    if (f.i < kids.length) {
      stack.push({ node: kids[f.i++] as SymNode, i: 0, out: [] });
      continue;
    }
    stack.pop();
    const n = f.node;
    let built: SymNode;
    switch (n.t) {
      case "val":
      case "var":
      case "const":
        built = n;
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
      case "fn":
        built = mkFn(env, n.name, f.out);
        break;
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
  env.meter.flush();
  return result as SymNode;
}

// ---------------------------------------------------------------------------------------------------------------------
// Angles written with pi (math.angle deg)
// ---------------------------------------------------------------------------------------------------------------------

export const TRIG_FNS: ReadonlySet<string> = new Set(["sin", "cos", "tan"]);

/**
 * The operands through which `pi` still names the angle: all of a sum or a product, the base of a power, the argument of
 * `abs` or `sqrt`. The result of any other function is a plain number (or an angle in the unit of `math.angle`).
 */
export function angleKids(n: SymNode): readonly SymNode[] {
  switch (n.t) {
    case "add":
    case "mul":
      return n.args;
    case "pow":
      return n.args.slice(0, 1);
    case "fn":
      return n.name === "abs" || n.name === "sqrt" ? n.args : [];
    default:
      return [];
  }
}

/** True when the argument of a trigonometric function is written with `pi`, and so is in radians. Iterative. */
export function namesPi(root: SymNode): boolean {
  const stack: SymNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as SymNode;
    if (n.t === "const" && n.name === "pi") return true;
    for (const a of angleKids(n)) stack.push(a);
  }
  return false;
}

/**
 * True when two trees have the same variables in the positions where `pi` names an angle. A variable can be bound to an
 * expression with `pi`, so inside a trigonometric argument a rewrite must not add or remove one. Iterative.
 */
export function sameAngleVars(a: SymNode, b: SymNode): boolean {
  const names = (root: SymNode): Set<string> => {
    const out = new Set<string>();
    const stack: SymNode[] = [root];
    while (stack.length > 0) {
      const n = stack.pop() as SymNode;
      if (n.t === "var") out.add(n.name);
      for (const k of angleKids(n)) stack.push(k);
    }
    return out;
  };
  const x = names(a);
  const y = names(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
}
