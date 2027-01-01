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

/*
 * The methods of the `rat` kind (MATH.md sections 5.3 to 5.5 and 6.1): the generic arithmetic and maths words for a
 * fraction, with an `int` lifted to `n/1`, a `num` making the result a `num` (the fraction is converted with correct
 * rounding), and every result demoted. Each method starts with the decline rule. `len nth cat slice rev` have no
 * method: a `rat` is not a structure, so dispatch raises `E_TYPE`.
 *
 * Where a result is a plain number the methods agree with the core words (`packages/lang/src/vocab/numeric.ts` and
 * `core.ts`): the same domain errors, the same `E_RANGE` for a non-finite result, `E_DIV_ZERO` for a zero divisor,
 * rounding of halves away from zero, and ties of `min` and `max` going to the deeper operand.
 */
import { ForgeError, int, num } from "@forge/lang";
import type { ExtMethods, GenericWord, PrimitiveContext, Value } from "@forge/lang";
import { bitLength } from "../../kernel/bigint.js";
import type { Fraction } from "../../kernel/bigint.js";
import { readMathOptions } from "../../kernel/options.js";
import type { MathOptions } from "../../kernel/options.js";
import * as cf from "../cplx/funcs.js";
import { fromDoubles, result as cplxResult } from "../cplx/value.js";
import {
  acosDegrees,
  asinDegrees,
  atanDegrees,
  ANGLE_NAMES,
  HALF_TURN,
  angleToRadians,
  fromDegrees,
  inDegrees,
  pointDegrees,
  toUnit,
} from "./angle.js";
import { ratText } from "./payload.js";
import type { RatPayload } from "./payload.js";
import {
  chargeOps,
  compareOperands,
  fractionBits,
  fractionValue,
  intValue,
  readOperands,
  reducedValue,
  toNum,
} from "./value.js";
import type { Operand } from "./value.js";

type Method = (args: readonly Value[], ctx: PrimitiveContext) => Value | undefined;

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

const text = (f: Fraction): string => ratText(f, 64);

const divZero = (): ForgeError =>
  new ForgeError({ code: "E_DIV_ZERO", message: "division by zero", detail: { kind: "rat" } });

/** The error of an exact operand with no exact result in `exact` mode (MATH.md section 5.5, MD10). */
function noExact(word: string, what: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      `${word} of ${what} has no exact result: use math:>num to approximate it, set the ` +
      'option "Exact or approximate" (math.mode) to approx, or use the symbolic pack to keep it symbolic',
    detail: { reason: "no exact result", word, value: what },
  });
}

function domain(word: string, what: string, why: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message: `${word} of ${what}: ${why}`,
    detail: { reason: "domain", word, value: what },
  });
}

const notInt = (word: string, actual: string, param: number): ForgeError =>
  new ForgeError({
    code: "E_TYPE",
    message: `${word}: the exponent must be an integer, got ${actual}`,
    detail: { expected: "int", actual, word, param },
  });

// ---------------------------------------------------------------------------------------------
// Binary arithmetic
// ---------------------------------------------------------------------------------------------

function floatOf(o: Operand, ctx: PrimitiveContext): number {
  return o.kind === "num" ? o.x : toNum(o.f, ctx);
}

/** `+ - * /`: exact on `int` and `rat`; a `num` operand makes it float arithmetic on the converted fraction. */
function arithmetic(word: "+" | "-" | "*" | "/"): Method {
  return (args, ctx) => {
    const ops = readOperands(args);
    if (ops === undefined) return undefined;
    const [a, b] = ops as [Operand, Operand];
    if (a.kind === "num" || b.kind === "num") {
      const x = floatOf(a, ctx);
      const y = floatOf(b, ctx);
      if (word === "/") {
        if (y === 0) throw divZero();
        return num(x / y);
      }
      return num(word === "+" ? x + y : word === "-" ? x - y : x * y);
    }
    const p = a.f;
    const q = b.f;
    const bits = fractionBits(p) + fractionBits(q);
    if (word === "+" || word === "-") {
      if (p.d === 1n && q.d === 1n) {
        chargeOps(ctx, 1, bits);
        return intValue(word === "+" ? p.n + q.n : p.n - q.n, ctx);
      }
      chargeOps(ctx, 5, bits); // three products, a sum and the reduction
      const l = p.n * q.d;
      const r = q.n * p.d;
      return reducedValue(word === "+" ? l + r : l - r, p.d * q.d, ctx);
    }
    if (word === "*") {
      chargeOps(ctx, 4, bits);
      return reducedValue(p.n * q.n, p.d * q.d, ctx);
    }
    if (q.n === 0n) throw divZero();
    chargeOps(ctx, 4, bits);
    return reducedValue(p.n * q.d, p.d * q.n, ctx);
  };
}

