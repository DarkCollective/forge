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
 */
import { ForgeError, ext, getExtKind, int, num } from "@forge/lang";
import type { PrimitiveContext, Value } from "@forge/lang";
import type { EvalServices } from "../../kernel/eval.js";
import type { NumOps } from "../../kernel/canon.js";
import { numText } from "./leaf.js";

interface Frac {
  readonly n: bigint;
  readonly d: bigint;
}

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

  return {
    ops,
    angleDeg: ctx.option("math.angle") === "deg",
    imag() {
      imag ??= kindText("cplx", "i");
      return imag;
    },
    piNum: () => num(Math.PI),
    eNum: () => num(Math.E),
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
      return ops.pow(base, k);
    },
    fpowValue: (a, b) => ctx.generic("fpow", [a, b]),
    applyFn(name, arg, numeric) {
      const word = name as Parameters<PrimitiveContext["generic"]>[0];
      if (!numeric) return exactCall(word, [exactIn(arg)]);
      if (arg.tag === "num") {
        try {
          return ctx.generic(word, [arg]);
        } catch (e) {
          // a domain error of a real function (sqrt of a negative, ln of a negative, asin beyond 1): the principal branch
          if (
            e instanceof ForgeError &&
            e.code === "E_RANGE" &&
            ["sqrt", "ln", "asin", "acos"].includes(name)
          ) {
            return ctx.generic(word, [complexOf(arg.v)]);
          }
          throw e;
        }
      }
      return ctx.generic(word, [arg]);
    },
    applyAtan2(y, x, numeric) {
      if (numeric) return ctx.generic("atan2", [y, x]);
      return exactCall("atan2", [exactIn(y), exactIn(x)]);
    },
    bitLength(v) {
      if (v.tag === "int") return bitsOf(BigInt(v.v));
      if (isKind(v, "rat")) return Math.max(bitsOf(ratPayload(v).n), bitsOf(ratPayload(v).d));
      return 64;
    },
  };
}
