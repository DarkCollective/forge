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
 * The methods of the `qty` kind (MATH.md sections 5.3, 5.4 and 6.2). Each starts with the decline rule
 * (`readOperands`): a higher or foreign kind decides. A plain number and a `rat` or `cplx` are lifted to a dimensionless
 * quantity; the values are combined through `ctx.generic`, so the rules of the math kinds (exactness, `cplx`, limits)
 * apply to them, and the units are combined here.
 *
 *  - `+ -`: equal dimensions, else `E_UNITS`; the right operand is converted to the unit of the left (exact; a pi in the
 *    factor, degrees against radians, makes it a `num`). The result is in the unit of the left operand.
 *  - `* /`: values combined, exponents added or subtracted. `/` is exact on integers (`1[m] 3[s] /` is `1/3[m/s]`).
 *  - `pow`: an `int` exponent only (a `rat` or `num` exponent is `E_TYPE`, as for `rat` and `cplx`; `sqrt` is the half
 *    power); every exponent of the unit is multiplied by it. A `num` value is raised by the float word `fpow` (the core
 *    `pow` is for `int`, and would refuse a fraction and turn an integral float exact); a `num` result, whatever `k`.
 *  - `neg`, `abs`: of the value, the unit kept. `sqrt`: of the value (an exact value follows `math.mode`), the exponents
 *    halved, an odd one is `E_RANGE`.
 *  - `min`, `max`, `compare`: equal dimensions; a complex value has no order (`E_TYPE`); `min` and `max` return the
 *    operand they pick as it was (ties go to the first).
 *  - A plain number beside an angle quantity (`+ - min max compare`) is `E_UNITS`: write 1[rad] or 1[deg].
 *  - `sin`, `cos`, `tan`: of a dimensionless quantity, read as radians. An angle quantity (rad, deg, grad, turn, arcmin,
 *    arcsec) of an exact value is exact at the known angles (a multiple of 30 degrees, 45 for `tan`; 0 in any unit),
 *    whatever `math.angle` says (the unit names the angle); any other follows `math.mode`: `E_RANGE` in exact mode, a
 *    `num` in approx mode. A dimension is `E_UNITS` against 1. `atan2`: two quantities of
 *    one dimension, a plain number whose unit follows `math.angle` as for `rat` (an `int` value is read as a fraction).
 *  - An offset unit (degC, degF) in any operand is `E_TYPE` in every method; `qty:convert` is the way out.
 *  - Everything else (`fpow`, `floor`, `ln`, ...) has no method here: the dispatcher raises `E_TYPE`.
 */
import { ForgeError, int, num } from "@forge/lang";
import type { ExtMethods, GenericWord, PrimitiveContext, Value } from "@forge/lang";
import { halfTurn } from "./verbs.js";
import { combine, scaleTerms } from "./payload.js";
import {
  chargeBits,
  complexError,
  convertValue,
  exactDiv,
  exactLift,
  fromRat,
  isComplex,
  makeResult,
  readOperands,
  rejectAffine,
  requireSameDim,
  sameDim,
  toNumValue,
  unitsError,
} from "./value.js";
import type { Q } from "./value.js";
import { UNIT_AGG, isDimensionlessUnit } from "./payload.js";
import { dimText } from "../unitlib/api.js";

type Method = (args: readonly Value[], ctx: PrimitiveContext) => Value | undefined;

function binary(word: GenericWord, body: (a: Q, b: Q, ctx: PrimitiveContext) => Value): Method {
  return (args, ctx) => {
    const ops = readOperands(args);
    if (ops === undefined) return undefined;
    const [a, b] = ops as [Q, Q];
    ctx.charge(1 + a.terms.length + b.terms.length);
    rejectAffine(word, a, b);
    return body(a, b, ctx);
  };
}

function unary(word: GenericWord, body: (a: Q, ctx: PrimitiveContext) => Value): Method {
  return (args, ctx) => {
    const ops = readOperands(args);
    if (ops === undefined) return undefined;
    const [a] = ops as [Q];
    ctx.charge(1 + a.terms.length);
    rejectAffine(word, a);
    return body(a, ctx);
  };
}

/** `+` and `-`. */
function additive(word: "+" | "-"): Method {
  return binary(word, (a, b, ctx) => {
    requireNoBareAngle(word, a, b);
    requireSameDim(word, a, b);
    const bv = convertValue(b.value, b, a, ctx);
    return makeResult(ctx.generic(word, [a.value, bv]), a.terms, ctx);
  });
}

const multiply = binary("*", (a, b, ctx) =>
  makeResult(ctx.generic("*", [a.value, b.value]), combine(a.terms, b.terms, 1), ctx),
);

