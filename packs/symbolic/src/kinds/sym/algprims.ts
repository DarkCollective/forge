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
 * The algebra primitives: the private words of vocabulary `sym` under `vocab/sym.fth` (part 3, M4.4). The glob of the pack
 * gives one primitive module per vocabulary, so `src/prims/sym.ts` appends this list to its own.
 *
 *  - `_collect ( x:any -- any )`: like terms and like factors combined (`kernel/simplify.ts`).
 *  - `_expand ( x:any -- any )`: products distributed over sums and integer powers of sums expanded, after a prediction of
 *    the number of terms; the rules of the base library's `expand` section are applied too.
 *  - `_simplify ( x:any -- any )`: the fixed strategy over the `simplify` section of the base library.
 *  - `_simplify_with ( x:any lib:any -- any )`: the same over the `simplify` section of a given library (no section: collect
 *    only). Nothing else is consulted: the base library is not merged in.
 *  - `_zero ( x:any -- bool )`: simplify, then test for 0; failing that, expand and simplify and test again.
 *
 * The result is the lowest kind that holds it (a number leaf is itself), as for `sym:eval`.
 */
import { ForgeError, definePrimitive } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { limitError } from "../../kernel/canon.js";
import type { Env } from "../../kernel/canon.js";
import { CompiledRules } from "../../kernel/rules.js";
import { collect, expand, isZero, simplify } from "../../kernel/simplify.js";
import { nodeCap } from "../../kernel/types.js";
import type { RuleEntry, SymNode, SymlibPayload, SymlibSection } from "../../kernel/types.js";
import { baseLibrary } from "../symlib/base.js";
import { halfTurn } from "./evalsvc.js";
import { finish } from "./methods.js";
import { checkIntBits, envFor, liftValue, symPayload } from "./payload.js";

function libOf(x: Value, word: string): SymlibPayload {
  if (x.tag === "ext" && x.kind === "symlib") return x.v as SymlibPayload;
  const actual = x.tag === "ext" ? `ext{${x.kind}}` : x.tag;
  throw new ForgeError({
    code: "E_TYPE",
    message: `${word}: expected a rule library, got ${actual}`,
    detail: { expected: "ext{symlib}", actual, word },
  });
}

const compiled = new WeakMap<SymlibSection, CompiledRules>();

/** The rules of a section of a library, indexed; `undefined` for a library without the section. */
export function rulesOf(lib: SymlibPayload, name: string): CompiledRules | undefined {
  const s = lib.sections.find((x) => x.name === name);
  if (s === undefined) return undefined;
  let c = compiled.get(s);
  if (c === undefined) {
    c = new CompiledRules(s.entries.filter((e): e is RuleEntry => e.kind === "rule"));
    compiled.set(s, c);
  }
  return c;
}

/** The tree of an operand: an expression (over the node cap of the run is `E_LIMIT_VALUE`), or a number lifted. */
function rootOf(env: Env, x: Value, ctx: PrimitiveContext): SymNode {
  const p = symPayload(x);
  if (p !== undefined) {
    const cap = nodeCap(ctx.limits);
    if (p.nodes > cap) throw limitError("nodes", cap, p.nodes);
    checkIntBits(p.root, ctx.limits);
    return p.root;
  }
  return liftValue(env, x);
}

let baseRules: ReadonlySet<RuleEntry> | undefined;

/** The environment of a rule operation: in `deg` mode the base library's rules are checked (`Env.degrees`). */
export function angleEnv(env: Env, ctx: PrimitiveContext): Env {
  if (halfTurn(ctx) === undefined) return env;
  baseRules ??= new Set(
    baseLibrary().sections.flatMap((s) =>
      s.entries.filter((e): e is RuleEntry => e.kind === "rule"),
    ),
  );
  return { ...env, degrees: baseRules };
}

/** Runs `body` with the environment of the call and flushes the meter whatever happens. */
function run<T>(ctx: PrimitiveContext, body: (env: Env) => T): T {
  const env = envFor(ctx);
  try {
    ctx.charge(1);
    return body(angleEnv(env, ctx));
  } finally {
    env.meter.flush();
  }
}

export const algPrimitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "sym",
    "_collect",
    "( x:any -- any )",
    (x: Value, ctx: PrimitiveContext) =>
      run(ctx, (env) => finish(collect(env, rootOf(env, x, ctx)))),
    { doc: "Private. Like terms and like factors combined." },
  ),
  definePrimitive(
    "sym",
    "_expand",
    "( x:any -- any )",
    (x: Value, ctx: PrimitiveContext) =>
      run(ctx, (env) => finish(expand(env, rootOf(env, x, ctx), rulesOf(baseLibrary(), "expand")))),
    { doc: "Private. Products distributed over sums, integer powers of sums expanded." },
  ),
  definePrimitive(
    "sym",
    "_simplify",
    "( x:any -- any )",
    (x: Value, ctx: PrimitiveContext) =>
      run(ctx, (env) =>
        finish(simplify(env, rootOf(env, x, ctx), rulesOf(baseLibrary(), "simplify"))),
      ),
    { doc: "Private. The fixed simplification strategy over the base library." },
  ),
  definePrimitive(
    "sym",
    "_simplify_with",
    "( x:any l:any -- any )",
    (x: Value, l: Value, ctx: PrimitiveContext) => {
      const lib = libOf(l, "sym:simplify-with");
      return run(ctx, (env) =>
        finish(simplify(env, rootOf(env, x, ctx), rulesOf(lib, "simplify"))),
      );
    },
    { doc: "Private. The fixed simplification strategy over a given library." },
  ),
  definePrimitive(
    "sym",
    "_zero",
    "( x:any -- bool )",
    (x: Value, ctx: PrimitiveContext) =>
      run(ctx, (env) =>
        isZero(
          env,
          rootOf(env, x, ctx),
          rulesOf(baseLibrary(), "simplify"),
          rulesOf(baseLibrary(), "expand"),
        ),
      ),
    { doc: "Private. Whether an expression simplifies to 0." },
  ),
];
