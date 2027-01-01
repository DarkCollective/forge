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
 * sym evaluation primitives: the private words of vocabulary `sym` under `vocab/sym.fth` part 2 (the glob of the pack gives one primitive module per vocabulary, so `src/prims/sym.ts` appends this list to its own) (`sym:eval`, `sym:where`, `sym:define`). An
 * environment is a record of name to value: a number, a quantity, a complex number or an expression is the value of the
 * variable of that name, and a function made by `sym:define` is the function of that name.
 *
 *  - `_eval ( x:any env:record -- any )`: exact evaluation (`kernel/eval.ts`): variables replaced, lambdas expanded, built-in
 *    functions applied where the math kinds have an exact result. The result is demoted: a number if nothing is left.
 *  - `_where ( x:any env:record -- any )`: substitution only; the expression is rebuilt in canonical form with each
 *    variable of the environment replaced, and no function is applied or expanded.
 *  - `_define ( env:record name:str params:list body:any -- record )`: the environment with a function `name(params) = body`.
 *    A built-in function name (`sin`, ..., `atan2`, `d`, `int`, `sum`) or a constant is refused (`E_COERCE`, reason `reserved`).
 *
 *  - `_expand-calls ( x:any env:record -- any )`: each call of a function of the environment replaced by its body, and
 *    nothing else done: the variables of the environment are ignored.
 *  - `_calls ( x:any -- list )`: the names of the functions that an expression calls and that are not built in.
 *  - `_definition ( x:any -- list )`: `{ name params body }` of an equation such as `F(x) = x^2 + 1`, else `{ }`.
 *
 * An environment holds at most `MAX_BINDINGS` entries (`E_LIMIT_VALUE`); a name must be a valid variable name; a value that
 * is not a number, quantity or expression is `E_TYPE` naming the key. Bindings are simultaneous: a value is evaluated
 * on its own, so `x = y, y = 1` gives x the value `y`.
 */
import { ForgeError, definePrimitive } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { checkVarName, limitError } from "../../kernel/canon.js";
import type { Env } from "../../kernel/canon.js";
import {
  EMPTY_SCOPE,
  calledFns,
  evaluate,
  isReservedFn,
  makeLambda,
  substitute,
} from "../../kernel/eval.js";
import type { EvalServices, R, Scope } from "../../kernel/eval.js";
import { MAX_BINDINGS, nodeCap } from "../../kernel/types.js";
import type { LambdaNode, SymNode } from "../../kernel/types.js";
import { expand, simplify } from "../../kernel/simplify.js";
import { angleEnv, rulesOf } from "./algprims.js";
import { baseLibrary } from "../symlib/base.js";
import { parse } from "../../kernel/parse.js";
import { makeServices } from "./evalsvc.js";
import { finish } from "./methods.js";
import { resultValue } from "./verbs.js";
import { checkIntBits, envFor, liftValue, payloadOf, symPayload, symValue } from "./payload.js";

const typeOf = (v: Value): string => (v.tag === "ext" ? `ext{${v.kind}}` : v.tag);

const isNumberValue = (v: Value): boolean =>
  v.tag === "int" ||
  v.tag === "num" ||
  (v.tag === "ext" && ["rat", "cplx", "qty"].includes(v.kind));

function checkCap(root: SymNode, ctx: PrimitiveContext): void {
  const cap = nodeCap(ctx.limits);
  if (root.n > cap) throw limitError("nodes", cap, root.n);
  checkIntBits(root, ctx.limits);
}

/** The tree of an operand of `eval` and `where`: an expression, or a number lifted. */
function rootOf(env: Env, x: Value, ctx: PrimitiveContext): SymNode {
  const p = symPayload(x);
  if (p !== undefined) checkCap(p.root, ctx);
  return liftValue(env, x);
}

function bindingError(key: string, v: Value): ForgeError {
  return new ForgeError({
    code: "E_TYPE",
    message: `the binding '${key}' is a ${typeOf(v)}, not a number, a quantity or an expression`,
    detail: { expected: "number", actual: typeOf(v), key },
  });
}

