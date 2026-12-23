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
 * The methods of the `cplx` kind (MATH.md sections 5.3 to 5.5 and 6.1). Each starts with the decline rule
 * (`readOperands`). The arithmetic works on the parts through `ctx.generic`, so `int`, `rat` and `num` parts are handled
 * by core and by the `rat` kind (MATH.md section 4.2); a `num` part makes both parts `num` (section 5.5) and is computed
 * on doubles directly, where the sign of a zero part is kept. The functions are the principal branches of `funcs.ts`,
 * with the cuts of the table in `README.md`.
 *
 * What a `cplx` does not do: `compare`, `min`, `max`, `floor`, `ceil`, `round` and `atan2` have no method here, so
 * the dispatcher raises `E_TYPE` for them (a complex number has no order).
 *
 * Division by a zero divisor (both parts zero) is `E_DIV_ZERO` whatever the family, as core's `/` and the `rat` kind
 * give it. A function of an exact operand with no exact result is `E_RANGE` ("no exact result") in `math.mode` `exact`
 * and a `num` result in `approx` (MATH.md section 5.5); `fpow` is the float word and always approximates. The argument of
 * a trigonometric function is always in radians, and so is every result of an inverse function, even one that demotes to
 * a real: `math.angle` governs real angles (see `rat/angle.ts`), and a complex operand has none, so the option is read by
 * `cplx:polar` and by `math:arg`, not by these methods.
 */
import { ForgeError, int, num } from "@forge/lang";
import type { ExtMethods, GenericWord, PrimitiveContext, Value } from "@forge/lang";
import { bitLength, normalise } from "../../kernel/bigint.js";
import type { Fraction } from "../../kernel/bigint.js";
import { readMathOptions } from "../../kernel/options.js";
import { isqrt } from "../rat/methods.js";
import { chargeOps, fractionBits, fractionValue } from "../rat/value.js";
import * as f from "./funcs.js";
import type { C } from "./funcs.js";
import { cplxText } from "./payload.js";
import {
  fractionOf,
  fromDoubles,
  isNumFamily,
  isZero,
  partToNumber,
  readOperands,
  result,
  sameFamily,
  toNumFamily,
} from "./value.js";
import type { Operand, Z } from "./value.js";

type Method = (args: readonly Value[], ctx: PrimitiveContext) => Value | undefined;

/** The charge of one function evaluated on doubles (a constant: it depends on nothing but the call). */
const FLOAT_COST = 16;

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

const divZero = (): ForgeError =>
  new ForgeError({ code: "E_DIV_ZERO", message: "division by zero", detail: { kind: "cplx" } });

function noExact(word: string, what: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      `${word} of ${what} has no exact result: use math:>num to approximate it, set the ` +
      'option "Exact or approximate" (math.mode) to approx, or use the symbolic pack to keep it symbolic',
    detail: { reason: "no exact result", word, value: what },
  });
}

const domain = (word: string, what: string, why: string): ForgeError =>
  new ForgeError({
    code: "E_RANGE",
    message: `${word} of ${what}: ${why}`,
    detail: { reason: "domain", word, value: what },
  });

const notInt = (word: string, actual: string, param: number): ForgeError =>
  new ForgeError({
    code: "E_TYPE",
    message: `${word}: the exponent must be an integer, got ${actual}`,
    detail: { expected: "int", actual, word, param },
  });

const textOf = (z: Z): string => cplxText(z, 64);

// ---------------------------------------------------------------------------------------------
// Arithmetic on parts
// ---------------------------------------------------------------------------------------------

/** `x op y` on two parts of one family: a `num` pair directly (one step), an exact pair through `ctx.generic`. */
function partOp(word: "+" | "-" | "*", x: Value, y: Value, ctx: PrimitiveContext): Value {
  if (x.tag === "num" && y.tag === "num") {
    ctx.charge(1);
    return num(word === "+" ? x.v + y.v : word === "-" ? x.v - y.v : x.v * y.v);
  }
  // Core's own `+ - *` on two `int`s charge nothing for their size; the charge of a bigint operation is made here (MATH.md
  // section 4.3). A `rat` part is charged by the `rat` method.
  if (x.tag === "int" && y.tag === "int") {
    chargeOps(ctx, 1, bitLength(BigInt(x.v)) + bitLength(BigInt(y.v)));
  }
  return ctx.generic(word, [x, y]);
}

function partNeg(x: Value, ctx: PrimitiveContext): Value {
  if (x.tag === "num") {
    ctx.charge(1);
    return num(-x.v);
  }
  return ctx.generic("neg", [x]);
}

