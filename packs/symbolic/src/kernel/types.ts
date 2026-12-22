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
 * The contract of the symbolic kernel (MATH.md sections 5.1, 6.3, 7.2 and 10; SYMBOLIC.md sections 3.2 and 3.10): the
 * payload types of the `sym` and `symlib` kinds, the limits, the charge weights and the work cap. Types and constants
 * only, no engine code. Every later work package (M4.1 to M4.8) builds on this file and changes it only to fix a
 * mistake, never to loosen a limit.
 *
 * Conventions that hold for every module of the kernel:
 *  - A payload is immutable (`readonly` all the way down). A node is never changed after it is built.
 *  - Every walker (parse, print, canonicalise, match, rewrite, evaluate, hash, size) is iterative with an explicit
 *    stack, so no recursion limit is reachable (MATH.md section 10, "Huge or deep tree").
 *  - A limit that is passed is `E_LIMIT_VALUE` with `detail { limit, value, what }`; the budget running out is
 *    `E_LIMIT_STEPS` with `detail.where = "sym"` (`WHERE`). Both are uncatchable by `try`.
 *  - The kernel never reads the clock, the set of enabled packs or any global registry of rules (MATH.md section 7.5).
 */
import { DEFAULT_LIMITS } from "@forge/lang";
import type { Limits, Value } from "@forge/lang";

// ---------------------------------------------------------------------------------------------------------------------
// The `sym` payload (MATH.md section 6.3, SYMBOLIC.md section 3.2)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The names of the nine node kinds. `val` is the leaf that holds a `Value`; the other eight are SYMBOLIC.md's `var`,
 * `const`, `add`, `mul`, `pow`, `fn`, `eq` and `lambda`. There is no node for subtraction, division or negation:
 * `a-b` is `add[a, mul[-1, b]]` and `a/b` is `mul[a, pow[b, -1]]`.
 */
export type NodeKind = "val" | "var" | "const" | "add" | "mul" | "pow" | "fn" | "eq" | "lambda";

/**
 * What every node carries: a cached structural hash and the node count of the subtree. The hash is a 32-bit FNV-1a
 * style mix over the node kind, its name or leaf text and the hashes of the children in order, so two canonical trees
 * that are equal have equal hashes and `equals` rejects most unequal ones in O(1). The count (this node included) lets
 * the node cap be checked at construction without a walk.
 */
export interface NodeBase {
  /** The structural hash of the subtree (an unsigned 32-bit integer). */
  readonly h: number;
  /** The nodes in the subtree, this one included. At least 1. */
  readonly n: number;
}

/**
 * A leaf that is a number: an `int`, a `num`, or an `ext` of kind `rat` or `qty` (MATH.md section 5.1, containment rule:
 * a `sym` leaf is of a kind below `sym`). It is stored as it is, not re-encoded. A `num` is finite. A complex number is
 * not a leaf outside a quantity: it is the tree `re + im*i`, and the evaluator builds `cplx` values from it; only the
 * value of a `qty` may be complex.
 * A leaf is not demoted by the node (`sym"2"` holds the `int` 2); the canonicaliser demotes the results it builds.
 */
export interface ValNode extends NodeBase {
  readonly t: "val";
  readonly v: Value;
}

/**
 * An unknown. `name` follows `NAME_RE` (at most `MAX_NAME` code points). A name that starts with `?` is a pattern
 * variable, a wildcard of a rule (SYMBOLIC.md section 3.10); it appears only in the sides and conditions of a rule
 * (`symlib`), never in a value a user builds with `sym:var` or `sym:parse` (those refuse a `?` name).
 */
export interface VarNode extends NodeBase {
  readonly t: "var";
  readonly name: string;
}

/** A named constant: `pi`, `e` or `i` (the imaginary unit). These three names are reserved: `var` refuses them. */
export interface ConstNode extends NodeBase {
  readonly t: "const";
  readonly name: ConstName;
}

/**
 * A sum. Canonical form (C1', MATH.md section 6.3): at least two arguments, no argument is itself an `add` (flattened),
 * at most one numeric argument (a number or a quantity: the folded coefficient, first), the rest sorted by `SORT_CLASS`
 * then by name by code point then lexicographically by arguments. Like terms are not collected (`x+x` has two
 * arguments).
 */
export interface AddNode extends NodeBase {
  readonly t: "add";
  readonly args: readonly SymNode[];
}

/** A product. As `add`, with `mul` for `add`; the coefficient (first, at most one) may be a quantity: `2[m]*x`. */
export interface MulNode extends NodeBase {
  readonly t: "mul";
  readonly args: readonly SymNode[];
}

