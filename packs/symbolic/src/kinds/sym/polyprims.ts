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
 * The private primitives of the polynomial words (M4.5): `sym:coeffs`, `sym:from-coeffs`, `sym:poly-divmod`,
 * `sym:poly-gcd` and `sym:free-of`. The algorithms are in kernel/poly.ts; this file reads the operands, applies the
 * node cap of the run, and turns the results back into values (a number or quantity stays itself, anything else is a
 * `sym`). Appended to the primitives of the `sym` vocabulary by src/prims/sym.ts.
 */
import { ForgeError, definePrimitive } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { checkVarName, limitError } from "../../kernel/canon.js";
import type { Env } from "../../kernel/canon.js";
import { freeOf, fromPoly, polyDivmod, polyGcd, toPoly } from "../../kernel/poly.js";
import { MAX_POLY_DEGREE, nodeCap } from "../../kernel/types.js";
import type { SymNode } from "../../kernel/types.js";
import { finish } from "./methods.js";
import { checkIntBits, envFor, liftValue, symPayload } from "./payload.js";

function rootOf(env: Env, x: Value, ctx: PrimitiveContext): SymNode {
  const p = symPayload(x);
  if (p !== undefined && p.nodes > nodeCap(ctx.limits)) {
    throw limitError("nodes", nodeCap(ctx.limits), p.nodes);
  }
  if (p !== undefined) checkIntBits(p.root, ctx.limits);
  return liftValue(env, x);
}

/** Runs `f` with an environment, flushing its charges whether it returns or throws. */
function run<T>(ctx: PrimitiveContext, f: (env: Env) => T): T {
  const env = envFor(ctx);
  try {
    ctx.charge(1);
    return f(env);
  } finally {
    env.meter.flush();
  }
}

function varName(name: string): string {
  checkVarName(name, false);
  return name;
}

/** The coefficient as a value: a number or quantity itself, an expression as a `sym`. */
const coeffValue = (n: SymNode): Value => finish(n);

export const polyPrimitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "sym",
    "_coeffs",
    "( x:any v:str -- list )",
    (x: Value, v: string, ctx: PrimitiveContext) =>
      run(ctx, (env) => {
        const name = varName(v);
        const p = toPoly(env, rootOf(env, x, ctx), name, "sym:coeffs");
        return (p.length === 0 ? [env.ops.intOf(0n)] : p.map(coeffValue)) as Value[];
      }),
    { doc: "Private. The coefficients of a polynomial, constant term first." },
  ),
  definePrimitive(
    "sym",
    "_fromcoeffs",
    "( l:list v:str -- any )",
    (l: readonly Value[], v: string, ctx: PrimitiveContext) =>
      run(ctx, (env) => {
        const name = varName(v);
        if (l.length > MAX_POLY_DEGREE + 1) {
          throw limitError("degree", MAX_POLY_DEGREE, l.length - 1);
        }
        const coeffs = l.map((c, i) => {
          const node = rootOf(env, c, ctx);
          if (node.t === "eq" || node.t === "lambda" || !freeOf(env, node, name)) {
            throw new ForgeError({
              code: "E_TYPE",
              message: `sym:from-coeffs: coefficient ${i} must not hold ${name}, the variable of the polynomial`,
              detail: { expected: "coefficient free of the variable", index: i, var: name },
            });
          }
          return node;
        });
        return finish(fromPoly(env, coeffs, name));
      }),
    { doc: "Private. The polynomial of a list of coefficients." },
  ),
  definePrimitive(
    "sym",
    "_divmod",
    "( a:any b:any v:str -- any any )",
    (a: Value, b: Value, v: string, ctx: PrimitiveContext) =>
      run(ctx, (env) => {
        const name = varName(v);
        const word = "sym:poly-divmod";
        const pa = toPoly(env, rootOf(env, a, ctx), name, word);
        const pb = toPoly(env, rootOf(env, b, ctx), name, word);
        const { q, r } = polyDivmod(env, pa, pb, name, word);
        return [finish(fromPoly(env, q, name)), finish(fromPoly(env, r, name))];
      }),
    { doc: "Private. Quotient and remainder of two polynomials over the rationals." },
  ),
  definePrimitive(
    "sym",
    "_gcd",
    "( a:any b:any v:str -- any )",
    (a: Value, b: Value, v: string, ctx: PrimitiveContext) =>
      run(ctx, (env) => {
        const name = varName(v);
        const word = "sym:poly-gcd";
        const pa = toPoly(env, rootOf(env, a, ctx), name, word);
        const pb = toPoly(env, rootOf(env, b, ctx), name, word);
        return finish(fromPoly(env, polyGcd(env, pa, pb, name, word), name));
      }),
    { doc: "Private. The monic greatest common divisor of two polynomials over the rationals." },
  ),
  definePrimitive(
    "sym",
    "_freeof",
    "( x:any v:str -- bool )",
    (x: Value, v: string, ctx: PrimitiveContext) =>
      run(ctx, (env) => {
        const name = varName(v);
        const root = rootOf(env, x, ctx);
        if (root.t === "lambda") {
          throw new ForgeError({
            code: "E_TYPE",
            message: "sym:free-of: expected an expression, got a function",
            detail: { expected: "expression", actual: "lambda" },
          });
        }
        return freeOf(env, root, name);
      }),
    { doc: "Private. True when an expression does not hold a variable." },
  ),
];