function checkRecord(rec: ReadonlyMap<string, Value>): void {
  if (rec.size > MAX_BINDINGS) throw limitError("bindings", MAX_BINDINGS, rec.size);
}

/** The scope of an environment record for `eval`. */
function scopeOf(
  env: Env,
  svc: EvalServices,
  rec: ReadonlyMap<string, Value>,
  ctx: PrimitiveContext,
  used: { value: boolean },
): Scope {
  checkRecord(rec);
  const vars = new Map<string, R>();
  const fns = new Map<string, LambdaNode>();
  for (const [key, v] of rec) {
    checkVarName(key, false);
    const p = symPayload(v);
    if (p !== undefined) {
      checkCap(p.root, ctx);
      if (p.root.t === "lambda") {
        if (isReservedFn(key)) {
          throw new ForgeError({
            code: "E_COERCE",
            message: `'${key}' is a built-in function name and cannot be redefined`,
            detail: { reason: "reserved", name: key, kind: "sym" },
          });
        }
        fns.set(key, p.root);
        continue;
      }
      if (p.root.t === "eq") throw bindingError(key, v);
      vars.set(key, evaluate(env, svc, p.root, EMPTY_SCOPE, false));
      continue;
    }
    if (!isNumberValue(v)) throw bindingError(key, v);
    vars.set(key, { k: "v", v });
  }
  return { vars, fns, baseFn: baseFnLookup(env, used) };
}

/**
 * The `fn` section of the base library as lambdas, made on first use of a name for one evaluation: the body is the
 * entry's text with the `?` of its pattern variables dropped. An environment definition of the name wins (the caller asks
 * here only when it has none), and a built-in name is never taken (`isReservedFn`).
 */
function baseFnLookup(
  env: Env,
  used: { value: boolean },
): (name: string) => LambdaNode | undefined {
  const made = new Map<string, LambdaNode | undefined>();
  return (name) => {
    if (made.has(name)) {
      used.value ||= made.get(name) !== undefined;
      return made.get(name);
    }
    let out: LambdaNode | undefined;
    if (!isReservedFn(name)) {
      const e = baseLibrary()
        .sections.find((s) => s.name === "fn")
        ?.entries.find((x) => x.kind === "fn" && x.name === name);
      if (e?.kind === "fn") {
        const params = e.params.map((q) => q.replace(/^\?/, ""));
        const body = parse(e.text.slice(e.text.indexOf("=") + 1).replace(/\?/g, ""), env);
        out = makeLambda(env, name, params, body);
      }
    }
    made.set(name, out);
    used.value ||= out !== undefined;
    return out;
  };
}

/** The trees of an environment record for `where` (functions are not substituted). */
function bindingsOf(
  env: Env,
  rec: ReadonlyMap<string, Value>,
  ctx: PrimitiveContext,
): Map<string, SymNode> {
  checkRecord(rec);
  const out = new Map<string, SymNode>();
  for (const [key, v] of rec) {
    checkVarName(key, false);
    const p = symPayload(v);
    if (p !== undefined) {
      checkCap(p.root, ctx);
      if (p.root.t === "lambda") continue;
      if (p.root.t === "eq") throw bindingError(key, v);
    } else if (!isNumberValue(v)) {
      throw bindingError(key, v);
    }
    out.set(key, liftValue(env, v));
  }
  return out;
}

/** The functions of an environment record. */
function functionsOf(rec: ReadonlyMap<string, Value>): Map<string, LambdaNode> {
  checkRecord(rec);
  const out = new Map<string, LambdaNode>();
  for (const [key, v] of rec) {
    const root = symPayload(v)?.root;
    if (root?.t === "lambda") out.set(key, root);
  }
  return out;
}

/** The name, parameters and body of an equation that defines a function. */
function definitionOf(root: SymNode): readonly [string, readonly string[], SymNode] | undefined {
  if (root.t !== "eq") return undefined;
  const [left, body] = root.args;
  if (left.t !== "fn" || left.args.length === 0 || isReservedFn(left.name)) return undefined;
  const params = left.args.flatMap((a) => (a.t === "var" ? [a.name] : []));
  const distinct = new Set(params).size === left.args.length;
  return distinct ? [left.name, params, body] : undefined;
}