/** A power: `base ^ exp`, exactly two arguments, in that order. An exponent above `MAX_POW_EXPONENT` is refused. */
export interface PowNode extends NodeBase {
  readonly t: "pow";
  readonly args: readonly [base: SymNode, exp: SymNode];
}

/**
 * A function application: `name(args...)`. `name` is in `BUILTIN_FNS` or `UNEVALUATED_FNS` or is a lambda or `fn`
 * definition supplied by an environment or a library. Argument order is the call order, never sorted.
 */
export interface FnNode extends NodeBase {
  readonly t: "fn";
  readonly name: string;
  readonly args: readonly SymNode[];
}

/** An equation: `lhs = rhs`, exactly two arguments, in that order, never sorted. */
export interface EqNode extends NodeBase {
  readonly t: "eq";
  readonly args: readonly [lhs: SymNode, rhs: SymNode];
}

/**
 * A function of named parameters, as a value of an environment (`sym:define`): at most `MAX_PARAMS` distinct names,
 * and a body. A `lambda` is never an argument of another node; it exists only as the root of a payload (an
 * environment entry) and cannot shadow a built-in name (MATH.md section 6.3).
 */
export interface LambdaNode extends NodeBase {
  readonly t: "lambda";
  readonly params: readonly string[];
  readonly body: SymNode;
}

/** One node of an expression tree. */
export type SymNode =
  ValNode | VarNode | ConstNode | AddNode | MulNode | PowNode | FnNode | EqNode | LambdaNode;

/** The payload of `ext{sym}` (MATH.md section 5.1): the canonical tree and what is cached about it. */
export interface SymPayload {
  /** The canonical expression tree. */
  readonly root: SymNode;
  /** The structural hash of the whole tree (`root.h`), repeated here so `equals` reads one field. */
  readonly hash: number;
  /** The node count (`root.n`); at most the node cap of the run (`nodeCap`). */
  readonly nodes: number;
  /** The depth of the tree (a leaf is 1); at most `MAX_DEPTH`. */
  readonly depth: number;
  /** The size in bytes `sizeOf` reports: `NODE_BYTES` per node plus the bytes of the names and of the leaf values. */
  readonly bytes: number;
}

/** The three reserved constant names. */
export const CONST_NAMES = Object.freeze(["pi", "e", "i"] as const);
export type ConstName = (typeof CONST_NAMES)[number];

/**
 * The built-in function names (SYMBOLIC.md section 3.2): the elementary functions, each defined by the base library
 * (`fn` section) for evaluation and by the kernel for exact folding and `>num`. The names are lower case.
 */
export const BUILTIN_FNS = Object.freeze([
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "sinh",
  "cosh",
  "tanh",
  "exp",
  "ln",
  "sqrt",
  "abs",
] as const);

/**
 * The unevaluated forms: derivative, integral and sum. The kernel stores, prints and matches them and never evaluates
 * them; the topic packs (`calculus`) rewrite them (MATH.md section 6.3, "What the kernel does not contain"). They are
 * reserved like the built-ins: an environment lambda cannot take these names.
 */
export const UNEVALUATED_FNS = Object.freeze(["d", "int", "sum"] as const);

/** The names a lambda or an `fn` entry cannot define: the built-ins, the unevaluated forms and the constants. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set<string>([
  ...BUILTIN_FNS,
  ...UNEVALUATED_FNS,
  ...CONST_NAMES,
]);

/**
 * The grammar of a variable, function or parameter name (SYMBOLIC.md section 3.2): a letter or underscore, then
 * letters, digits and underscores, Unicode letters allowed. The pattern variables of rules add a leading `?`
 * (`PATTERN_NAME_RE`). The length cap `MAX_NAME` is checked separately, in code points.
 */
export const NAME_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;
/** A pattern variable: `?` and then a name. */
export const PATTERN_NAME_RE = /^\?[\p{L}_][\p{L}\p{N}_]*$/u;

/**
 * The order of node classes in a sorted argument list (C1' rule 3, SYMBOLIC.md section 3.2): numbers first, then
 * complex numbers, constants, variables, quantities, then the compound nodes. Within a class the order is by name
 * (code points, D30), then by arguments lexicographically with this same order, then by leaf value (`compare`).
 * `int`, `num` and `rat` leaves share class 0 and order by value; a folded coefficient is always first anyway.
 */
export const SORT_CLASS = Object.freeze({
  number: 0,
  cplx: 1,
  const: 2,
  var: 3,
  qty: 4,
  pow: 5,
  fn: 6,
  mul: 7,
  add: 8,
  eq: 9,
  lambda: 10,
} as const);

