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
 * The generic-word methods of the `sym` kind (MATH.md sections 4.1, 5.3 and 6.3). `sym` has rank 40: every math kind below
 * it (`int`, `num`, `rat`, `cplx`, `qty`) is lifted into a leaf and handled here, and a kind above it (`matrix`) or with no
 * rank declines, so the highest kind among the operands decides whatever the operand order (trace T1:
 * `qty"2[m]" sym"x" *` is `2[m]*x`).
 *
 * A method builds its result through the canonical constructors of the kernel (C1'), so the numbers fold under the rules
 * of the math and qty kinds (a dimension mismatch is `E_UNITS`, a zero divisor `E_DIV_ZERO`). It applies no function and
 * no identity: `sin(0)` stays `sin(0)` until `sym:eval`, and `x+x` stays two terms until `collect`. The result is
 * demoted (MATH.md section 5.4): when the tree is a single number or quantity it is that value, so `sym"2" sym"3" +` is
 * the `int` 5; anything with an unknown, a constant (`pi`, `e`, `i`) or a function stays a `sym`.
 *
 *  - `+ - * /`: the sum, the difference, the product, the exact quotient (`/` here is exact, unlike core's on two ints:
 *    `sym"1" 3 /` is `1/3`). `pow`: any base and exponent as expressions; an exponent that is an int folds.
 *  - `neg`, `abs`, `sqrt`, `exp`, `ln`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`: the function
 *    node of the same name. `log2` and `log10` are `ln(x)/ln(2)` and `ln(x)/ln(10)`. `atan2 ( y x )`: the node `atan2(y,x)`.
 *  - No method: `min`, `max` and `compare` (an expression has no order: `<`, `>` and the rest are `E_TYPE`), `fpow` (the float
 *    word needs numbers), `floor`, `ceil`, `round`, `len`, `nth`, `cat`, `slice` and `rev`. The dispatcher raises `E_TYPE`.
 *  - An equation or a function (a `lambda`) is not an operand of arithmetic: `E_TYPE`; use `sym:both` on an equation.
 *  - An operand over the node cap of the run is `E_LIMIT_VALUE` before any work.
 */
import { ForgeError } from "@forge/lang";
import type { ExtMethods, GenericWord, PrimitiveContext, Value } from "@forge/lang";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { mkAdd, mkDiv, mkFn, mkMul, mkNeg, mkPow, mkVal } from "../../kernel/canon.js";
import type { Env } from "../../kernel/canon.js";
import { BUILTIN_FNS, nodeCap } from "../../kernel/types.js";
import type { SymNode } from "../../kernel/types.js";
import { checkIntBits, envFor, liftValue, payloadOf, symPayload, symValue } from "./payload.js";

type Method = (args: readonly Value[], ctx: PrimitiveContext) => Value | undefined;

/** The kinds a `sym` method lifts: everything below `sym` that is a number. */
const LIFTED = new Set(["rat", "cplx", "qty", "sym"]);

const acceptable = (v: Value): boolean =>
  v.tag === "int" || v.tag === "num" || (v.tag === "ext" && LIFTED.has(v.kind));

function notAnOperand(what: string, word: string): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message:
      what === "eq"
        ? `${word}: an equation is not a number; apply the word to both sides with sym:both`
        : `${word}: a function (a lambda of an environment) is not a number`,
    detail: { expected: "number", actual: what === "eq" ? "equation" : "function", word },
  });
}

/** The tree of an operand: a number or quantity as a leaf, a complex number as `re + im*i`, an expression as it is. */
function operandNode(env: Env, v: Value, word: string, ctx: PrimitiveContext): SymNode {
  const p = symPayload(v);
  if (p !== undefined) {
    if (p.nodes > nodeCap(ctx.limits)) {
      throw new ForgeError({
        code: "E_LIMIT_VALUE",
        message: `an expression with ${p.nodes} nodes is over the limit of ${nodeCap(ctx.limits)} of this run`,
        detail: { limit: nodeCap(ctx.limits), value: p.nodes, what: "nodes" },
      });
    }
    checkIntBits(p.root, ctx.limits);
    if (p.root.t === "eq" || p.root.t === "lambda") throw notAnOperand(p.root.t, word);
  }
  return liftValue(env, v);
}

/** The value of a result tree: a number or quantity leaf is itself (demotion), anything else a `sym`. */
export function finish(node: SymNode): Value {
  return node.t === "val" ? node.v : symValue(payloadOf(node));
}

function method(word: string, build: (env: Env, a: readonly SymNode[]) => SymNode): Method {
  return (args, ctx) => {
    if (declineAbove(RANK.sym, args) || !args.every(acceptable)) return undefined;
    const env = envFor(ctx);
    try {
      ctx.charge(1);
      const nodes = args.map((a) => operandNode(env, a, word, ctx));
      return finish(build(env, nodes));
    } finally {
      env.meter.flush();
    }
  };
}

const fn1 = (name: string): Method => method(name, (env, [x]) => mkFn(env, name, [x as SymNode]));

/** `ln(x) / ln(b)`. */
const logBase = (word: string, base: number): Method =>
  method(word, (env, [x]) =>
    mkDiv(
      env,
      mkFn(env, "ln", [x as SymNode]),
      mkFn(env, "ln", [mkVal(env, env.ops.intOf(BigInt(base)))]),
    ),
  );

const methods: Partial<Record<GenericWord, Method>> = {
  "+": method("+", (env, [a, b]) => mkAdd(env, [a as SymNode, b as SymNode])),
  "-": method("-", (env, [a, b]) => mkAdd(env, [a as SymNode, mkNeg(env, b as SymNode)])),
  "*": method("*", (env, [a, b]) => mkMul(env, [a as SymNode, b as SymNode])),
  "/": method("/", (env, [a, b]) => mkDiv(env, a as SymNode, b as SymNode)),
  pow: method("pow", (env, [a, b]) => mkPow(env, a as SymNode, b as SymNode)),
  neg: method("neg", (env, [a]) => mkNeg(env, a as SymNode)),
  atan2: method("atan2", (env, [y, x]) => mkFn(env, "atan2", [y as SymNode, x as SymNode])),
  log2: logBase("log2", 2),
  log10: logBase("log10", 10),
};
for (const name of BUILTIN_FNS) methods[name as GenericWord] = fn1(name);

/** The methods of the `sym` kind. */
export const symMethods: ExtMethods = Object.freeze(methods);
