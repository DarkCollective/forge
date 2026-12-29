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
 * What the methods of `rat` share: reading an operand (an `int`, a `num` or a `rat`) and building a result with the
 * demotion rule (MATH.md section 5.4: a result with `d = 1` is an `int`), the correctly rounded conversion to a `num`,
 * the exact comparison of a fraction with a `num`, and the charge of a bigint operation (MATH.md section 4.3).
 */
import { ext, int } from "@forge/lang";
import type { PrimitiveContext, Value } from "@forge/lang";
import { bitLength, fractionToNumber, normalise } from "../../kernel/bigint.js";
import type { Fraction } from "../../kernel/bigint.js";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { checkPart, ratPayload } from "./payload.js";
import type { RatPayload } from "./payload.js";

/** An exact operand: an `int` as `n/1`, or a `rat` (maybe a non-demoted one with `d = 1`). */
export interface ExactOperand {
  readonly kind: "exact";
  readonly f: Fraction;
}
/** A plain `num` operand: finite by the language's rule. */
export interface NumOperand {
  readonly kind: "num";
  readonly x: number;
}
export type Operand = ExactOperand | NumOperand;

/**
 * The operands of a method call, or `undefined` when the method must decline: the decline rule of MATH.md section 5.3
 * (a higher or unranked kind), or an operand that is neither a number nor a `rat` (a `str`, a `list`, an `ext` of a
 * kind this kind does not know how to lift).
 */
export function readOperands(args: readonly Value[]): Operand[] | undefined {
  if (declineAbove(RANK.rat, args)) return undefined;
  const out: Operand[] = [];
  for (const a of args) {
    if (a.tag === "int") out.push({ kind: "exact", f: { n: BigInt(a.v), d: 1n } });
    else if (a.tag === "num") out.push({ kind: "num", x: a.v });
    else if (a.tag === "ext" && a.kind === "rat") {
      const p = a.v as RatPayload;
      out.push({ kind: "exact", f: { n: p.n, d: p.d } });
    } else return undefined;
  }
  return out;
}

/** The size in bits of the larger part of a fraction; what the charge of an operation on it is based on. */
export const fractionBits = (f: Fraction): number => Math.max(bitLength(f.n), bitLength(f.d));

/** The charge of `ops` bigint operations on numbers of `bits` bits: `1 + ceil(bits / 64)` each (MATH.md section 4.3). */
export function chargeOps(ctx: PrimitiveContext, ops: number, bits: number): void {
  ctx.charge(ops * (1 + Math.ceil(bits / 64)));
}

/**
 * The result `n/d`, already in lowest terms with `d >= 1`, demoted: an `int` when `d = 1`, else a `rat`. Each part is
 * limited to `maxIntBits` bits (`E_LIMIT_VALUE`).
 */
export function fractionValue(f: Fraction, ctx: PrimitiveContext): Value {
  const max = ctx.limits.maxIntBits;
  if (f.d === 1n) return int(f.n, max);
  return ext("rat", ratPayload(checkPart(f.n, max), checkPart(f.d, max)));
}

/** `n/d` not necessarily in lowest terms (a zero `d` is `E_DIV_ZERO`), reduced, limited and demoted. */
export function reducedValue(n: bigint, d: bigint, ctx: PrimitiveContext): Value {
  return fractionValue(normalise(n, d), ctx);
}

/** An `int` result from a bigint. */
export function intValue(n: bigint, ctx: PrimitiveContext): Value {
  return int(n, ctx.limits.maxIntBits);
}

/** The nearest `num` to a fraction, charged; a fraction beyond the largest double is `E_RANGE` ("overflow"). */
export function toNum(f: Fraction, ctx: PrimitiveContext): number {
  chargeOps(ctx, 2, fractionBits(f));
  return fractionToNumber(f.n, f.d);
}

/** The exact value of a finite double as a fraction (not reduced: `d` is a power of two). */
export function numToFraction(x: number): Fraction {
  if (x === 0) return { n: 0n, d: 1n };
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(x));
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const biased = (hi >>> 20) & 0x7ff;
  let mantissa = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let exp2: number;
  if (biased === 0) {
    exp2 = -1074; // subnormal: no hidden bit
  } else {
    mantissa |= 1n << 52n;
    exp2 = biased - 1075;
  }
  const n = x < 0 ? -mantissa : mantissa;
  return exp2 >= 0 ? { n: n << BigInt(exp2), d: 1n } : { n, d: 1n << BigInt(-exp2) };
}

/** Compares two fractions (any sign of `n`, `d >= 1`) exactly, by cross multiplication. */
export function compareFractions(a: Fraction, b: Fraction): -1 | 0 | 1 {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
}

/** Compares two operands exactly; a `num` is compared by its exact value, never by converting the fraction. */
export function compareOperands(a: Operand, b: Operand, ctx: PrimitiveContext): -1 | 0 | 1 {
  const fa = a.kind === "exact" ? a.f : numToFraction(a.x);
  const fb = b.kind === "exact" ? b.f : numToFraction(b.x);
  chargeOps(ctx, 2, fractionBits(fa) + fractionBits(fb));
  return compareFractions(fa, fb);
}
