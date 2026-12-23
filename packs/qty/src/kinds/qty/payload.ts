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
 * The payload of the `qty` kind (MATH.md sections 5.1 and 6.2) and its text form.
 *
 * A quantity is `{ value, terms, ... }`: `value` is an `int`, `num`, `rat` or `cplx` (MD13) and always demoted (a `rat`
 * with denominator 1 is an `int`, a `cplx` with a zero imaginary part is its real part), and `terms` is the unit as an
 * exponent record of unit symbols: equal symbols merged, no zero exponent, sorted by code point (D30). Each term
 * carries the resolution of its symbol (dimension, exact factor, power of pi, offset) from the library the quantity was
 * made with, so arithmetic needs no library and a quantity made with a custom unit works on its own. The dimension, the
 * factor, the power of pi and the offset of the whole record are cached (`aggregate`), and so is the unit text and the
 * byte size, so `equals`, `toText` and `sizeOf` do not walk anything.
 *
 * Text form (also `fromText`, the literal `qty"..."` and a pipeline parameter): the value, then the unit in square
 * brackets, no space: `2[m]`, `1/3[m/s^2]`, `-9.81[m/s^2]`, `(3+4i)[ohm]`, `2[1]`. The value is an integer, a fraction
 * `n/d`, a decimal with a point or an exponent (a `num`), or a complex number in parentheses in the text form of
 * `cplx`. The unit is a unit expression of the unit library (`kinds/unitlib/expr.ts`), resolved against the BASE
 * library; text of a quantity made with another library is written the same way but reads back only if the base
 * library defines its symbols. The canonical text of a unit is the one `termsText` gives (`kg*m/s^2`, `1/s`, `1`), and
 * reading the canonical text gives an equal quantity.
 */
import { DEFAULT_LIMITS, ForgeError, ext, extText, getExtKind, int } from "@forge/lang";
import type { Value } from "@forge/lang";
import { ONE, ZERO, bits, mul, pow } from "../../kernel/rational.js";
import type { Rat } from "../../kernel/rational.js";
import { baseLibrary } from "../../prims/unitlib.js";
import { dimText, resolveTerms } from "../unitlib/api.js";
import { isAtom, readExpr, termsText } from "../unitlib/expr.js";
import { trimBounds } from "./shape.js";
import {
  MAX_DIM_EXPONENT,
  MAX_EXPONENT,
  MAX_FACTOR_BITS,
  MAX_LINE,
  MAX_TERMS,
  MAX_TEXT,
} from "../unitlib/limits.js";
import { sameResolved } from "../unitlib/resolve.js";
import { DIM_SYMBOLS, cmp } from "../unitlib/types.js";
import type { Resolved, Term, UnitlibPayload } from "../unitlib/types.js";

/** One symbol of the unit with its exponent and its resolution at exponent 1 (a prefix included, `km` is one symbol). */
export interface QTerm {
  readonly sym: string;
  readonly exp: number;
  readonly r: Resolved;
}

/** The unit as a whole worked out to the coherent SI unit: `coherent = value * factor * pi^pi + offset`. */
export interface Agg {
  readonly dim: readonly number[];
  readonly factor: Rat;
  readonly pi: number;
  readonly offset: Rat;
}

export interface QtyPayload extends Agg {
  readonly value: Value;
  readonly terms: readonly QTerm[];
  /** The canonical text of the unit (`kg*m/s^2`, `1`). */
  readonly unitText: string;
  readonly bytes: number;
}

const ZERO_DIM: readonly number[] = Object.freeze(DIM_SYMBOLS.map(() => 0));

/** The aggregate of no unit: a plain number. */
export const UNIT_AGG: Agg = Object.freeze({ dim: ZERO_DIM, factor: ONE, pi: 0, offset: ZERO });

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

