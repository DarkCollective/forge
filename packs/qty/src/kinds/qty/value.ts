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
 * What the methods and words of `qty` share: reading an operand (lifting a plain number or a lower kind to a
 * dimensionless quantity, MATH.md section 5.4), the errors, exact division, converting a value between two units, and
 * building a result with the demotion rule.
 *
 * Demotion (decided here, MATH.md section 6.2): a result with an empty unit record is its value. A result whose
 * dimension is 1 and whose record has no unit that is itself dimensionless (rad, sr, deg, a user's `dozen = 12[1]`) is a
 * pure ratio, `2[m] 3[km] /`: it becomes its value times the exact factor of the record, a plain number. A result in a
 * unit that is itself dimensionless keeps its unit symbol, so `2[rad]` and `90[deg]` stay quantities (the angle rule).
 */
import { ForgeError, ext, num } from "@forge/lang";
import type { PrimitiveContext, Value } from "@forge/lang";
import { div, isOne, sub } from "../../kernel/rational.js";
import type { Rat } from "../../kernel/rational.js";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { dimText } from "../unitlib/api.js";
import { UNIT_AGG, isDimensionlessUnit, makePayload, ratKind, ratValue } from "./payload.js";
import type { Agg, QTerm, QtyPayload } from "./payload.js";

/** An operand read for a method: a quantity, or a plain number or lower-kind value lifted to a dimensionless one. */
export interface Q extends Agg {
  readonly value: Value;
  readonly terms: readonly QTerm[];
  /** The operand as it came, returned by `min` and `max` when it is picked. */
  readonly orig: Value;
  /** The unit text: `1` for a plain number. */
  readonly unitText: string;
}

/** A value as a dimensionless operand. */
export const lifted = (v: Value): Q => ({
  ...UNIT_AGG,
  value: v,
  terms: [],
  orig: v,
  unitText: "1",
});

/** An operand from any value that may be one (a quantity or a number), or `undefined`. */
export function operandOf(a: Value): Q | undefined {
  if (a.tag === "int" || a.tag === "num") return lifted(a);
  if (a.tag === "ext" && (a.kind === "rat" || a.kind === "cplx")) return lifted(a);
  if (a.tag === "ext" && a.kind === "qty") return { ...(a.v as QtyPayload), orig: a };
  return undefined;
}

/**
 * The operands of a method call, or `undefined` to decline: the decline rule (MATH.md section 5.3) or a value that is
 * not a number, a `rat`, a `cplx` or a `qty`.
 */
export function readOperands(args: readonly Value[]): Q[] | undefined {
  if (declineAbove(RANK.qty, args)) return undefined;
  const out: Q[] = [];
  for (const a of args) {
    const q = operandOf(a);
    if (q === undefined) return undefined;
    out.push(q);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

/** The names of the seven base dimensions, in the order of `DIM_SYMBOLS`. */
const BASE_NAMES: readonly string[] = [
  "length",
  "mass",
  "time",
  "electric current",
  "temperature",
  "amount of substance",
  "luminous intensity",
];

/**
 * The dimensions with a name of their own, keyed by the exponents in the order `L M T I Th N J`. Where quantities
 * share a dimension the name gives both (energy and torque, frequency and any other rate).
 */
const NAMED: ReadonlyMap<string, string> = new Map([
  ["0,0,0,0,0,0,0", "a plain number"],
  ["2,0,0,0,0,0,0", "area"],
  ["3,0,0,0,0,0,0", "volume"],
  ["1,0,-1,0,0,0,0", "speed"],
  ["1,0,-2,0,0,0,0", "acceleration"],
  ["1,1,-2,0,0,0,0", "force"],
  ["2,1,-2,0,0,0,0", "energy or torque"],
  ["2,1,-3,0,0,0,0", "power"],
  ["-1,1,-2,0,0,0,0", "pressure"],
  ["0,0,-1,0,0,0,0", "frequency or rate"],
  ["0,0,1,1,0,0,0", "electric charge"],
  ["2,1,-3,-1,0,0,0", "voltage"],
  ["2,1,-3,-2,0,0,0", "electrical resistance"],
]);

/**
 * A dimension as words for an error message: its name, or else the product of the base dimensions,
 * `length^2 * mass * time^-3`. Different dimensions give different words.
 */
function dimName(dim: readonly number[]): string {
  return (
    NAMED.get(dim.join()) ??
    dim.flatMap((e, i) => (e === 0 ? [] : [BASE_NAMES[i] + (e === 1 ? "" : `^${e}`)])).join(" * ")
  );
}

/** `E_UNITS` (MD15): the two dimensions in words in the message, as symbols (`dimText`) in `detail.dimension`. */
export function unitsError(word: string, left: Agg, right: Agg): ForgeError {
  return new ForgeError({
    code: "E_UNITS",
    message: `${word}: the dimensions differ, ${dimName(left.dim)} and ${dimName(right.dim)}`,
    detail: { dimension: { left: dimText(left.dim), right: dimText(right.dim) }, word },
  });
}

/** `E_TYPE`: an offset unit (degC, degF) takes no arithmetic; `qty:convert` is its one use. */
export function affineError(word: string, unit: string): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message: `${word}: '${unit}' is an offset unit; convert it with qty:convert first`,
    detail: { reason: "affine", unit, word },
  });
}