/** `(a + bi)(c + di)` on parts of one family. */
function mulFull(a: Z, b: Z, ctx: PrimitiveContext): Z {
  return {
    re: partOp("-", partOp("*", a.re, b.re, ctx), partOp("*", a.im, b.im, ctx), ctx),
    im: partOp("+", partOp("*", a.re, b.im, ctx), partOp("*", a.im, b.re, ctx), ctx),
  };
}

// Fractions, reduced after each operation.
const qadd = (a: Fraction, b: Fraction): Fraction => normalise(a.n * b.d + b.n * a.d, a.d * b.d);
const qsub = (a: Fraction, b: Fraction): Fraction => normalise(a.n * b.d - b.n * a.d, a.d * b.d);
const qmul = (a: Fraction, b: Fraction): Fraction => normalise(a.n * b.n, a.d * b.d);
const qdiv = (a: Fraction, b: Fraction): Fraction => normalise(a.n * b.d, a.d * b.n);
const qbits = (...fs: Fraction[]): number => fs.reduce((s, x) => s + fractionBits(x), 0);

/** The quotient of two operands (`b` not zero): exact on exact parts, Smith's method on `num` parts. */
function divide(a: Operand, b: Operand, ctx: PrimitiveContext): Value {
  if (isZero(b)) throw divZero();
  if (!isNumFamily(a)) {
    const [x, y, c, d] = [fractionOf(a.re), fractionOf(a.im), fractionOf(b.re), fractionOf(b.im)];
    chargeOps(ctx, 14, qbits(x, y, c, d));
    if (!b.isCplx) return result(fractionValue(qdiv(x, c), ctx), fractionValue(qdiv(y, c), ctx));
    const den = qadd(qmul(c, c), qmul(d, d));
    return result(
      fractionValue(qdiv(qadd(qmul(x, c), qmul(y, d)), den), ctx),
      fractionValue(qdiv(qsub(qmul(y, c), qmul(x, d)), den), ctx),
    );
  }
  ctx.charge(FLOAT_COST);
  const [x, y, c, d] = [a.re, a.im, b.re, b.im].map((v) => (v as { v: number }).v) as [
    number,
    number,
    number,
    number,
  ];
  if (!b.isCplx) return fromDoubles(x / c, y / c);
  const r = f.div({ re: x, im: y }, { re: c, im: d });
  return fromDoubles(r.re, r.im);
}

function arithmetic(word: "+" | "-" | "*" | "/"): Method {
  return (args, ctx) => {
    const ops = readOperands(args, ctx);
    if (ops === undefined) return undefined;
    const [a, b] = sameFamily(...(ops as [Operand, Operand]), ctx);
    if (word === "/") return divide(a, b, ctx);
    if (word === "+" || word === "-") {
      // A real operand adds to the real part only, so the sign of a zero imaginary part is kept.
      const re = partOp(word, a.re, b.re, ctx);
      const im = !a.isCplx
        ? word === "+"
          ? b.im
          : partNeg(b.im, ctx)
        : !b.isCplx
          ? a.im
          : partOp(word, a.im, b.im, ctx);
      return result(re, im);
    }
    if (!a.isCplx) return result(partOp("*", a.re, b.re, ctx), partOp("*", a.re, b.im, ctx));
    if (!b.isCplx) return result(partOp("*", a.re, b.re, ctx), partOp("*", a.im, b.re, ctx));
    const r = mulFull(a, b, ctx);
    return result(r.re, r.im);
  };
}

// ---------------------------------------------------------------------------------------------
// neg, abs, sqrt, pow
// ---------------------------------------------------------------------------------------------

function unary(fn: (z: Operand, ctx: PrimitiveContext) => Value): Method {
  return (args, ctx) => {
    const ops = readOperands(args, ctx);
    if (ops === undefined) return undefined;
    const [z] = ops as [Operand];
    return z.isCplx ? fn(z, ctx) : undefined;
  };
}

const neg = unary((z, ctx) => result(partNeg(z.re, ctx), partNeg(z.im, ctx)));

/** The exact square root of a non-negative fraction in lowest terms, or `undefined` when it is irrational. */
function ratSqrt(q: Fraction): Fraction | undefined {
  const rn = isqrt(q.n);
  const rd = isqrt(q.d);
  return rn * rn === q.n && rd * rd === q.d ? { n: rn, d: rd } : undefined;
}