export const coerce = (
  message: string,
  offset: number,
  extra?: Record<string, unknown>,
): ForgeError =>
  new ForgeError({ code: "E_COERCE", message, detail: { offset, kind: "qty", ...extra } });

export const limit = (what: string, max: number, value: number): ForgeError =>
  new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `a quantity with ${what} of ${value} exceeds the limit of ${max}`,
    detail: { limit: max, value, what },
  });

export const typeError = (message: string, extra: Record<string, unknown>): ForgeError =>
  new ForgeError({ code: "E_TYPE", message, detail: extra });

// ---------------------------------------------------------------------------------------------
// The unit record
// ---------------------------------------------------------------------------------------------

/** The unit of a quantity written as terms: dimension, factor, power of pi and offset, with the limits of a unit. */
export function aggregate(terms: readonly QTerm[]): Agg {
  if (terms.length === 0) return UNIT_AGG;
  const dim = ZERO_DIM.map(() => 0);
  let factor: Rat = ONE;
  let pi = 0;
  for (const t of terms) {
    const span = bits(t.r.factor) * Math.abs(t.exp);
    if (span > MAX_FACTOR_BITS) throw limit("factor bits", MAX_FACTOR_BITS, span);
    factor = mul(factor, pow(t.r.factor, t.exp));
    if (bits(factor) > MAX_FACTOR_BITS) throw limit("factor bits", MAX_FACTOR_BITS, bits(factor));
    for (let i = 0; i < dim.length; i++)
      dim[i] = (dim[i] as number) + t.exp * (t.r.dim[i] as number);
    pi += t.exp * t.r.pi;
  }
  for (const x of [...dim, pi]) {
    if (Math.abs(x) > MAX_DIM_EXPONENT)
      throw limit("a dimension exponent", MAX_DIM_EXPONENT, Math.abs(x));
  }
  const first = terms[0] as QTerm;
  const offset = terms.length === 1 && first.exp === 1 ? first.r.offset : ZERO;
  return { dim, factor, pi, offset };
}

/** Whether a symbol is a unit by itself with no dimension (rad, sr, deg, a user's `dozen = 12[1]`). */
export const isDimensionlessUnit = (t: QTerm): boolean => t.r.dim.every((x) => x === 0);

/**
 * The record `a + sign * b` (the unit of a product for 1, of a quotient for -1): exponents added, a zero exponent
 * dropped, sorted by code point. The same symbol resolved differently in the two (two libraries that disagree) is
 * `E_RANGE`, reason `conflict`. More than `MAX_TERMS` symbols or an exponent past `MAX_EXPONENT` is `E_LIMIT_VALUE`.
 */
export function combine(a: readonly QTerm[], b: readonly QTerm[], sign: 1 | -1): QTerm[] {
  const out = new Map<string, QTerm>();
  for (const t of a) out.set(t.sym, t);
  for (const t of b) {
    const prev = out.get(t.sym);
    if (prev !== undefined && !sameResolved(prev.r, t.r)) {
      throw new ForgeError({
        code: "E_RANGE",
        message: `the unit '${t.sym}' means different things in the two quantities`,
        detail: { reason: "conflict", symbol: t.sym },
      });
    }
    const exp = (prev?.exp ?? 0) + sign * t.exp;
    if (Math.abs(exp) > MAX_EXPONENT) throw limit("an exponent", MAX_EXPONENT, Math.abs(exp));
    if (exp === 0) out.delete(t.sym);
    else out.set(t.sym, { sym: t.sym, exp, r: prev?.r ?? t.r });
  }
  if (out.size > MAX_TERMS) throw limit("different symbols in a unit", MAX_TERMS, out.size);
  return [...out.values()].sort((x, y) => cmp(x.sym, y.sym));
}