const divide = binary("/", (a, b, ctx) => {
  const terms = combine(a.terms, b.terms, -1);
  return makeResult(exactDiv(a.value, b.value, ctx), terms, ctx);
});

/** The exponent of `pow` as a bigint, or an error: an `int`, or a `rat` of denominator 1 (a literal). */
function exponentOf(v: Value): bigint {
  if (v.tag === "int") return BigInt(v.v);
  if (v.tag === "ext" && v.kind === "rat") {
    const p = v.v as { n: bigint; d: bigint };
    if (p.d === 1n) return p.n;
  }
  const actual = v.tag === "ext" ? v.kind : v.tag;
  throw new ForgeError({
    code: "E_TYPE",
    message: `pow: the exponent of a quantity must be an integer, got ${actual}`,
    detail: { expected: "int", actual, word: "pow", param: 1 },
  });
}

const pow: Method = (args, ctx) => {
  const ops = readOperands(args);
  if (ops === undefined) return undefined;
  const [a, e] = ops as [Q, Q];
  ctx.charge(1 + a.terms.length);
  rejectAffine("pow", a);
  const k = exponentOf(e.orig);
  const units = scaleTerms(a.terms, k > 1000n ? 1000 : k < -1000n ? -1000 : Number(k)); // E_LIMIT_VALUE past 16
  const n = k < 0n ? -k : k;
  chargeBits(ctx, 1, Number(n > 4096n ? 4096n : n));
  if (a.value.tag === "num") {
    // zero to a negative power is a division by zero (`E_DIV_ZERO`), not the float word's `E_RANGE`
    const value =
      k < 0n && a.value.v === 0
        ? exactDiv(int(1), a.value, ctx)
        : ctx.generic("fpow", [a.value, num(Number(k))]);
    return makeResult(value, units, ctx);
  }
  const raised = ctx.generic("pow", [a.value, int(n)]);
  return makeResult(k < 0n ? exactDiv(int(1), raised, ctx) : raised, units, ctx);
};

const neg = unary("neg", (a, ctx) => makeResult(ctx.generic("neg", [a.value]), a.terms, ctx));

const abs = unary("abs", (a, ctx) => makeResult(ctx.generic("abs", [a.value]), a.terms, ctx));

const sqrt = unary("sqrt", (a, ctx) => {
  if (a.terms.some((t) => t.exp % 2 !== 0)) {
    const odd = a.terms.find((t) => t.exp % 2 !== 0);
    throw new ForgeError({
      code: "E_RANGE",
      message: `sqrt of a quantity needs even exponents, but '${odd?.sym}' has ${odd?.exp}`,
      detail: { reason: "odd exponent", unit: a.unitText },
    });
  }
  const value = ctx.generic("sqrt", [exactLift(a.value)]);
  return makeResult(
    value,
    a.terms.map((t) => ({ sym: t.sym, exp: t.exp / 2, r: t.r })),
    ctx,
  );
});

/** Compares `a` and `b` (equal dimensions) in the unit of `a`: -1, 0 or 1. */
function order(word: GenericWord, a: Q, b: Q, ctx: PrimitiveContext): Value {
  requireNoBareAngle(word, a, b);
  requireSameDim(word, a, b);
  if (isComplex(a.value) || isComplex(b.value)) throw complexError(word);
  return ctx.generic("compare", [a.value, convertValue(b.value, b, a, ctx)]);
}

const compare = binary("compare", (a, b, ctx) => order("compare", a, b, ctx));

function pick(word: "min" | "max"): Method {
  return binary(word, (a, b, ctx) => {
    const c = order(word, b, a, ctx);
    const cv = c.tag === "int" ? BigInt(c.v) : 0n;
    return (word === "min" ? cv < 0n : cv > 0n) ? b.orig : a.orig;
  });
}

/** Whether a quantity is in one angle unit: rad (with a prefix), deg, grad, turn, arcmin or arcsec. */
function isAngle(q: Q): boolean {
  const t = q.terms[0];
  if (q.terms.length !== 1 || t === undefined || t.exp !== 1 || !isDimensionlessUnit(t))
    return false;
  return ["deg", "grad", "turn", "arcmin", "arcsec"].includes(t.sym) || t.sym.endsWith("rad");
}

/** `E_UNITS`: a plain number beside an angle quantity has no unit (MATH.md section 6.2, Gate M3). */
function requireNoBareAngle(word: string, a: Q, b: Q): void {
  const bare = (q: Q): boolean => q.terms.length === 0;
  if ((isAngle(a) && bare(b)) || (bare(a) && isAngle(b))) {
    throw new ForgeError({
      code: "E_UNITS",
      message:
        `${word}: a plain number beside an angle quantity has no unit; write it as a quantity, ` +
        "e.g. 1[rad] or 1[deg]",
      detail: {
        dimension: { left: dimText(a.dim), right: dimText(b.dim) },
        word,
        reason: "bare number beside an angle",
      },
    });
  }
}