/**
 * `pow`: an exact integer power. The base is an `int` or a `rat`, the exponent an `int` (or a `rat` with `d = 1`);
 * a negative exponent inverts; `0` to a negative power is `E_DIV_ZERO`; `0 pow 0` is 1 as in core. A result whose
 * parts would pass `maxIntBits` is `E_LIMIT_VALUE`, decided from a lower bound before the power is computed.
 */
const pow: Method = (args, ctx) => {
  const ops = readOperands(args);
  if (ops === undefined) return undefined;
  const [a, e] = ops as [Operand, Operand];
  if (a.kind !== "exact") throw notInt("pow", "num", 0);
  if (e.kind !== "exact" || e.f.d !== 1n) throw notInt("pow", e.kind === "num" ? "num" : "rat", 1);
  const k = e.f.n;
  const { n, d } = a.f;
  if (n === 0n) {
    if (k < 0n) throw divZero();
    return intValue(k === 0n ? 1n : 0n, ctx);
  }
  if (d === 1n && (n === 1n || n === -1n)) {
    return intValue(n === -1n && k % 2n !== 0n ? -1n : 1n, ctx);
  }
  const m = k < 0n ? -k : k;
  const max = ctx.limits.maxIntBits;
  const parts = Math.max(bitLength(n), bitLength(d));
  // |n| >= 2 or d >= 2 here, so the larger part of the result has more than (parts - 1) * m bits.
  const lower = BigInt(parts - 1) * m;
  if (lower >= BigInt(max)) {
    throw new ForgeError({
      code: "E_LIMIT_VALUE",
      message: `fraction part of more than ${lower} bits exceeds maxIntBits ${max}`,
      detail: { limit: max, value: Number(lower) + 1 },
    });
  }
  const mm = Number(m);
  chargeOps(ctx, 2 * bitLength(m), parts * mm);
  const pn = n ** m;
  const pd = d ** m;
  if (k >= 0n) return fractionValue({ n: pn, d: pd }, ctx);
  // Inverted: the new denominator is n^m, whose sign moves to the new numerator.
  return fractionValue(pn < 0n ? { n: -pd, d: -pn } : { n: pd, d: pn }, ctx);
};

/** `fpow`: a float power whatever the operands (the word is the float one); the result must be finite. */
const fpow: Method = (args, ctx) => {
  const ops = readOperands(args);
  if (ops === undefined) return undefined;
  const [a, b] = ops as [Operand, Operand];
  return num(Math.pow(floatOf(a, ctx), floatOf(b, ctx)));
};

/** `atan2 ( y x -- )`: a `num` operand gives the float word; otherwise the trivially exact cases, else the mode. */
const atan2: Method = (args, ctx) => {
  const ops = readOperands(args);
  if (ops === undefined) return undefined;
  const [y, x] = ops as [Operand, Operand];
  if (y.kind === "num" || x.kind === "num") {
    const a = readMathOptions(ctx).angle;
    return num(toUnit(Math.atan2(floatOf(y, ctx), floatOf(x, ctx)), a));
  }
  // atan2(0, x) is 0 for x >= 0, as the host gives it. In degree mode the axes and diagonals are exact too; otherwise
  // (below zero on the x axis it is pi) there is no exact result.
  const opts = readMathOptions(ctx);
  const k =
    opts.angle !== "rad" ? pointDegrees(y.f, x.f) : y.f.n === 0n && x.f.n >= 0n ? 0n : undefined;
  if (k !== undefined) return fromDegrees(k, opts.angle === "grad" ? "grad" : "deg", ctx);
  if (opts.mode === "exact") throw noExact("atan2", `${text(y.f)} and ${text(x.f)}`);
  return num(toUnit(Math.atan2(toNum(y.f, ctx), toNum(x.f, ctx)), opts.angle));
};

// ---------------------------------------------------------------------------------------------
// min, max, compare
// ---------------------------------------------------------------------------------------------

