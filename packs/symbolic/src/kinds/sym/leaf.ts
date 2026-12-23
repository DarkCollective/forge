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
 * The number services of the symbolic kernel (`NumOps`, kernel/canon.ts) over the real math and qty kinds. Plain `int`
 * and `num` arithmetic is done here, as core does it (an `int` operation is exact up to `maxIntBits`, one with a `num`
 * is a float operation); anything with a `rat` or a `qty` goes through `ctx.generic`, so the methods of those kinds
 * decide, demote and raise `E_UNITS` as they do for the user.
 *
 * `fromText` and the literal tag run outside a program, with no `PrimitiveContext`; `miniContext` is a stand-in with the
 * default limits that dispatches to the kinds' methods exactly as the VM does (the first `ext` operand's kind, then the
 * other's) and implements the few core words those methods use on plain numbers. A run that has a context uses it, so the
 * result of a parse is the same in both places.
 */
import { DEFAULT_LIMITS, ForgeError, ext, getExtKind, int, num, sizeOf } from "@forge/lang";
import type { GenericWord, Limits, PrimitiveContext, Value } from "@forge/lang";
import type { NumOps } from "../../kernel/canon.js";
import { MAX_POW_EXPONENT } from "../../kernel/types.js";

interface RatPayload {
  readonly n: bigint;
  readonly d: bigint;
}

const isRat = (v: Value): boolean => v.tag === "ext" && v.kind === "rat";
const isQty = (v: Value): boolean => v.tag === "ext" && v.kind === "qty";
/** True for a quantity whose value is a float. */
export const isFloatQty = (v: Value): boolean =>
  isQty(v) && (v as unknown as { v: { value: Value } }).v.value.tag === "num";
const big = (v: Value): bigint => BigInt(v.v as number | bigint);
const ratOf = (v: Value): RatPayload => (v as { v: RatPayload }).v;
const abs = (x: bigint): bigint => (x < 0n ? -x : x);
const bits = (x: bigint): number => (x === 0n ? 0 : abs(x).toString(2).length);

function missingKind(kind: string): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message: `the ${kind} kind is not loaded: enable the ${kind === "qty" ? "qty" : "math"} pack`,
    detail: { kind },
  });
}

/** A fraction `n/d` in lowest terms as a value: an `int` when `d` is 1. */
function fraction(n: bigint, d: bigint, maxIntBits: number): Value {
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (d === 1n) return int(n, maxIntBits);
  const k = getExtKind("rat");
  if (k?.fromText === undefined) throw missingKind("rat");
  return ext("rat", k.fromText(`${n}/${d}`));
}

/** The exact value of a double as a fraction (numerator, positive denominator), for ordering. */
function exactOf(v: Value): { n: bigint; d: bigint } {
  if (v.tag === "int") return { n: big(v), d: 1n };
  if (v.tag === "num") {
    const x = v.v;
    if (x === 0) return { n: 0n, d: 1n };
    const dv = new DataView(new ArrayBuffer(8));
    dv.setFloat64(0, x);
    const raw = dv.getBigUint64(0);
    const sign = raw >> 63n === 1n ? -1n : 1n;
    const e = Number((raw >> 52n) & 0x7ffn);
    const frac = raw & ((1n << 52n) - 1n);
    const m = e === 0 ? frac : frac | (1n << 52n);
    const exp = (e === 0 ? 1 : e) - 1075;
    return exp >= 0
      ? { n: sign * (m << BigInt(exp)), d: 1n }
      : { n: sign * m, d: 1n << BigInt(-exp) };
  }
  const r = ratOf(v);
  return { n: r.n, d: r.d };
}

const rankOfLeaf = (v: Value): number => (v.tag === "int" ? 0 : v.tag === "ext" ? 1 : 2);