/** `a^2 + b^2` of an exact operand. */
const normSquared = (z: Z): Fraction => {
  const a = fractionOf(z.re);
  const b = fractionOf(z.im);
  return qadd(qmul(a, a), qmul(b, b));
};

const abs = unary((z, ctx) => {
  if (isNumFamily(z)) {
    ctx.charge(FLOAT_COST);
    return num(Math.hypot((z.re as { v: number }).v, (z.im as { v: number }).v));
  }
  const m2 = normSquared(z);
  chargeOps(ctx, 8, fractionBits(m2));
  const m = ratSqrt(m2);
  if (m !== undefined) return fractionValue(m, ctx);
  if (readMathOptions(ctx).mode === "exact") throw noExact("abs", textOf(z));
  ctx.charge(FLOAT_COST);
  return num(Math.hypot(partToNumber(z.re, ctx), partToNumber(z.im, ctx)));
});

/** The square root of an exact `a + bi` when it is a Gaussian rational (principal: real part not negative, `+i` on the cut). */
function exactSqrt(z: Z, ctx: PrimitiveContext): Value | undefined {
  const a = fractionOf(z.re);
  const b = fractionOf(z.im);
  const m2 = qadd(qmul(a, a), qmul(b, b));
  chargeOps(ctx, 24, qbits(a, b, m2));
  const m = ratSqrt(m2);
  if (m === undefined) return undefined;
  const half = { n: 1n, d: 2n };
  const p = ratSqrt(qmul(qadd(m, a), half));
  const q = ratSqrt(qmul(qsub(m, a), half));
  if (p === undefined || q === undefined) return undefined;
  return result(fractionValue(p, ctx), fractionValue(b.n < 0n ? { n: -q.n, d: q.d } : q, ctx));
}

const sqrt = unary((z, ctx) => {
  if (isNumFamily(z)) {
    ctx.charge(FLOAT_COST);
    const r = f.sqrt({ re: (z.re as { v: number }).v, im: (z.im as { v: number }).v });
    return fromDoubles(r.re, r.im);
  }
  const exact = exactSqrt(z, ctx);
  if (exact !== undefined) return exact;
  if (readMathOptions(ctx).mode === "exact") throw noExact("sqrt", textOf(z));
  ctx.charge(FLOAT_COST);
  const r = f.sqrt({ re: partToNumber(z.re, ctx), im: partToNumber(z.im, ctx) });
  return fromDoubles(r.re, r.im);
});

/**
 * `pow`: an integer power by repeated squaring, exact on exact parts. The exponent is an `int` (or a `rat` with `d = 1`);
 * a negative exponent inverts; zero to a negative power is `E_DIV_ZERO` and `0 pow 0` is 1 as in core. A part that would
 * pass `maxIntBits` is `E_LIMIT_VALUE` as core and `rat` give it. The base may have `num` parts; the exponent is exact.
 */
const pow: Method = (args, ctx) => {
  const ops = readOperands(args, ctx);
  if (ops === undefined) return undefined;
  const [a, e] = ops as [Operand, Operand];
  if (!a.isCplx) throw notInt("pow", "cplx", 1);
  if (e.isCplx) throw notInt("pow", "cplx", 1);
  if (e.re.tag !== "int") throw notInt("pow", e.re.tag === "num" ? "num" : "rat", 1);
  const k = BigInt(e.re.v);
  const numeric = isNumFamily(a);
  const one: Value = numeric ? num(1) : int(1);
  if (isZero(a)) {
    if (k < 0n) throw divZero();
    return k === 0n ? one : numeric ? num(0) : int(0);
  }
  let acc: Z = { re: one, im: numeric ? num(0) : int(0) };
  let base: Z = a;
  let n = k < 0n ? -k : k;
  while (n > 0n) {
    if ((n & 1n) === 1n) acc = mulFull(acc, base, ctx);
    n >>= 1n;
    if (n > 0n) base = mulFull(base, base, ctx);
  }
  if (k >= 0n) return result(acc.re, acc.im);
  return divide(
    { re: one, im: acc.im.tag === "num" ? num(0) : int(0), isCplx: false },
    { ...acc, isCplx: true },
    ctx,
  );
};