export const sameDim = (a: Agg, b: Agg): boolean => a.dim.every((x, i) => x === b.dim[i]);

export const isAffine = (a: Agg): boolean => a.offset.n !== 0n;

/** Refuses an offset unit in any operand (`E_TYPE`). */
export function rejectAffine(word: string, ...qs: readonly Q[]): void {
  for (const q of qs) if (isAffine(q)) throw affineError(word, q.unitText);
}

/** Refuses operands of different dimensions (`E_UNITS`). */
export function requireSameDim(word: string, a: Q, b: Q): void {
  if (!sameDim(a, b)) throw unitsError(word, a, b);
}

/** `E_TYPE` for a complex value where an order or a real number is needed. */
export function complexError(word: string): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message: `${word}: a complex value has no order`,
    detail: { expected: "number", actual: "cplx", word },
  });
}

export const isComplex = (v: Value): boolean => v.tag === "ext" && v.kind === "cplx";

// ---------------------------------------------------------------------------------------------
// Charging
// ---------------------------------------------------------------------------------------------

/** `ops` operations on numbers of `bits` bits: `1 + ceil(bits / 64)` each (MATH.md section 4.3). */
export const chargeBits = (ctx: PrimitiveContext, ops: number, bits: number): void =>
  ctx.charge(ops * (1 + Math.ceil(bits / 64)));

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

/** A fraction as a value: an `int`, or a `rat`. */
export const fromRat = (r: Rat, ctx: PrimitiveContext): Value =>
  ratValue(r.n, r.d, ctx.limits.maxIntBits);

/** An `int` as a `rat` of denominator 1, so that the `rat` methods (exact quotient, exact root) take it. */
export function exactLift(v: Value): Value {
  if (v.tag !== "int") return v;
  const k = ratKind();
  return ext("rat", (k.fromText as (t: string) => unknown)(String(v.v)));
}

/** The exact quotient `a / b` of two numbers: an `int` pair is a fraction, not core's float division. */
export function exactDiv(a: Value, b: Value, ctx: PrimitiveContext): Value {
  return ctx.generic("/", [a.tag === "int" && b.tag === "int" ? exactLift(a) : a, b]);
}

/** A value as a `num` (correctly rounded); a `rat` or `cplx` goes through the verb `>num`. */
export function toNumValue(v: Value, ctx: PrimitiveContext): Value {
  if (v.tag === "num") return v;
  if (v.tag === "int") return num(Number(BigInt(v.v)));
  return ctx.verb(">num", [v]);
}

/** `pi^k` by repeated multiplication, so it is the same in every engine. */
export function piPower(k: number): number {
  let p = 1;
  for (let i = 0; i < Math.abs(k); i++) p *= Math.PI;
  return k < 0 ? 1 / p : p;
}

/**
 * `x word f` for an exact factor or offset `f` of a unit. A `num` takes the nearest double of `f`: core converts no
 * `int` past 2^53 to meet a float, so such a factor (`Ym`, `ly`) goes through the `rat` kind, correctly rounded as
 * `>num` of a `rat` is.
 */
function withExact(word: "*" | "+", x: Value, f: Rat, ctx: PrimitiveContext): Value {
  let v = fromRat(f, ctx);
  if (x.tag === "num" && v.tag === "int" && !Number.isSafeInteger(Number(v.v))) {
    v = toNumValue(exactLift(v), ctx);
  }
  return ctx.generic(word, [x, v]);
}

// ---------------------------------------------------------------------------------------------
// Converting
// ---------------------------------------------------------------------------------------------

/**
 * The value `v`, given in the unit `from`, in the unit `to` (the dimensions are equal, the caller checked). With
 * `coherent = v * factor * pi^p + offset`, the result is `v * s + t`, `s = from.factor / to.factor` and
 * `t = (from.offset - to.offset) / to.factor`, exact on exact values. A different power of pi (degrees to radians) makes
 * the result a `num` (pi has no exact form).
 */
export function convertValue(v: Value, from: Agg, to: Agg, ctx: PrimitiveContext): Value {
  const k = from.pi - to.pi;
  const s = div(from.factor, to.factor);
  const t = div(sub(from.offset, to.offset), to.factor);
  if (isOne(s) && t.n === 0n && k === 0) return v;
  chargeBits(ctx, 4, Math.max(bitsOf(s), bitsOf(t)));
  let x = v;
  if (!isOne(s)) x = withExact("*", x, s, ctx);
  if (t.n !== 0n) x = withExact("+", x, t, ctx);
  if (k !== 0) x = ctx.generic("*", [toNumValue(x, ctx), num(piPower(k))]);
  return x;
}

const bitsOf = (r: Rat): number => Math.max(r.n.toString(2).length, r.d.toString(2).length);

// ---------------------------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------------------------

/**
 * The result of an operation: the value with its unit record, demoted (see the file comment). The value is already
 * demoted by the kind that made it.
 */
export function makeResult(value: Value, terms: readonly QTerm[], ctx: PrimitiveContext): Value {
  if (terms.length === 0) return value;
  const p = makePayload(value, terms);
  if (p.dim.every((x) => x === 0) && !terms.some(isDimensionlessUnit) && p.offset.n === 0n) {
    // a pure ratio: no pi can be in it (only a dimensionless unit has one)
    return isOne(p.factor) ? value : withExact("*", value, p.factor, ctx);
  }
  return ext("qty", p);
}
