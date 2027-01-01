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
 * The services of the evaluator (`kernel/eval.ts`) over the real math and qty kinds, through `ctx.generic` and `ctx.verb`
 * so that the methods of those kinds decide exactness, demotion, units and the options (`math.mode`, `math.angle`,
 * `math.complex`). A function of an exact number goes to the kind as a `rat` (a plain `int` would reach core, which
 * answers with a float); "no exact result" from the kind means the evaluator keeps the node. Only that one error is
 * caught: a domain error, a unit error, a limit or a nested-call cap passes through untouched.
 *
 * The one thing the services do themselves is `math.angle` for a `num` (MD19): a kind hands a plain float to the core
 * word, which is always in radians, so in `deg` mode the angle a trigonometric function reads is converted before the
 * call and the angle an inverse function returns after it. A `num` then means the same angle as the exact number.
 */
import { ForgeError, ext, getExtKind, int, num } from "@forge/lang";
import type { PrimitiveContext, Value } from "@forge/lang";
import type { EvalServices } from "../../kernel/eval.js";
import type { NumOps } from "../../kernel/canon.js";
import { isFloatQty, numText, qtyPow } from "./leaf.js";

interface Frac {
  readonly n: bigint;
  readonly d: bigint;
}

const TRIG = new Set(["sin", "cos", "tan"]);
const INVERSE = new Set(["asin", "acos", "atan"]);
/** Radians of an angle in degrees, reduced modulo 360 first (as `radiansOf` of the math pack). */
/** Half a turn in the unit of `math.angle`, 180 degrees or 200 gradians; undefined in radians. */
export const halfTurn = (ctx: Pick<PrimitiveContext, "option">): number | undefined => {
  const angle = ctx.option("math.angle");
  return angle === "deg" ? 180 : angle === "grad" ? 200 : undefined;
};

const abs = (x: bigint): bigint => (x < 0n ? -x : x);
const bitsOf = (x: bigint): number => (x === 0n ? 0 : abs(x).toString(2).length);
const ratPayload = (v: Value): Frac => (v as { v: Frac }).v;
const isKind = (v: Value, kind: string): boolean => v.tag === "ext" && v.kind === kind;

function noExact(e: unknown): boolean {
  if (!(e instanceof ForgeError) || e.code !== "E_RANGE") return false;
  return (e.detail as { reason?: unknown } | undefined)?.reason === "no exact result";
}

function needKind(kind: string): never {
  throw new ForgeError({
    code: "E_TYPE",
    message: `the ${kind} kind is not loaded: enable the math pack`,
    detail: { kind },
  });
}