/** `sin` of `k` times 30 degrees as `[numerator, denominator]`, or `undefined` when it is irrational. */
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

/** The value as an exact fraction, or `undefined` for a `num` or a complex value. */
function fractionOf(v: Value): { n: bigint; d: bigint } | undefined {
  if (v.tag === "int") return { n: BigInt(v.v), d: 1n };
  if (v.tag === "ext" && v.kind === "rat") return v.v as { n: bigint; d: bigint };
  return undefined;
}

const fractionText = (f: { n: bigint; d: bigint }): string =>
  f.d === 1n ? String(f.n) : `${f.n}/${f.d}`;

/**
 * The exact `sin`, `cos` or `tan` of an angle quantity of an exact value, where the angle is a multiple of 30 degrees
 * (45 for `tan`), or 0 in any unit; `undefined` elsewhere. The logic of the `rat` kind in degree mode (a pack imports
 * no other pack's source, so it is repeated here).
 */
function exactTrig(word: "sin" | "cos" | "tan", a: Q, ctx: PrimitiveContext): Value | undefined {
  const f = fractionOf(a.value);
  if (f === undefined) return undefined;
  if (f.n === 0n) return int(word === "cos" ? 1 : 0);
  if (a.pi !== 1) return undefined; // radians: only 0 is exact
  // degrees = value * factor * 180, the fraction p / q
  const p = f.n * a.factor.n * 180n;
  const q = f.d * a.factor.d;
  const multipleOf = (unit: bigint): bigint | undefined =>
    p % (unit * q) === 0n ? p / (unit * q) : undefined;
  if (word === "tan") {
    const k = multipleOf(45n);
    if (k === undefined) return undefined;
    const r = mod(k, 4n);
    if (r === 2) {
      const what = `${fractionText(f)}[${a.unitText}]`;
      throw new ForgeError({
        code: "E_RANGE",
        message: `tan of ${what}: the tangent is undefined at an odd multiple of 90 degrees`,
        detail: { reason: "domain", word: "tan", value: what },
      });
    }
    return int(r === 0 ? 0 : r === 1 ? 1 : -1);
  }
  const k = multipleOf(30n);
  if (k === undefined) return undefined;
  const s = SIN_30K[mod(word === "sin" ? k : k + 3n, 12n)];
  return s === undefined ? undefined : fromRat({ n: s[0], d: s[1] }, ctx);
}

function trig(word: "sin" | "cos" | "tan"): Method {
  return unary(word, (a, ctx) => {
    if (!sameDim(a, UNIT_AGG)) throw unitsError(word, a, UNIT_AGG);
    if (isAngle(a)) {
      const exact = exactTrig(word, a, ctx);
      if (exact !== undefined) return exact;
      const f = fractionOf(a.value);
      if (f !== undefined && ctx.option("math.mode") !== "approx") {
        const what = `${fractionText(f)}[${a.unitText}]`;
        throw new ForgeError({
          code: "E_RANGE",
          message:
            `${word} of ${what} has no exact result: use math:>num to approximate it, set the ` +
            'option "Exact or approximate" (math.mode) to approx, or use the symbolic pack to keep it symbolic',
          detail: { reason: "no exact result", word, value: what },
        });
      }
    }
    const radians = toNumValue(convertValue(a.value, a, UNIT_AGG, ctx), ctx);
    return ctx.generic(word, [radians]);
  });
}

const atan2 = binary("atan2", (a, b, ctx) => {
  requireSameDim("atan2", a, b);
  if (isComplex(a.value) || isComplex(b.value)) throw complexError("atan2");
  const y = exactLift(a.value);
  const x = exactLift(convertValue(b.value, b, a, ctx));
  const r = ctx.generic("atan2", [y, x]);
  // two floats reach the core word, which is always in radians; with a fraction the `rat` kind has used the option
  const core = y.tag === "num" && x.tag === "num";
  const half = halfTurn(ctx);
  return core && r.tag === "num" && half !== undefined ? num((r.v * half) / Math.PI) : r;
});

const methods: Partial<Record<GenericWord, Method>> = {
  "+": additive("+"),
  "-": additive("-"),
  "*": multiply,
  "/": divide,
  pow,
  neg,
  abs,
  sqrt,
  min: pick("min"),
  max: pick("max"),
  compare,
  sin: trig("sin"),
  cos: trig("cos"),
  tan: trig("tan"),
  atan2,
};

/** The methods of the `qty` kind. */
export const qtyMethods: ExtMethods = Object.freeze(methods);
