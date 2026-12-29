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
 * The pack verbs of the `sym` kind (MATH.md section 4.2): `>num`, `exact?`, `re`, `im`, `conj` and `arg`, reached through
 * `math:>num` and the other words of the math pack.
 *
 *  - `>num` approximates: an exact evaluation first (so `sin(0)` and `sqrt(4)` are exact, an exact `cplx` value is kept
 *    as one), then a numeric pass that turns every number into a `num`, `pi` and `e` into their doubles and applies every
 *    function. A tree with no unknown is a plain `num` (a `cplx` of `num` parts if it has `i`); one with an unknown keeps
 *    its shape with float coefficients (`2*x` is `2.0*x`, an integer exponent stays an integer).
 *  - `exact?` is true when no number inside is a float.
 *  - `re`, `im`, `conj` and `arg` are defined for an expression with no unknown (a variable is not assumed real, so the
 *    real part of `x` is `E_RANGE`). The expression is evaluated exactly first. A real number or a real constant
 *    expression (`pi`, `2*e`, `sin(1)`) has `re` and `conj` itself, `im` 0 and `arg` 0 when it is positive; `arg` of a
 *    negative one is the symbol `pi` (in `deg` mode, 180), exactly. An exact complex number is delegated to the `cplx`
 *    kind (so the argument of `3+4i` follows its rules: `E_RANGE` in exact mode, a `num` in approx mode, as for the kind);
 *    an expression that mixes `i` with a constant that has no exact form, or that is complex without it (`sqrt(-2)`), is `E_RANGE` ("no exact result") in exact mode
 *    and is approximated first in approx mode.
 *  - A function (a lambda) is returned unchanged by `>num`; the other verbs refuse it.
 */
import { ForgeError, bool, int, num } from "@forge/lang";
import type { ExtVerbs, PrimitiveContext, Value } from "@forge/lang";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { mkConst } from "../../kernel/canon.js";
import type { Env as EnvT } from "../../kernel/canon.js";
import {
  EMPTY_SCOPE,
  evaluate,
  hasImaginary,
  hasVariable,
  isExactTree,
  toNode,
} from "../../kernel/eval.js";
import type { EvalServices, R } from "../../kernel/eval.js";
import type { SymNode } from "../../kernel/types.js";
import { finish } from "./methods.js";
import { makeServices } from "./evalsvc.js";
import { checkIntBits, envFor, payloadOf, symPayload, symValue } from "./payload.js";

type VerbName = ">num" | "exact?" | "re" | "im" | "conj" | "arg";

/** The value of a result: a value is itself, a tree is a `sym` (a leaf is demoted). */
export function resultValue(r: R): Value {
  return r.k === "v" ? r.v : finish(r.n);
}

/** The `>num` of a tree: the exact pass, then the numeric pass. */
export function numericOf(env: EnvT, svc: EvalServices, root: SymNode): R {
  const exact = evaluate(env, svc, root, EMPTY_SCOPE, false);
  if (exact.k === "v") return { k: "v", v: svc.toNum(exact.v) };
  return evaluate(env, svc, exact.n, EMPTY_SCOPE, true);
}

function noExact(word: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message:
      `${word} has no exact result for this expression: use math:>num to approximate it, or set the ` +
      'option "Exact or approximate" (math.mode) to approx',
    detail: { reason: "no exact result", word },
  });
}

function unknownsError(word: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message: `${word}: the expression has an unknown, and a variable is not assumed real`,
    detail: { reason: "free variable", word },
  });
}

/** Whether a constant expression without `i` is complex all the same, as `sqrt(-2)`, `ln(-1)` and `(-2)^(1/3)` are. */
function isComplexNumber(env: EnvT, svc: EvalServices, n: SymNode): boolean {
  try {
    const x = numericOf(env, svc, n);
    return x.k === "v" && svc.isComplex(x.v);
  } catch (e) {
    // a decimal that cannot be written, such as exp(1000)
    if (e instanceof ForgeError && e.code === "E_RANGE") return false;
    throw e;
  }
}

/** The verb on a value (a result of an exact evaluation): the rules of a plain number, else the kind's own verb. */
function onValue(name: VerbName, v: Value, ctx: PrimitiveContext): Value {
  if (v.tag === "ext") {
    if (name === "arg" && v.kind === "rat") {
      // a negative fraction: pi exactly (or 180 in degrees); a positive one 0
      const n = (v.v as { n: bigint }).n;
      if (n >= 0n) return int(0);
      return negativeArg(ctx);
    }
    return ctx.verb(name, [v]);
  }
  const isInt = v.tag === "int";
  switch (name) {
    case "re":
    case "conj":
      return v;
    case "im":
      return isInt ? int(0) : num(0);
    case "arg": {
      const negative = isInt ? BigInt(v.v) < 0n : (v.v as number) < 0 || Object.is(v.v, -0);
      if (!negative) return isInt ? int(0) : num(0);
      if (!isInt) return num(ctx.option("math.angle") === "deg" ? 180 : Math.PI);
      return negativeArg(ctx);
    }
    default:
      return v;
  }
}

/** The argument of a negative exact real: 180 in degrees, else the symbol pi. */
function negativeArg(ctx: PrimitiveContext): Value {
  if (ctx.option("math.angle") === "deg") return int(180);
  const env = envFor(ctx);
  return symValue(payloadOf(mkConst(env, "pi")));
}

function verb(name: VerbName): ExtVerbs[string] {
  return (args, ctx) => {
    if (declineAbove(RANK.sym, args)) return undefined;
    const a = args[0] as Value;
    const p = symPayload(a);
    if (p === undefined) return undefined;
    const env = envFor(ctx);
    try {
      ctx.charge(1);
      const svc = makeServices(ctx, env.ops);
      const root = p.root;
      checkIntBits(root, ctx.limits);
      if (name === "exact?") return bool(isExactTree(svc, root));
      if (name === ">num") {
        if (root.t === "lambda") return a;
        return resultValue(numericOf(env, svc, root));
      }
      if (root.t === "eq" || root.t === "lambda") {
        throw new ForgeError({
          code: "E_TYPE",
          message: `math:${name}: an equation or a function has no ${name}`,
          detail: { expected: "number", word: `math:${name}` },
        });
      }
      const word = `math:${name}`;
      const r = evaluate(env, svc, root, EMPTY_SCOPE, false);
      if (r.k === "v") return onValue(name, r.v, ctx);
      const n = r.n;
      if (hasVariable(n)) throw unknownsError(word);
      if (hasImaginary(n) || isComplexNumber(env, svc, n)) {
        if (ctx.option("math.mode") !== "approx") throw noExact(word);
        const approx = numericOf(env, svc, n);
        return onValue(name, (approx as { v: Value }).v, ctx);
      }
      // a real constant expression: pi, e and the functions of them
      switch (name) {
        case "re":
        case "conj":
          return finish(toNode(env, r));
        case "im":
          return int(0);
        default: {
          const x = numericOf(env, svc, n);
          const f = x.k === "v" && x.v.tag === "num" ? x.v.v : 0;
          return f >= 0 ? int(0) : negativeArg(ctx);
        }
      }
    } finally {
      env.meter.flush();
    }
  };
}

export const symVerbs: ExtVerbs = Object.freeze({
  ">num": verb(">num"),
  "exact?": verb("exact?"),
  re: verb("re"),
  im: verb("im"),
  conj: verb("conj"),
  arg: verb("arg"),
});