/** `fpow`: the float power, principal branch (`exp(w ln z)`); a zero base needs a positive real part of the exponent. */
const fpow: Method = (args, ctx) => {
  const ops = readOperands(args, ctx);
  if (ops === undefined) return undefined;
  const [a, b] = ops as [Operand, Operand];
  const z = toNumFamily(a, ctx);
  const w = toNumFamily(b, ctx);
  ctx.charge(FLOAT_COST);
  const zc: C = { re: (z.re as { v: number }).v, im: (z.im as { v: number }).v };
  const wc: C = { re: (w.re as { v: number }).v, im: (w.im as { v: number }).v };
  if (zc.re === 0 && zc.im === 0) {
    if (wc.re === 0 && wc.im === 0) return num(1);
    if (wc.re > 0) return num(0);
    throw domain("fpow", textOf(a), "zero to a power whose real part is not positive");
  }
  const r = f.pow(zc, wc);
  return fromDoubles(r.re, r.im);
};

// ---------------------------------------------------------------------------------------------
// The transcendental words
// ---------------------------------------------------------------------------------------------

interface Fn {
  readonly f: (z: C) => C;
  /** A reason the operand is outside the domain (a pole), or `undefined`. */
  readonly pole?: (z: C) => string | undefined;
  /** The trivially exact result for an exact operand `0` or `1`, or `undefined`. */
  readonly exact?: (isZeroArg: boolean, isOneArg: boolean) => number | undefined;
}

const logPole = (z: C): string | undefined =>
  f.isPole("ln", z) ? "the logarithm of 0 is undefined" : undefined;

/** `log` to a base: the natural logarithm over `ln base`, and the host's own function for a positive real operand. */
function logBase(host: (x: number) => number, lnBase: number): (z: C) => C {
  return (z) => {
    if (z.im === 0 && z.re > 0) return { re: host(z.re), im: z.im };
    const r = f.ln(z);
    return { re: r.re / lnBase, im: r.im / lnBase };
  };
}

const zeroGives = (v: number) => (zero: boolean) => (zero ? v : undefined);

const FNS: Readonly<Record<string, Fn>> = {
  exp: { f: f.exp, exact: zeroGives(1) },
  ln: { f: f.ln, pole: logPole, exact: (_z, one) => (one ? 0 : undefined) },
  log2: {
    f: logBase(Math.log2, Math.LN2),
    pole: logPole,
    exact: (_z, one) => (one ? 0 : undefined),
  },
  log10: {
    f: logBase(Math.log10, Math.LN10),
    pole: logPole,
    exact: (_z, one) => (one ? 0 : undefined),
  },
  sin: { f: f.sin, exact: zeroGives(0) },
  cos: { f: f.cos, exact: zeroGives(1) },
  tan: { f: f.tan, exact: zeroGives(0) },
  asin: { f: f.asin, exact: zeroGives(0) },
  acos: { f: f.acos, exact: (_z, one) => (one ? 0 : undefined) },
  atan: {
    f: f.atan,
    pole: (z) => (f.isPole("atan", z) ? "the inverse tangent is undefined at i and -i" : undefined),
    exact: zeroGives(0),
  },
  sinh: { f: f.sinh, exact: zeroGives(0) },
  cosh: { f: f.cosh, exact: zeroGives(1) },
  tanh: { f: f.tanh, exact: zeroGives(0) },
};

function transcendental(word: string, fn: Fn): Method {
  return unary((z, ctx) => {
    const c: C = { re: partToNumber(z.re, ctx), im: partToNumber(z.im, ctx) };
    const why = fn.pole?.(c);
    if (why !== undefined) throw domain(word, textOf(z), why);
    if (!isNumFamily(z)) {
      // An exact operand: the trivial cases (0 and 1 with a zero imaginary part), else the mode decides.
      const isZeroArg = c.re === 0 && c.im === 0;
      const isOneArg = c.re === 1 && c.im === 0;
      const exact = fn.exact?.(isZeroArg, isOneArg);
      if (exact !== undefined) return int(exact);
      if (readMathOptions(ctx).mode === "exact") throw noExact(word, textOf(z));
    }
    ctx.charge(FLOAT_COST);
    const r = fn.f(c);
    return fromDoubles(r.re, r.im);
  });
}

// ---------------------------------------------------------------------------------------------

const methods: Partial<Record<GenericWord, Method>> = {
  "+": arithmetic("+"),
  "-": arithmetic("-"),
  "*": arithmetic("*"),
  "/": arithmetic("/"),
  pow,
  fpow,
  neg,
  abs,
  sqrt,
};
for (const [word, fn] of Object.entries(FNS))
  methods[word as GenericWord] = transcendental(word, fn);

/** The methods of the `cplx` kind. */
export const cplxMethods: ExtMethods = Object.freeze(methods);