/** The record with every exponent multiplied by `k` (`E_LIMIT_VALUE` past `MAX_EXPONENT`). */
export function scaleTerms(a: readonly QTerm[], k: number): QTerm[] {
  if (k === 0) return [];
  return a.map((t) => {
    if (Math.abs(t.exp * k) > MAX_EXPONENT)
      throw limit("an exponent", MAX_EXPONENT, Math.abs(t.exp * k));
    return { sym: t.sym, exp: t.exp * k, r: t.r };
  });
}

/** The terms of a resolved expression: each symbol resolved alone against `lib`. */
export function termsOf(lib: UnitlibPayload, terms: readonly Term[]): QTerm[] {
  const atom = terms.find((t) => isAtom(t.sym));
  if (atom !== undefined) {
    throw new ForgeError({
      code: "E_RANGE",
      message: `'${atom.sym}' is an atom of a unit library definition, not a unit of a quantity`,
      detail: { reason: "atom", symbol: atom.sym },
    });
  }
  return terms.map((t) => ({
    sym: t.sym,
    exp: t.exp,
    r: resolveTerms(lib, [{ sym: t.sym, exp: 1 }]),
  }));
}

// ---------------------------------------------------------------------------------------------
// Building a payload
// ---------------------------------------------------------------------------------------------

function valueBytes(v: Value): number {
  if (v.tag === "num") return 16;
  if (v.tag === "int") return 16 + Math.ceil(BigInt(v.v).toString(16).length / 2);
  if (v.tag === "ext") return 16 + (getExtKind(v.kind)?.sizeOf(v.v) ?? 0);
  return 16;
}

/** The payload of a value (already demoted and of a number kind) and a unit record (already canonical). */
export function makePayload(value: Value, terms: readonly QTerm[]): QtyPayload {
  const agg = aggregate(terms);
  const unitText = termsText(terms);
  let bytes = 96 + valueBytes(value) + 2 * unitText.length;
  for (const t of terms) bytes += 80 + 2 * t.sym.length + Math.ceil(bits(t.r.factor) / 4);
  bytes += Math.ceil(bits(agg.factor) / 4);
  return Object.freeze({ value, terms: Object.freeze([...terms]), ...agg, unitText, bytes });
}

/** The same quantity with another value (same unit, so no new resolution). */
export function withValue(p: QtyPayload, value: Value): QtyPayload {
  return makePayload(value, p.terms);
}

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

const kindOf = (name: string): NonNullable<ReturnType<typeof getExtKind>> => {
  const k = getExtKind(name);
  if (k === undefined) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: `the '${name}' kind is not registered: the qty pack needs the math pack`,
      detail: { kind: name },
    });
  }
  return k;
};

/** The kind `rat` of the math pack (loaded before this pack, which requires it). */
export const ratKind = (): ReturnType<typeof kindOf> => kindOf("rat");

/** The value a payload of the `rat` kind would be, demoted (`d = 1` is an `int`). The shape is the one of MATH.md 5.1. */
export function ratValue(
  n: bigint,
  d: bigint,
  maxIntBits: number = DEFAULT_LIMITS.maxIntBits,
): Value {
  if (d === 1n) return int(n, maxIntBits);
  const k = ratKind();
  return ext("rat", (k.fromText as (t: string) => unknown)(`${n}/${d}`));
}

/** `x` with a `rat` of denominator 1 as an `int` and a `cplx` with a zero imaginary part as its real part. */
export function demote(v: Value): Value {
  if (v.tag !== "ext") return v;
  if (v.kind === "rat") {
    const p = v.v as { n: bigint; d: bigint };
    return p.d === 1n ? int(p.n) : v;
  }
  if (v.kind === "cplx") {
    const p = v.v as { re: Value; im: Value };
    const im = p.im;
    const zero = im.tag === "int" ? BigInt(im.v) === 0n : im.tag === "num" && Object.is(im.v, 0);
    return zero ? p.re : v;
  }
  return v;
}