/** `min` and `max` keep the operand they pick (demoted when it is a `rat`); a tie goes to the deeper operand. */
function pick(word: "min" | "max"): Method {
  return (args, ctx) => {
    const ops = readOperands(args);
    if (ops === undefined) return undefined;
    const [a, b] = ops as [Operand, Operand];
    const c = compareOperands(b, a, ctx);
    const chooseB = word === "min" ? c < 0 : c > 0;
    const o = chooseB ? b : a;
    const v = (chooseB ? args[1] : args[0]) as Value;
    return o.kind === "exact" ? fractionValue(o.f, ctx) : v;
  };
}

const compare: Method = (args, ctx) => {
  const ops = readOperands(args);
  if (ops === undefined) return undefined;
  const [a, b] = ops as [Operand, Operand];
  return int(compareOperands(a, b, ctx));
};

// ---------------------------------------------------------------------------------------------
// Unary: neg, abs, floor, ceil, round
// ---------------------------------------------------------------------------------------------

function unaryExact(fn: (f: Fraction, ctx: PrimitiveContext) => Value): Method {
  return (args, ctx) => {
    const ops = readOperands(args);
    if (ops === undefined) return undefined;
    const [a] = ops as [Operand];
    // A unary word with an `ext` operand has exactly that `rat`; anything else is not ours.
    if (a.kind !== "exact") return undefined;
    return fn(a.f, ctx);
  };
}

/** Floor of `n/d` as a bigint. */
function floorOf(f: Fraction): bigint {
  const q = f.n / f.d;
  return f.n < 0n && q * f.d !== f.n ? q - 1n : q;
}

const neg = unaryExact((f, ctx) => fractionValue({ n: -f.n, d: f.d }, ctx));
const abs = unaryExact((f, ctx) => fractionValue({ n: f.n < 0n ? -f.n : f.n, d: f.d }, ctx));
const floor = unaryExact((f, ctx) => {
  chargeOps(ctx, 2, fractionBits(f));
  return intValue(floorOf(f), ctx);
});
const ceil = unaryExact((f, ctx) => {
  chargeOps(ctx, 2, fractionBits(f));
  return intValue(-floorOf({ n: -f.n, d: f.d }), ctx);
});
/** Round to the nearest integer, halves away from zero, as core's `round` does. */
const round = unaryExact((f, ctx) => {
  chargeOps(ctx, 2, fractionBits(f));
  const a = f.n < 0n ? -f.n : f.n;
  const q = (2n * a + f.d) / (2n * f.d);
  return intValue(f.n < 0n ? -q : q, ctx);
});

// ---------------------------------------------------------------------------------------------
// sqrt
// ---------------------------------------------------------------------------------------------