// ---------------------------------------------------------------------------------------------------------------------
// The `symlib` payload (MATH.md section 7.2, SYMBOLIC.md section 3.10)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The predicates of a rule condition: a closed set, evaluated by the engine, never by FL code (MATH.md section 10,
 * "Code from data"). `num?`, `int?`, `rat?`, `const?` test the kind of a (substituted) pattern; `free(e, x)` is true
 * when `e` does not contain the variable `x`; `neq`, `lt`, `gt` compare two numeric operands exactly (`neq` is true
 * for two unequal expressions of any kind). `PRED_ARITY` is the number of arguments of each.
 */
export const PRED_ARITY = Object.freeze({
  "num?": 1,
  "int?": 1,
  "rat?": 1,
  "const?": 1,
  free: 2,
  neq: 2,
  lt: 2,
  gt: 2,
} as const);
export type PredName = keyof typeof PRED_ARITY;

/** A rule condition: a predicate on expressions, or `and`, `or`, `not` over conditions. */
export type Cond =
  | { readonly c: "pred"; readonly name: PredName; readonly args: readonly SymNode[] }
  | { readonly c: "and" | "or"; readonly args: readonly Cond[] }
  | { readonly c: "not"; readonly arg: Cond };

/**
 * A rewrite rule `lhs -> rhs` or `lhs -> rhs if cond`. Pattern variables (`?x`, `VarNode` with a leading `?`) in `lhs`
 * match any subexpression and must match the same one each time they occur in the rule; every pattern variable of
 * `rhs` and `cond` occurs in `lhs`. `text` is the canonical text of the entry (the one the hash is taken over).
 */
export interface RuleEntry {
  readonly kind: "rule";
  readonly lhs: SymNode;
  readonly rhs: SymNode;
  readonly cond: Cond | null;
  readonly text: string;
}

/**
 * A function definition `fn name(?a, ?b) = body`, used by `sym:eval` and `math:>num` (section `fn`). The parameters are
 * pattern variables and are distinct; `body` mentions no other pattern variable.
 */
export interface FnEntry {
  readonly kind: "fn";
  readonly name: string;
  readonly params: readonly string[];
  readonly body: SymNode;
  readonly text: string;
}

export type SymlibEntry = RuleEntry | FnEntry;

/** A named section: an ordered list of entries. Only `fn` entries stand in the section `fn`, only rules elsewhere. */
export interface SymlibSection {
  readonly name: string;
  readonly entries: readonly SymlibEntry[];
}

/** The sections the kernel reads. Any other name is the topic packs' (`d`, `int`, `solve`, ...). */
export const KERNEL_SECTIONS = Object.freeze(["fn", "simplify", "expand"] as const);

/**
 * The payload of `ext{symlib}` (MATH.md section 7.2): sections sorted by name (code points), each an ordered list of
 * entries; the canonical text (sections sorted by name, entries in order, one per line) and its SHA-256 as lowercase
 * hex, which `symlib:hash` returns; the number of entries; the byte size `sizeOf` reports.
 */
export interface SymlibPayload {
  readonly sections: readonly SymlibSection[];
  readonly text: string;
  readonly hash: string;
  readonly entries: number;
  readonly bytes: number;
}

// ---------------------------------------------------------------------------------------------------------------------
// Limits (MATH.md section 10). A caller can only tighten them. Each is tested at its edge by the work package that
// enforces it.
// ---------------------------------------------------------------------------------------------------------------------

/** The most code units in the text of an expression or a library: a `fromText`, a literal body, a parameter. */
export const MAX_TEXT = 65_536;
/** The most nodes in one expression in a trusted run. */
export const MAX_NODES = 20_000;
/** The most nodes in one expression in an untrusted run. */
export const MAX_NODES_UNTRUSTED = 10_000;
/** The deepest nesting of an expression tree, a leaf being depth 1 (MATH.md section 12, M4.1). */
export const MAX_DEPTH = 500;
/** The most code points in a name (variable, function, parameter, section). */
export const MAX_NAME = 64;
/** The most parameters of a lambda or an `fn` entry. */
export const MAX_PARAMS = 16;
/** The most bindings in an environment record (`sym:eval`, `sym:where`) or after `|` in a text. */
export const MAX_BINDINGS = 256;
/** The largest exponent of a symbolic `pow`; a larger one is refused when the node is built. */
export const MAX_POW_EXPONENT = 1_000;
/** The most terms `expand` may produce; it predicts the count in bigint first and refuses above this. */
export const MAX_EXPAND_TERMS = 5_000;
/** The most passes of `rewrite` and `simplify` before `E_LIMIT_STEPS`; a cycle is reported earlier. */
export const MAX_REWRITE_PASSES = 1_000;
/** How many recent canonical forms (by hash and structure) `rewrite` keeps to detect a cycle: `E_RANGE` `detail.cycle`. */
export const CYCLE_WINDOW = 64;
/** The most bindings `sym:match` returns; more are cut off and the result says so (a list of the first ones). */
export const MAX_MATCHES = 256;
/** The most pattern variables in one rule. */
export const MAX_PATTERN_VARS = 32;
/** The deepest chain of `fn` and lambda expansion in `sym:eval` (MATH.md section 10, "Recursive user functions"). */
export const MAX_EXPAND_DEPTH = 100;
/** The highest degree of a polynomial the polynomial words accept (`coeffs`, `poly-divmod`, `poly-gcd`). */
export const MAX_POLY_DEGREE = 256;
/** The widest and narrowest `width` of `sym:layout`, in columns. */
export const MAX_LAYOUT_WIDTH = 512;
export const MIN_LAYOUT_WIDTH = 8;
/** The most sections of a library, the most entries over all sections, and the most code units in one entry line. */
export const MAX_SECTIONS = 64;
export const MAX_ENTRIES = 4_096;
export const MAX_LINE = 1_024;