/** Whether a value is of a kind a quantity may hold: `int`, `num`, `rat` or `cplx` (MD13). */
export const isNumberValue = (v: Value): boolean =>
  v.tag === "int" ||
  v.tag === "num" ||
  (v.tag === "ext" && (v.kind === "rat" || v.kind === "cplx"));

// ---------------------------------------------------------------------------------------------
// Text out
// ---------------------------------------------------------------------------------------------

function valueText(v: Value): string {
  if (v.tag === "int") return String(v.v);
  if (v.tag === "num") {
    const body = String(Math.abs(v.v));
    const neg = v.v < 0 || Object.is(v.v, -0);
    return (neg ? "-" : "") + (/[.eE]/.test(body) ? body : `${body}.0`);
  }
  if (v.tag === "ext") {
    const t = extText(v.kind, v.v);
    return v.kind === "cplx" ? `(${t})` : t;
  }
  return "";
}

/** The text of the payload, at most `max` code units, a cut text ending in `...`. */
export function qtyText(p: QtyPayload, max: number): string {
  const t = `${valueText(p.value)}[${p.unitText}]`;
  if (t.length <= max) return t;
  return max <= 3 ? t.slice(0, Math.max(0, max)) : `${t.slice(0, max - 3)}...`;
}

// ---------------------------------------------------------------------------------------------
// Text in
// ---------------------------------------------------------------------------------------------