const str = (v: string): Value => ({ tag: "str", v });
const list = (v: readonly Value[]): Value => ({ tag: "list", v });

export const evalPrimitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "sym",
    "_expand-calls",
    "( x:any env:record -- any )",
    (x: Value, rec: ReadonlyMap<string, Value>, ctx: PrimitiveContext) => {
      const env = envFor(ctx);
      try {
        ctx.charge(1);
        return finish(substitute(env, rootOf(env, x, ctx), new Map(), functionsOf(rec)));
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. The calls of the functions of an environment replaced by their bodies." },
  ),
  definePrimitive(
    "sym",
    "_calls",
    "( x:any -- list )",
    (x: Value, ctx: PrimitiveContext) => {
      const env = envFor(ctx);
      try {
        ctx.charge(1);
        return calledFns(env, rootOf(env, x, ctx)).map(str);
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. The names of the functions that an expression calls." },
  ),
  definePrimitive(
    "sym",
    "_definition",
    "( x:any -- list )",
    (x: Value, ctx: PrimitiveContext) => {
      const env = envFor(ctx);
      try {
        ctx.charge(1);
        const found = definitionOf(rootOf(env, x, ctx));
        if (found === undefined) return [];
        const [name, params, body] = found;
        return [str(name), list(params.map(str)), finish(body)];
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. The name, parameters and body of a definition of a function." },
  ),
  definePrimitive(
    "sym",
    "_eval",
    "( x:any env:record -- any )",
    (x: Value, rec: ReadonlyMap<string, Value>, ctx: PrimitiveContext) => {
      const env = envFor(ctx);
      try {
        ctx.charge(1);
        const root = rootOf(env, x, ctx);
        const svc = makeServices(ctx, env.ops);
        const used = { value: false };
        const scope = scopeOf(env, svc, rec, ctx, used);
        const r = evaluate(env, svc, root, scope, false);
        // a library function leaves its identity's parts (cos(pi/4)/sin(pi/4) for cot(pi/4)): the base rules finish them
        if (used.value && r.k === "n") {
          const sRules = rulesOf(baseLibrary(), "simplify");
          const rEnv = angleEnv(env, ctx);
          const first = simplify(rEnv, r.n, sRules);
          const done = simplify(
            rEnv,
            expand(rEnv, first, rulesOf(baseLibrary(), "expand")),
            sRules,
          );
          return finish(done);
        }
        return resultValue(r);
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. Exact evaluation of an expression in an environment." },
  ),
  definePrimitive(
    "sym",
    "_where",
    "( x:any env:record -- any )",
    (x: Value, rec: ReadonlyMap<string, Value>, ctx: PrimitiveContext) => {
      const env = envFor(ctx);
      try {
        ctx.charge(1);
        const root = rootOf(env, x, ctx);
        return finish(substitute(env, root, bindingsOf(env, rec, ctx)));
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. Substitution of the variables of an environment." },
  ),
  definePrimitive(
    "sym",
    "_define",
    "( env:record name:str params:list body:any -- record )",
    (
      rec: ReadonlyMap<string, Value>,
      name: string,
      params: readonly Value[],
      body: Value,
      ctx: PrimitiveContext,
    ) => {
      const env = envFor(ctx);
      try {
        checkRecord(rec);
        const names = params.map((p) => {
          if (p.tag !== "str") {
            throw new ForgeError({
              code: "E_TYPE",
              message: `a parameter name is a str, got ${typeOf(p)}`,
              detail: { expected: "str", actual: typeOf(p), word: "sym:define" },
            });
          }
          return p.v;
        });
        const lambda = makeLambda(env, name, names, rootOf(env, body, ctx));
        if (!rec.has(name) && rec.size >= MAX_BINDINGS) {
          throw limitError("bindings", MAX_BINDINGS, rec.size + 1);
        }
        const out = new Map(rec);
        out.set(name, symValue(payloadOf(lambda)));
        return out;
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. The environment with a function defined in it." },
  ),
];