/**
 * The node cap of a run. The language has no flag for an untrusted run: the baker gives such a run a smaller
 * `maxValueBytes`, so a run whose value limit is below the default is held to `MAX_NODES_UNTRUSTED` (the heuristic
 * `math` uses for matrices, accepted by the owner on 2026-12-21). A literal or a `fromText` cannot see the limits of
 * the run, so an expression of up to `MAX_NODES` can be made by parsing; every method and word refuses an operand over
 * the cap of its run with `E_LIMIT_VALUE` before doing any work.
 */
export function nodeCap(limits: Pick<Limits, "maxValueBytes">): number {
  return limits.maxValueBytes < DEFAULT_LIMITS.maxValueBytes ? MAX_NODES_UNTRUSTED : MAX_NODES;
}

// ---------------------------------------------------------------------------------------------------------------------
// The budget (MATH.md sections 4.3 and 6.3). Every kernel entry point charges its work with `ctx.charge`, in the units
// below, so `maxSteps`, the deadline and abort apply (the charge depends only on the input and the algorithm, so Node
// and a Worker stop at the same place).
// ---------------------------------------------------------------------------------------------------------------------

/** The default work cap of one call, in charged units (SYMBOLIC.md S8's number). */
export const WORK_CAP = 2_000_000;

/**
 * The work cap of a call: `min(WORK_CAP, ctx.limits.maxSteps)`. A kernel that tracks its own work counts down from
 * this and raises `E_LIMIT_STEPS` (`detail.where = "sym"`) when it is spent, so a call never charges more than the
 * run has left to give.
 */
export function workCap(limits: Pick<Limits, "maxSteps">): number {
  return Math.min(WORK_CAP, limits.maxSteps);
}

/** The `detail.where` of an `E_LIMIT_STEPS` raised by the kernel. */
export const WHERE = "sym";

/**
 * The charge weights. All are in the one unit of `ctx.charge`. Charge in batches where a loop is tight (one call per
 * node is fine, one per character is not needed: the parser charges per token).
 */
export const CHARGE = Object.freeze({
  /** One node visited by a walker (print, hash, canonicalise, evaluate, free-of, substitute, size). */
  nodeVisit: 1,
  /** One node allocated by the canonicaliser or a constructor. */
  nodeBuild: 1,
  /** One token read by the parser. */
  token: 1,
  /** One comparison made while sorting the arguments of a node. */
  compare: 1,
  /** One rule tried against one node (a failed attempt included): SYMBOLIC.md section 6, "every match attempt". */
  ruleTry: 1,
  /** One step of the matcher: one candidate sub-multiset or one backtrack (matching modulo C1' is exponential). */
  matchStep: 1,
  /** One rule applied (a rewrite made). */
  ruleApply: 1,
  /** One term produced by `expand`, `collect` or a polynomial operation. */
  term: 1,
  /** One call of `ctx.generic` or `ctx.verb`: the VM already charges 1; this is the kernel's own bookkeeping. */
  generic: 1,
  /** One `fn` or lambda expansion in `sym:eval`. */
  expansion: 1,
  /** One line of the output of `sym:layout`, and one entry parsed, merged or read in a library. */
  entry: 1,
} as const);

/** The bits one unit of a big-integer operation covers: `1 + ceil(bits / 64)` (MATH.md section 4.3). */
export const BIGINT_UNIT_BITS = 64;

/** The charge of one operation on integers of `bits` bits: `1 + ceil(bits / 64)`. */
export function bigOpCost(bits: number): number {
  return 1 + Math.ceil(bits / BIGINT_UNIT_BITS);
}

/** The bytes `sizeOf` counts for one node, before its name or leaf value. */
export const NODE_BYTES = 48;