/** The services of one run: a context and the leaf services built over it. */
export function makeServices(ctx: PrimitiveContext, ops: NumOps): EvalServices {
  const maxBits = ctx.limits.maxIntBits;
  const kindText = (kind: string, text: string): Value => {
    const k = getExtKind(kind);
    if (k?.fromText === undefined) return needKind(kind);
    return ext(kind, k.fromText(text));
  };
  const ratOf = (n: bigint, d: bigint): Value => kindText("rat", `${n}/${d}`);
  const fromFraction = (n: bigint, d: bigint): Value => (d === 1n ? int(n, maxBits) : ratOf(n, d));
  /** An exact number as the kind that gives exact answers: an `int` becomes a `rat`. */
  const exactIn = (v: Value): Value => (v.tag === "int" ? ratOf(BigInt(v.v), 1n) : v);
  /** A result of a kind with a `rat` of denominator 1 as an `int`. */
  const demote = (v: Value): Value => {
    if (isKind(v, "rat")) {
      const p = ratPayload(v);
      if (p.d === 1n) return int(p.n, maxBits);
    }
    return v;
  };
  const complexOf = (x: number): Value => kindText("cplx", `${numText(x)}+0.0i`);
  let imag: Value | undefined;
  let zero: Value | undefined;

  const toNum = (v: Value): Value => {
    if (v.tag === "num") return v;
    if (v.tag === "int") {
      const n = BigInt(v.v);
      if (abs(n) < 1n << 53n) return num(Number(n));
      return ctx.verb(">num", [ratOf(n, 1n)]);
    }
    return ctx.verb(">num", [v]);
  };

  /** One call of a function with the exactness rule: `undefined` for "no exact result". */
  const exactCall = (
    word: Parameters<PrimitiveContext["generic"]>[0],
    args: Value[],
  ): Value | undefined => {
    try {
      return demote(ctx.generic(word, args));
    } catch (e) {
      if (noExact(e)) return undefined;
      throw e;
    }
  };

  const half = halfTurn(ctx);
  const angleDeg = half !== undefined;
  // used only where `angleDeg` holds
  const radiansOfDegrees = (x: number): number => ((x % (2 * (half ?? 1))) * Math.PI) / (half ?? 1);
  const degreesOfRadians = (v: Value): Value =>
    v.tag === "num" ? num((v.v * (half ?? 1)) / Math.PI) : v;

  /** The numeric pass on a `num`, with the principal complex branch outside the real domain (always in radians). */
  const numericCall = (name: string, arg: Value & { tag: "num" }, inverseDeg: boolean): Value => {
    const word = name as Parameters<PrimitiveContext["generic"]>[0];
    try {
      const r = ctx.generic(word, [arg]);
      return inverseDeg ? degreesOfRadians(r) : r;
    } catch (e) {
      // a domain error of a real function (sqrt of a negative, ln of a negative, asin beyond 1): the principal branch
      if (
        e instanceof ForgeError &&
        e.code === "E_RANGE" &&
        ["sqrt", "ln", "log10", "log2", "asin", "acos"].includes(name)
      ) {
        return ctx.generic(word, [complexOf(arg.v)]);
      }
      throw e;
    }
  };

  return {
    ops,
    angleDeg,
    imag() {
      imag ??= kindText("cplx", "i");
      return imag;
    },
    piNum: () => num(Math.PI),
    eNum: () => num(Math.E),
    positiveZeros(v) {
      if (v.tag === "num") return Object.is(v.v, -0) ? num(0) : v;
      const p = isKind(v, "cplx") ? ops.parts(v) : undefined;
      if (p === undefined || !p.some((x) => x.tag === "num" && Object.is(x.v, -0))) return v;
      // -0.0 + 0.0 is +0.0, part by part
      zero ??= kindText("cplx", "0.0+0.0i");
      return ctx.generic("+", [v, zero]);
    },
    fraction(v) {
      if (v.tag === "int") return { n: BigInt(v.v), d: 1n };
      if (isKind(v, "rat")) return ratPayload(v);
      return undefined;
    },
    fromFraction,
    toNum,
    isComplex: (v) => isKind(v, "cplx"),
    isExactValue(v) {
      if (v.tag === "int") return true;
      if (v.tag === "num") return false;
      if (isKind(v, "rat")) return true;
      const r = ctx.verb("exact?", [v]);
      return r.tag === "bool" && r.v;
    },
    powValue(base, k) {
      if (base.tag === "num") {
        if (base.v === 0 && k < 0n) {
          throw new ForgeError({
            code: "E_DIV_ZERO",
            message: "0.0 to a negative power",
            detail: { word: "pow" },
          });
        }
        return ctx.generic("fpow", [base, num(Number(k))]);
      }
      if (isKind(base, "cplx")) {
        const raised = ctx.generic("pow", [base, int(abs(k), maxBits)]);
        return k < 0n ? ctx.generic("/", [int(1), raised]) : raised;
      }
      return isFloatQty(base) ? qtyPow(ctx, base, k) : ops.pow(base, k);
    },
    complexPart(name, v) {
      try {
        return demote(ctx.verb(name, [exactIn(v)]));
      } catch (e) {
        if (noExact(e)) return undefined;
        throw e;
      }
    },
    fpowValue(a, b) {
      if (a.tag === "num" && a.v < 0 && b.tag === "num" && !Number.isInteger(b.v)) {
        if (ctx.option("math.complex") !== false) return ctx.generic("fpow", [complexOf(a.v), b]);
        throw new ForgeError({
          code: "E_RANGE",
          message:
            'a fractional power of a negative number is not real: use root(x, 3) for the real cube root, or turn on the option "Complex results" (math.complex)',
          detail: { reason: "domain", word: "fpow" },
        });
      }
      return ctx.generic("fpow", [a, b]);
    },
    applyFn(name, arg, numeric, radians) {
      const word = name as Parameters<PrimitiveContext["generic"]>[0];
      // an `int` in the numeric pass (`x^0`) reaches a core word too
      const a = numeric && angleDeg && arg.tag === "int" ? toNum(arg) : arg;
      if (angleDeg && a.tag === "num") {
        if (TRIG.has(name) && !radians) {
          return ctx.generic(word, [num(radiansOfDegrees(a.v))]);
        }
        if (INVERSE.has(name)) {
          return numeric ? numericCall(name, a, true) : degreesOfRadians(ctx.generic(word, [a]));
        }
      }
      if (!numeric) return exactCall(word, [exactIn(a)]);
      return a.tag === "num" ? numericCall(name, a, false) : ctx.generic(word, [a]);
    },
    applyAtan2(y, x, numeric) {
      const [a, b] = numeric ? [y, x] : [exactIn(y), exactIn(x)];
      const r = numeric ? ctx.generic("atan2", [a, b]) : exactCall("atan2", [a, b]);
      // two plain floats reach the core word; with a fraction or a quantity the kind has already used the option
      const core = a.tag !== "ext" && b.tag !== "ext" && (a.tag === "num" || b.tag === "num");
      return angleDeg && core && r !== undefined ? degreesOfRadians(r) : r;
    },
    bitLength(v) {
      if (v.tag === "int") return bitsOf(BigInt(v.v));
      if (isKind(v, "rat")) return Math.max(bitsOf(ratPayload(v).n), bitsOf(ratPayload(v).d));
      return 64;
    },
  };
}
