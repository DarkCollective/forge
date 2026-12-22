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
 *    power); every exponent of the unit is multiplied by it.
 *  - `neg`, `abs`: of the value, the unit kept. `sqrt`: of the value (an exact value follows `math.mode`), the exponents
 *    halved, an odd one is `E_RANGE`.
 *  - `min`, `max`, `compare`: equal dimensions; a complex value has no order (`E_TYPE`); `min` and `max` return the
 *    operand they pick as it was (ties go to the first).
 *  - `sin`, `cos`, `tan`: of a dimensionless quantity, read as radians (an angle unit is converted first: a `num`,
 *    whatever `math.angle` and `math.mode` say, MD19); a dimension is `E_UNITS` against 1. `atan2`: two quantities of
 *    one dimension, a plain number whose unit follows `math.angle` as for `rat` (an `int` value is read as a fraction).
 *  - An offset unit (degC, degF) in any operand is `E_TYPE` in every method; `qty:convert` is the way out.
 *  - Everything else (`fpow`, `floor`, `ln`, ...) has no method here: the dispatcher raises `E_TYPE`.
 */
import { ForgeError, int } from "@forge/lang";
import type { ExtMethods, GenericWord, PrimitiveContext, Value } from "@forge/lang";
import { combine, scaleTerms } from "./payload.js";
import {
  chargeBits,
  complexError,
  convertValue,
  exactDiv,
  exactLift,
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
import { UNIT_AGG } from "./payload.js";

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

function trig(word: "sin" | "cos" | "tan"): Method {
  return unary(word, (a, ctx) => {
    if (!sameDim(a, UNIT_AGG)) throw unitsError(word, a, UNIT_AGG);
    const radians = toNumValue(convertValue(a.value, a, UNIT_AGG, ctx), ctx);
    return ctx.generic(word, [radians]);
  });
}

const atan2 = binary("atan2", (a, b, ctx) => {
  requireSameDim("atan2", a, b);
  if (isComplex(a.value) || isComplex(b.value)) throw complexError("atan2");
  return ctx.generic("atan2", [exactLift(a.value), exactLift(convertValue(b.value, b, a, ctx))]);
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