const NUMBER = /-?[0-9]+(?:\/[0-9]+|(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/y;
const SYMBOL_TOKEN = /[\p{L}][\p{L}0-9_]*/gu;

/** The offset (in `text`) of the first unit symbol `sym` in `text[from..to)`, or `from`. */
function symbolOffset(text: string, from: number, to: number, sym: string): number {
  const part = text.slice(from, to);
  if (sym.startsWith("@")) return from + Math.max(0, part.indexOf(sym));
  for (const m of part.matchAll(SYMBOL_TOKEN)) if (m[0] === sym) return from + (m.index ?? 0);
  return from;
}

/** Calls a reader of a math kind on `text[start..)` and puts the offset of its `E_COERCE` in terms of the whole text. */
function readWith(kind: string, text: string, start: number): unknown {
  const k = kindOf(kind);
  try {
    return (k.fromText as (t: string) => unknown)(text);
  } catch (e) {
    if (e instanceof ForgeError && e.code === "E_COERCE") {
      const o = (e.detail as { offset?: number } | undefined)?.offset ?? 0;
      throw coerce(e.message, start + o);
    }
    throw e;
  }
}

/** The value at the front of the text: `[end, value]`. */
function readValue(text: string, maxIntBits: number): readonly [number, Value] {
  if (text[0] === "(") {
    const close = text.indexOf(")");
    if (close < 0) throw coerce("a closing ) is expected after the complex number", text.length);
    // The `cplx` kind's `fromText` ignores outer white space; inside a quantity there is none. A NUL in its place is
    // refused by the parser at the same offset as the space was.
    const inner = text.slice(1, close);
    const [a, b] = trimBounds(inner);
    const strict = "\0".repeat(a) + inner.slice(a, b) + "\0".repeat(inner.length - b);
    const payload = readWith("cplx", strict, 1);
    return [close + 1, demote(ext("cplx", payload))];
  }
  NUMBER.lastIndex = 0;
  const m = NUMBER.exec(text);
  if (m === null) {
    throw coerce(
      text.length === 0
        ? "a quantity is a number and a unit in [ ], such as 2[m]"
        : "a number or a ( complex number ) is expected",
      0,
    );
  }
  const token = m[0];
  const end = token.length;
  if (token.includes("/")) {
    const payload = readWith("rat", token, 0);
    return [end, demote(ext("rat", payload))];
  }
  if (/[.eE]/.test(token)) {
    const x = Number(token);
    if (!Number.isFinite(x)) throw coerce("a number is too large", 0);
    return [end, { tag: "num", v: x }];
  }
  const digits = token.replace(/^-?0*/, "");
  if (digits.length > Math.ceil(maxIntBits * 0.30103) + 2) {
    throw new ForgeError({
      code: "E_LIMIT_VALUE",
      message: `integer of more than ${maxIntBits} bits exceeds maxIntBits ${maxIntBits}`,
      detail: { limit: maxIntBits, value: maxIntBits + 1 },
    });
  }
  return [end, int(BigInt(token), maxIntBits)];
}

/**
 * The payload a text names (grammar in the file comment), the unit resolved against `lib` (the base library by
 * default). `E_COERCE` with `detail.offset` at the first character no form allows, an unknown or ambiguous unit symbol
 * included (`detail.reason` and `detail.symbol` say which); `E_LIMIT_VALUE` past a limit; `E_TYPE` for a complex value
 * with an offset unit. The result is not demoted: `qty"2[1]"` is a quantity, and its value is demoted.
 */
export function parseQty(
  text: string,
  lib: UnitlibPayload = baseLibrary(),
  maxIntBits: number = DEFAULT_LIMITS.maxIntBits,
): QtyPayload {
  if (text.length > MAX_TEXT) throw limit("text code units", MAX_TEXT, text.length);
  const [at, value] = readValue(text, maxIntBits);
  if (text[at] !== "[") {
    throw coerce(
      at >= text.length ? "the unit in [ ] is missing" : "unexpected character, a [ is expected",
      at,
    );
  }
  const close = text.indexOf("]", at + 1);
  if (close < 0) throw coerce("a closing ] is expected", text.length);
  if (close - at - 1 > MAX_LINE)
    throw limit("unit expression code units", MAX_LINE, close - at - 1);
  const { terms } = readExpr(text, at + 1, close, false);
  if (close !== text.length - 1) throw coerce("unexpected text after ]", close + 1);
  try {
    resolveTerms(lib, terms);
    const qterms = termsOf(lib, terms);
    return checked(value, qterms);
  } catch (e) {
    if (e instanceof ForgeError && e.code === "E_RANGE") {
      const d = (e.detail ?? {}) as { reason?: string; symbol?: string };
      const sym = d.symbol ?? "";
      throw coerce(e.message, symbolOffset(text, at + 1, close, sym), {
        reason: d.reason,
        symbol: d.symbol,
      });
    }
    throw e;
  }
}

/** The payload of a value and a unit, refusing a `cplx` value with an offset unit (`E_TYPE`, MD13). */
export function checked(value: Value, terms: readonly QTerm[]): QtyPayload {
  const p = makePayload(value, terms);
  if (p.offset.n !== 0n && value.tag === "ext" && value.kind === "cplx") {
    throw typeError(`a complex value cannot have the offset unit '${p.unitText}'`, {
      reason: "affine",
      unit: p.unitText,
    });
  }
  return p;
}

/** The dimension of a payload as text (`L M T^-2`, `1`). */
export const dimensionText = (a: Agg): string => dimText(a.dim);

/** Whether two payloads are equal: the same value (kind and number), and the same unit (symbols, exponents, meaning). */
export function qtyEquals(a: QtyPayload, b: QtyPayload): boolean {
  if (a === b) return true;
  if (a.unitText !== b.unitText || a.pi !== b.pi) return false;
  if (a.factor.n !== b.factor.n || a.factor.d !== b.factor.d) return false;
  if (a.offset.n !== b.offset.n || a.offset.d !== b.offset.d) return false;
  const x = a.value;
  const y = b.value;
  if (x.tag !== y.tag) return false;
  if (x.tag === "int") return BigInt(x.v) === BigInt((y as typeof x).v);
  if (x.tag === "num") return x.v === (y as typeof x).v;
  if (x.tag === "ext") {
    const k = (y as typeof x).kind;
    return x.kind === k && (getExtKind(k)?.equals(x.v, (y as typeof x).v) ?? false);
  }
  return false;
}