/** The integer square root (floor) of `n >= 0`, by Newton's method from above. */
export function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt((bitLength(n) + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

const sqrt = unaryExact((f, ctx) => {
  const opts = readMathOptions(ctx);
  if (f.n < 0n) {
    if (!opts.complex) {
      // The message of core's `sqrt` of a negative number.
      throw new ForgeError({
        code: "E_RANGE",
        message: "square root of a negative number",
        detail: { value: text(f) },
      });
    }
    // With `math.complex` true the square root of a negative fraction is a `cplx` with a zero real part: exact when
    // the root is, else a `num` pair, and `E_RANGE` ("no exact result") in exact mode as for a positive fraction.
    const g = { n: -f.n, d: f.d };
    chargeOps(ctx, 8, fractionBits(f));
    const gn = isqrt(g.n);
    const gd = isqrt(g.d);
    if (gn * gn === g.n && gd * gd === g.d) {
      return cplxResult(int(0), fractionValue({ n: gn, d: gd }, ctx));
    }
    if (opts.mode === "exact") throw noExact("sqrt", text(f));
    return fromDoubles(0, Math.sqrt(toNum(g, ctx)));
  }
  // In lowest terms, n/d is a square exactly when both n and d are.
  chargeOps(ctx, 8, fractionBits(f));
  const rn = isqrt(f.n);
  if (rn * rn === f.n) {
    const rd = isqrt(f.d);
    if (rd * rd === f.d) return fractionValue({ n: rn, d: rd }, ctx);
  }
  if (opts.mode === "exact") throw noExact("sqrt", text(f));
  return num(Math.sqrt(toNum(f, ctx)));
});

// ---------------------------------------------------------------------------------------------
// The transcendental words
// ---------------------------------------------------------------------------------------------

type Angle = MathOptions["angle"];

interface Fn {
  /** The host function on the converted operand. */
  readonly float: (x: number) => number;
  /** Rejects an operand outside the domain, as core does (before any mode decision). */
  readonly domain?: (f: Fraction) => string | undefined;
  /** The trivially exact result, or `undefined` when there is none. */
  readonly exact?: (f: Fraction, angle: Angle, ctx: PrimitiveContext) => Value | undefined;
  /** For `sin`, `cos` and `tan`: the operand is an angle, read in the unit of `math.angle`. */
  readonly trig?: boolean;
  /** For `asin`, `acos` and `atan`: a real result is an angle, returned in the unit of `math.angle`. */
  readonly inverse?: boolean;
  /**
   * With `math.complex` true, the complex result for an operand outside the real domain where `applies` holds: `fn`
   * evaluated at `x + 0i`, the exact operand taking the side above the cut (MATH.md section 6.1; the table is in
   * `README.md`). It has no exact result, so in exact mode it is `E_RANGE` ("no exact result").
   */
  readonly complex?: {
    readonly applies: (f: Fraction) => boolean;
    readonly fn: (z: cf.C) => cf.C;
  };
}

const isZero = (f: Fraction): boolean => f.n === 0n;
const isNegative = (f: Fraction): boolean => f.n < 0n;
const outsideUnit = (f: Fraction): boolean => (f.n < 0n ? -f.n : f.n) > f.d;

/** `log` of a negative real in another base: the real part from the host's own function, the argument over `ln base`. */
const logOfNegative =
  (host: (x: number) => number, lnBase: number) =>
  (z: cf.C): cf.C => ({ re: host(-z.re), im: cf.ln(z).im / lnBase });
const isOne = (f: Fraction): boolean => f.n === 1n && f.d === 1n;
const positiveOnly = (f: Fraction): string | undefined =>
  f.n > 0n ? undefined : "the operand must be greater than 0";
const unitOnly = (f: Fraction): string | undefined =>
  (f.n < 0n ? -f.n : f.n) <= f.d ? undefined : "the operand must be -1 to 1";

/** `k` when `f` is `b^k` or `b^-k` for the integer base `b` (2 or 10) and `k >= 0`; `undefined` otherwise. */
function logOfPower(f: Fraction, base: 2n | 10n): bigint | undefined {
  let big: bigint;
  let sign: bigint;
  if (f.d === 1n) {
    big = f.n;
    sign = 1n;
  } else if (f.n === 1n) {
    big = f.d;
    sign = -1n;
  } else return undefined;
  if (big <= 0n) return undefined;
  if (base === 2n) return (big & (big - 1n)) === 0n ? sign * BigInt(bitLength(big) - 1) : undefined;
  const s = big.toString();
  return /^10*$/.test(s) ? sign * BigInt(s.length - 1) : undefined;
}

/** `sin` of `k` times 30 degrees as a fraction, `[numerator, denominator]`, or `undefined` when it is irrational. */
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

/** `f` divided by `unit` when that is an integer, else `undefined`. */
function multipleOf(f: Fraction, unit: bigint): bigint | undefined {
  const step = unit * f.d;
  return f.n % step === 0n ? f.n / step : undefined;
}

const mod = (a: bigint, m: bigint): number => Number(((a % m) + m) % m);

function trigExact(word: "sin" | "cos" | "tan"): NonNullable<Fn["exact"]> {
  return (given, angle, ctx) => {
    if (isZero(given)) return intValue(word === "cos" ? 1n : 0n, ctx);
    if (angle === "rad") return undefined;
    const f = inDegrees(given, angle);
    if (word === "tan") {
      const k = multipleOf(f, 45n);
      if (k === undefined) return undefined;
      const r = mod(k, 4n);
      if (r === 2) {
        throw domain(
          "tan",
          `${text(given)} ${ANGLE_NAMES[angle]}`,
          `the tangent is undefined at an odd multiple of ${HALF_TURN[angle] / 2} ${ANGLE_NAMES[angle]}`,
        );
      }
      return intValue(r === 0 ? 0n : r === 1 ? 1n : -1n, ctx);
    }
    const k = multipleOf(f, 30n);
    if (k === undefined) return undefined;
    const s = SIN_30K[mod(word === "sin" ? k : k + 3n, 12n)];
    return s === undefined ? undefined : fractionValue({ n: s[0], d: s[1] }, ctx);
  };
}

/** The exact result of an inverse function: `degrees` of the operand in degrees and gradians; in radians only 0 is exact. */
function inverseExact(degrees: (f: Fraction) => bigint | undefined): NonNullable<Fn["exact"]> {
  return (f, angle, ctx) => {
    const k = degrees(f);
    if (k === undefined || k === 0n) return k === undefined ? undefined : intValue(0n, ctx);
    return angle === "rad" ? undefined : fromDegrees(k, angle, ctx);
  };
}

const FNS: Readonly<Record<string, Fn>> = {
  ln: {
    float: Math.log,
    domain: positiveOnly,
    complex: { applies: isNegative, fn: cf.ln },
    exact: (f, _a, c) => (isOne(f) ? intValue(0n, c) : undefined),
  },
  log2: {
    float: Math.log2,
    domain: positiveOnly,
    complex: { applies: isNegative, fn: logOfNegative(Math.log2, Math.LN2) },
    exact: (f, _a, c) => {
      const k = logOfPower(f, 2n);
      return k === undefined ? undefined : intValue(k, c);
    },
  },
  log10: {
    float: Math.log10,
    domain: positiveOnly,
    complex: { applies: isNegative, fn: logOfNegative(Math.log10, Math.LN10) },
    exact: (f, _a, c) => {
      const k = logOfPower(f, 10n);
      return k === undefined ? undefined : intValue(k, c);
    },
  },
  exp: { float: Math.exp, exact: (f, _a, c) => (isZero(f) ? intValue(1n, c) : undefined) },
  sin: { float: Math.sin, trig: true, exact: trigExact("sin") },
  cos: { float: Math.cos, trig: true, exact: trigExact("cos") },
  tan: { float: Math.tan, trig: true, exact: trigExact("tan") },
  asin: {
    float: Math.asin,
    inverse: true,
    domain: unitOnly,
    complex: { applies: outsideUnit, fn: cf.asin },
    exact: inverseExact(asinDegrees),
  },
  acos: {
    float: Math.acos,
    inverse: true,
    domain: unitOnly,
    complex: { applies: outsideUnit, fn: cf.acos },
    exact: inverseExact(acosDegrees),
  },
  atan: {
    float: Math.atan,
    inverse: true,
    exact: inverseExact(atanDegrees),
  },
  sinh: { float: Math.sinh, exact: (f, _a, c) => (isZero(f) ? intValue(0n, c) : undefined) },
  cosh: { float: Math.cosh, exact: (f, _a, c) => (isZero(f) ? intValue(1n, c) : undefined) },
  tanh: { float: Math.tanh, exact: (f, _a, c) => (isZero(f) ? intValue(0n, c) : undefined) },
};

function transcendental(word: string, fn: Fn): Method {
  return unaryExact((f, ctx) => {
    const opts = readMathOptions(ctx);
    const why = fn.domain?.(f);
    if (why !== undefined) {
      if (!opts.complex || fn.complex?.applies(f) !== true) throw domain(word, text(f), why);
      if (opts.mode === "exact") throw noExact(word, text(f));
      ctx.charge(16);
      const r = fn.complex.fn({ re: toNum(f, ctx), im: 0 });
      return fromDoubles(r.re, r.im);
    }
    const exact = fn.exact?.(f, opts.angle, ctx);
    if (exact !== undefined) return exact;
    const unit = fn.trig === true && opts.angle !== "rad" ? opts.angle : undefined;
    const what = unit === undefined ? text(f) : `${text(f)} ${ANGLE_NAMES[unit]}`;
    if (opts.mode === "exact") throw noExact(word, what);
    const x = unit === undefined ? toNum(f, ctx) : angleToRadians(f, unit, ctx);
    return num(fn.inverse === true ? toUnit(fn.float(x), opts.angle) : fn.float(x));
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
  atan2,
  min: pick("min"),
  max: pick("max"),
  compare,
  neg,
  abs,
  floor,
  ceil,
  round,
  sqrt,
};
for (const [word, fn] of Object.entries(FNS))
  methods[word as GenericWord] = transcendental(word, fn);

/** The methods of the `rat` kind. */
export const ratMethods: ExtMethods<RatPayload> = Object.freeze(methods);