/** Numbers of the same value order by kind (`int`, `rat`, `num`), then `-0.0` before `0.0`. */
function compareLeaves(a: Value, b: Value, text: (v: Value) => string): number {
  if (isQty(a) || isQty(b)) {
    if (isQty(a) && isQty(b)) {
      const x = text(a);
      const y = text(b);
      return x < y ? -1 : x > y ? 1 : 0;
    }
    return isQty(a) ? 1 : -1;
  }
  const x = exactOf(a);
  const y = exactOf(b);
  const l = x.n * y.d;
  const r = y.n * x.d;
  if (l !== r) return l < r ? -1 : 1;
  const ka = rankOfLeaf(a);
  const kb = rankOfLeaf(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  if (a.tag === "num" && b.tag === "num" && Object.is(a.v, -0) !== Object.is(b.v, -0)) {
    return Object.is(a.v, -0) ? -1 : 1;
  }
  return 0;
}

/**
 * A quantity to the integer power `k`, or `undefined` when its kind has none (an offset unit): the expression then keeps
 * the node.
 */
export function qtyPow(ctx: PrimitiveContext, base: Value, k: bigint): Value | undefined {
  try {
    return ctx.generic("pow", [base, int(Number(k))]);
  } catch (err) {
    if (err instanceof ForgeError && err.code === "E_TYPE") return undefined;
    throw err;
  }
}

/** The leaf services over a context (the real one of a run, or `miniContext()`). */
export function makeOps(ctx: PrimitiveContext): NumOps {
  const maxBits = ctx.limits.maxIntBits;
  const text = (v: Value): string => {
    if (v.tag === "int") return String(v.v);
    if (v.tag === "num") return numText(v.v);
    if (v.tag !== "ext") throw missingKind(v.tag);
    const k = getExtKind(v.kind);
    if (k === undefined) throw missingKind(v.kind);
    return k.toText(v.v, Number.MAX_SAFE_INTEGER);
  };
  return {
    isLeaf: (v) => v.tag === "int" || v.tag === "num" || isRat(v) || isQty(v),
    isNumber: (v) => v.tag === "int" || v.tag === "num" || isRat(v),
    intOf: (n) => int(n, maxBits),
    numOf: (x) => num(x),
    intValue: (v) => (v.tag === "int" ? big(v) : undefined),
    readQty(t) {
      const k = getExtKind("qty");
      if (k?.fromText === undefined) throw missingKind("qty");
      return ext("qty", k.fromText(t));
    },
    add(a, b) {
      if (a.tag === "int" && b.tag === "int") return int(big(a) + big(b), maxBits);
      if (a.tag !== "ext" && b.tag !== "ext") return num(Number(a.v) + Number(b.v));
      return ctx.generic("+", [a, b]);
    },
    mul(a, b) {
      if (a.tag === "int" && b.tag === "int") return int(big(a) * big(b), maxBits);
      if (a.tag !== "ext" && b.tag !== "ext") return num(Number(a.v) * Number(b.v));
      return ctx.generic("*", [a, b]);
    },
    pow(base, k) {
      // a power with a float operand does not fold in the canonical form (`sym:eval` computes it, evalsvc.ts)
      if (base.tag === "num" || isFloatQty(base)) return undefined;
      const e = Number(k);
      if (isQty(base)) return qtyPow(ctx, base, k);
      const n = base.tag === "int" ? big(base) : ratOf(base).n;
      const d = base.tag === "int" ? 1n : ratOf(base).d;
      if (Math.max(bits(n), bits(d)) * Math.abs(e) > maxBits) return undefined;
      if (Math.abs(e) > MAX_POW_EXPONENT) return undefined;
      const p = BigInt(Math.abs(e));
      if (k > 0n) return fraction(n ** p, d ** p, maxBits);
      if (n === 0n) {
        throw new ForgeError({
          code: "E_DIV_ZERO",
          message: "0 to a negative power",
          detail: { word: "pow" },
        });
      }
      return fraction(d ** p, n ** p, maxBits);
    },
    compare: (a, b) => compareLeaves(a, b, text),
    equals(a, b) {
      if (a.tag !== b.tag) return false;
      if (a.tag === "int") return big(a) === big(b);
      if (a.tag === "num") return Object.is(a.v, (b as typeof a).v);
      if (a.tag === "ext" && b.tag === "ext") {
        if (a.kind !== b.kind) return false;
        return getExtKind(a.kind)?.equals(a.v as never, b.v as never) ?? false;
      }
      return false;
    },
    text,
    bytes: (v) => sizeOf(v),
    parts(v) {
      if (v.tag !== "ext" || v.kind !== "cplx") return undefined;
      const c = v.v as { re: Value; im: Value };
      const demote = (x: Value): Value =>
        isRat(x) && ratOf(x).d === 1n ? int(ratOf(x).n, maxBits) : x;
      return [demote(c.re), demote(c.im)];
    },
    negate(v) {
      return v.tag === "int" || v.tag === "num"
        ? v.tag === "int"
          ? int(-big(v), maxBits)
          : num(-v.v)
        : ctx.generic("*", [int(-1), v]);
    },
    isNegative(v) {
      if (v.tag === "int") return big(v) < 0n;
      if (v.tag === "num") return v.v < 0;
      return isRat(v) && ratOf(v).n < 0n;
    },
  };
}

/** The float text of the language: `String(x)` with `.0` for an integral value and `-0.0` for negative zero. */
export function numText(x: number): string {
  if (Object.is(x, -0)) return "-0.0";
  const s = String(x);
  return /^-?\d+$/.test(s) ? `${s}.0` : s;
}

// ---------------------------------------------------------------------------------------------------------------------
// The stand-in context of `fromText`
// ---------------------------------------------------------------------------------------------------------------------

const word = (w: string): never => {
  throw new ForgeError({
    code: "E_INTERNAL",
    message: `the word '${w}' is not available to a text reader outside a program`,
    detail: { word: w },
  });
};

/** `ctx.generic` for operands that are not `ext`: the core words the math and qty methods call on plain numbers. */
function plain(w: GenericWord, args: readonly Value[], maxBits: number): Value {
  const [a, b] = args as [Value, Value];
  const both = a.tag === "int" && b !== undefined && b.tag === "int";
  const f = (v: Value): number => Number(v.v);
  switch (w) {
    case "+":
      return both ? int(big(a) + big(b), maxBits) : num(f(a) + f(b));
    case "*":
      return both ? int(big(a) * big(b), maxBits) : num(f(a) * f(b));
    case "-":
      return both ? int(big(a) - big(b), maxBits) : num(f(a) - f(b));
    case "/": {
      if (f(b) === 0) throw new ForgeError({ code: "E_DIV_ZERO", message: "division by zero" });
      return num(f(a) / f(b));
    }
    case "neg":
      return a.tag === "int" ? int(-big(a), maxBits) : num(-f(a));
    case "abs":
      return a.tag === "int" ? int(abs(big(a)), maxBits) : num(Math.abs(f(a)));
    case "compare": {
      const x = exactOf(a);
      const y = exactOf(b);
      const l = x.n * y.d;
      const r = y.n * x.d;
      return int(l < r ? -1 : l > r ? 1 : 0);
    }
    case "pow":
      // as core: ints only, a negative exponent is E_RANGE
      if (!both)
        throw new ForgeError({
          code: "E_TYPE",
          message: "pow takes two ints",
          detail: { word: w },
        });
      if (big(b) < 0n) {
        throw new ForgeError({
          code: "E_RANGE",
          message: "pow: a negative exponent",
          detail: { word: w },
        });
      }
      return int(big(a) ** big(b), maxBits);
    default:
      return word(w);
  }
}

/** A stand-in `PrimitiveContext` with the default limits, for the readers that run outside a program. */
export function miniContext(limits: Readonly<Limits> = DEFAULT_LIMITS): PrimitiveContext {
  let depth = 0;
  const dispatch = (name: string, args: readonly Value[], verbs: boolean): Value | undefined => {
    const exts = args.filter((a) => a.tag === "ext") as Extract<Value, { tag: "ext" }>[];
    if (exts.length === 0) return undefined;
    const first = exts[0] as (typeof exts)[number];
    const other = exts.find((e) => e.kind !== first.kind);
    for (const e of other === undefined ? [first] : [first, other]) {
      const k = getExtKind(e.kind);
      const fn = verbs ? k?.verbs?.[name] : k?.methods?.[name as GenericWord];
      const r = fn?.(args, ctx);
      if (r !== undefined) return r;
    }
    return undefined;
  };
  const ctx: PrimitiveContext = {
    signal: undefined,
    limits,
    scope: undefined as never,
    charge: () => undefined,
    generic(w, args) {
      if (++depth > 32) {
        depth = 0;
        throw new ForgeError({
          code: "E_LIMIT_RETURN",
          message: "generic dispatch nested too deeply",
          detail: { where: "generic" },
        });
      }
      try {
        const r = dispatch(w, args, false);
        if (r !== undefined) return r;
        if (args.every((a) => a.tag !== "ext")) return plain(w, args, limits.maxIntBits);
        throw new ForgeError({
          code: "E_TYPE",
          message: `expected number, got ${args.map((a) => (a.tag === "ext" ? `ext{${a.kind}}` : a.tag)).join(", ")}`,
          detail: { expected: "number", word: w },
        });
      } finally {
        depth--;
      }
    },
    verb(name, args) {
      const r = dispatch(name, args, true);
      if (r === undefined) {
        throw new ForgeError({
          code: "E_TYPE",
          message: `verb ${name}: no kind answers it`,
          detail: { expected: "ext", word: name, where: "verb" },
        });
      }
      return r;
    },
    option: () => undefined,
  };
  return ctx;
}
