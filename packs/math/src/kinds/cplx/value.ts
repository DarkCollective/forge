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
 * What the `cplx` methods and the rat edits share: building a result with the demotion rule, reading an operand as a
 * pair of parts (lifting an `int`, `rat` or `num`, MATH.md section 5.4), making the parts one family (section 5.5), and
 * turning a pair of doubles into a result.
 *
 * Demotion (decided here, MATH.md section 5.4 and MD8): a result whose imaginary part is an exact zero or a `num` `+0`
 * is its real part; a `num` `-0` imaginary part is kept, because `-0` puts a result on the lower side of a branch cut.
 * Lifting a real `x` gives the imaginary part `+0` (exact for an exact `x`), so demotion and lifting are inverses and
 * nothing is lost.
 */
import { ext, int, num } from "@forge/lang";
import type { PrimitiveContext, Value } from "@forge/lang";
import type { Fraction } from "../../kernel/bigint.js";
import { RANK, declineAbove } from "@forge/packs/kernel";
import type { RatPayload } from "../rat/payload.js";
import { fractionBits, fractionValue, toNum } from "../rat/value.js";
import { cplxPayload, isPlusZero } from "./payload.js";
import type { CplxPayload } from "./payload.js";

/** A pair of parts of one family (both exact, or both `num`). */
export interface Z {
  readonly re: Value;
  readonly im: Value;
}

/** An operand as a pair of parts, and whether it was a `cplx` (a real operand's imaginary part is not computed with). */
export interface Operand extends Z {
  readonly isCplx: boolean;
}

/** The `cplx` value of two parts that satisfy the payload invariants, demoted. */
export function result(re: Value, im: Value): Value {
  if (isPlusZero(im)) return re;
  return ext("cplx", cplxPayload(re, im));
}

/** The `cplx` value of a payload exactly as it is (no demotion): what `fromText` and the literal give. */
export const keep = (p: CplxPayload): Value => ext("cplx", p);

/** The exact fraction of an `int` or `rat` part. */
export function fractionOf(v: Value): Fraction {
  if (v.tag === "int") return { n: BigInt(v.v), d: 1n };
  const p = v.v as RatPayload;
  return { n: p.n, d: p.d };
}

/** A part that is an `int` or a `rat` with `d = 1`, as the exact family wants it. */
function exactPart(v: Value, ctx: PrimitiveContext): Value {
  if (v.tag === "int") return v;
  return fractionValue(fractionOf(v), ctx);
}

/**
 * The operands of a method as pairs of parts, or `undefined` to decline: the decline rule (MATH.md section 5.3), or a
 * value that is not a number of a kind this kind knows how to lift.
 */
export function readOperands(args: readonly Value[], ctx: PrimitiveContext): Operand[] | undefined {
  if (declineAbove(RANK.cplx, args)) return undefined;
  const out: Operand[] = [];
  for (const a of args) {
    if (a.tag === "int") out.push({ re: a, im: int(0), isCplx: false });
    else if (a.tag === "num") out.push({ re: a, im: num(0), isCplx: false });
    else if (a.tag === "ext" && a.kind === "rat") {
      out.push({ re: exactPart(a, ctx), im: int(0), isCplx: false });
    } else if (a.tag === "ext" && a.kind === "cplx") {
      const p = a.v as CplxPayload;
      out.push({ re: p.re, im: p.im, isCplx: true });
    } else return undefined;
  }
  return out;
}

/** A part as a double (an `int` or `rat` is converted with correct rounding, `E_RANGE` past the largest double). */
export function partToNumber(v: Value, ctx: PrimitiveContext): number {
  if (v.tag === "num") return v.v;
  return toNum(fractionOf(v), ctx);
}

/** The operand with both parts as `num`. */
export function toNumFamily<T extends Z>(z: T, ctx: PrimitiveContext): T {
  if (z.re.tag === "num" && z.im.tag === "num") return z;
  return { ...z, re: num(partToNumber(z.re, ctx)), im: num(partToNumber(z.im, ctx)) };
}

/** Whether a pair is of the `num` family. */
export const isNumFamily = (z: Z): boolean => z.re.tag === "num";

/** Two operands of one family: both become `num` when either is. */
export function sameFamily(a: Operand, b: Operand, ctx: PrimitiveContext): [Operand, Operand] {
  if (isNumFamily(a) === isNumFamily(b)) return [a, b];
  return [toNumFamily(a, ctx), toNumFamily(b, ctx)];
}

/** Whether both parts of an operand are zero. */
export function isZero(z: Z): boolean {
  const zero = (v: Value): boolean => (v.tag === "num" ? v.v === 0 : fractionOf(v).n === 0n);
  return zero(z.re) && zero(z.im);
}

/** The result of a function on doubles: both parts `num` (a non-finite part is `E_RANGE`), demoted. */
export function fromDoubles(re: number, im: number): Value {
  return result(num(re), num(im));
}

/** The charge of an exact operation on a pair of fractions. */
export const pairBits = (a: Fraction, b: Fraction): number => fractionBits(a) + fractionBits(b);
