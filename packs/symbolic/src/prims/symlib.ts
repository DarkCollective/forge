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
 * symlib primitives: the private words under `vocab/symlib.fth`, the points where FL meets the kind and the rewrite
 * engine. The public words are FL over them. Loading this module registers the kind, so a `symlib` can exist wherever the
 * vocabulary is loaded.
 *
 *  - `_base ( -- any )`: the base library (`kinds/symlib/base.ts`), parsed once.
 *  - `_merge ( a:any b:any -- any )`: `a` then `b` under the rule of `kinds/symlib/merge.ts`; charged per entry.
 *  - `_hash ( lib:any -- str )`: the content hash (SHA-256 of the canonical text).
 *  - `_sections ( lib:any -- list )`: the names of the sections, sorted by code point.
 *  - `_rules ( lib:any section:str -- list )`: the entries of a section as records.
 *  - `_match ( e:any pattern:any -- list )`: every binding of a pattern against an expression (at its root).
 *  - `_down`, `_up`, `_fix ( e:any lib:any section:str -- any )`: rewrite with the rules of a section, once top-down,
 *    once bottom-up, or repeated (top-down passes) to a fixed point.
 */
import { ForgeError, definePrimitive, ext, list, record, registerExtKind, str } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { cpCompare, mkAdd, mkMul } from "../kernel/canon.js";
import type { Env } from "../kernel/canon.js";
import {
  CompiledRules,
  matchAll,
  rewriteDown,
  rewriteFixpoint,
  rewriteUp,
} from "../kernel/rules.js";
import { CHARGE, nodeCap } from "../kernel/types.js";
import type {
  RuleEntry,
  SymNode,
  SymlibEntry,
  SymlibPayload,
  SymlibSection,
} from "../kernel/types.js";
import { baseLibrary } from "../kinds/symlib/base.js";
import { symlibKind } from "../kinds/symlib/kind.js";
import { angleEnv } from "../kinds/sym/algprims.js";
import { mergeSymlib } from "../kinds/symlib/merge.js";
import {
  checkIntBits,
  defaultOps,
  envFor,
  liftValue,
  parsePayload,
  payloadOf,
  symPayload,
  symValue,
} from "../kinds/sym/payload.js";
import { condText } from "../kinds/symlib/build.js";

registerExtKind(symlibKind);

function lib(x: Value, word: string): SymlibPayload {
  if (x.tag === "ext" && x.kind === "symlib") return x.v as SymlibPayload;
  const actual = x.tag === "ext" ? `ext{${x.kind}}` : x.tag;
  throw new ForgeError({
    code: "E_TYPE",
    message: `${word}: expected a rule library, got ${actual}`,
    detail: { expected: "ext{symlib}", actual, word },
  });
}

/** The tree of an expression operand (a number or a quantity is lifted); the node cap of the run applies. */
function operand(x: Value, ctx: PrimitiveContext, env: Env): SymNode {
  const p = symPayload(x);
  if (p !== undefined) {
    if (p.nodes > nodeCap(ctx.limits)) {
      throw new ForgeError({
        code: "E_LIMIT_VALUE",
        message: `an expression with ${p.nodes} nodes is over the limit of ${nodeCap(ctx.limits)} of this run`,
        detail: { limit: nodeCap(ctx.limits), value: p.nodes, what: "nodes" },
      });
    }
    checkIntBits(p.root, ctx.limits);
    return p.root;
  }
  return liftValue(env, x);
}

const sectionOf = (l: SymlibPayload, name: string): SymlibSection | undefined =>
  l.sections.find((s) => s.name === name);

const compiled = new WeakMap<SymlibSection, CompiledRules>();

/** The rules of a section, indexed; `E_RANGE` for a section the library does not have. The `fn` section has no rules. */
function rulesOf(l: SymlibPayload, name: string, word: string): CompiledRules {
  const s = sectionOf(l, name);
  if (s === undefined) {
    throw new ForgeError({
      code: "E_RANGE",
      message: `${word}: the library has no section '${name}'`,
      detail: { reason: "section", section: name, sections: l.sections.map((x) => x.name) },
    });
  }
  let c = compiled.get(s);
  if (c === undefined) {
    c = new CompiledRules(s.entries.filter((e): e is RuleEntry => e.kind === "rule"));
    compiled.set(s, c);
  }
  return c;
}

function entryValue(e: SymlibEntry): Value {
  if (e.kind === "fn") {
    return record([
      ["kind", str("fn")],
      ["name", str(e.name)],
      ["params", list(e.params.map((p) => str(p)))],
      ["body", symValue(payloadOf(e.body))],
      ["text", str(e.text)],
    ]);
  }
  return record([
    ["kind", str("rule")],
    ["lhs", symValue(payloadOf(e.lhs))],
    ["rhs", symValue(payloadOf(e.rhs))],
    ["cond", str(e.cond === null ? "" : condText(defaultOps(), e.cond))],
    ["text", str(e.text)],
  ]);
}

function rewriter(
  name: string,
  doc: string,
  run: (env: Env, rules: CompiledRules, root: SymNode) => SymNode,
): PrimitiveDef {
  return definePrimitive(
    "symlib",
    name,
    "( e:any l:any section:str -- any )",
    (e: Value, l: Value, section: string, ctx: PrimitiveContext) => {
      const library = lib(l, `symlib:${name}`);
      const env = envFor(ctx);
      try {
        const root = operand(e, ctx, env);
        const rules = rulesOf(library, section, `symlib:${name}`);
        return symValue(payloadOf(run(angleEnv(env, ctx), rules, root)));
      } finally {
        env.meter.flush();
      }
    },
    { doc },
  );
}

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive("symlib", "_base", "( -- any )", () => ext("symlib", baseLibrary()), {
    doc: "Private. The base rule library.",
  }),
  definePrimitive(
    "symlib",
    "_merge",
    "( a:any b:any -- any )",
    (a: Value, b: Value, ctx: PrimitiveContext) => {
      const x = lib(a, "symlib:merge");
      const y = lib(b, "symlib:merge");
      ctx.charge((x.entries + y.entries) * CHARGE.entry);
      return ext("symlib", mergeSymlib(x, y));
    },
    { doc: "Private. The merge of two rule libraries; a function defined differently is E_RANGE." },
  ),
  definePrimitive("symlib", "_hash", "( l:any -- str )", (l: Value) => lib(l, "symlib:hash").hash, {
    doc: "Private. The content hash of a rule library.",
  }),
  definePrimitive(
    "symlib",
    "_sections",
    "( l:any -- list )",
    (l: Value) =>
      lib(l, "symlib:sections")
        .sections.map((s) => s.name)
        .sort(cpCompare)
        .map((n) => str(n)),
    { doc: "Private. The section names of a rule library." },
  ),
  definePrimitive(
    "symlib",
    "_rules",
    "( l:any section:str -- list )",
    (l: Value, section: string, ctx: PrimitiveContext) => {
      const s = sectionOf(lib(l, "symlib:rules"), section);
      if (s === undefined) return [];
      ctx.charge(s.entries.length * CHARGE.entry);
      return s.entries.map(entryValue);
    },
    { doc: "Private. The entries of a section as records." },
  ),
  definePrimitive(
    "symlib",
    "_match",
    "( e:any pattern:any -- list )",
    (e: Value, pattern: Value, ctx: PrimitiveContext) => {
      const env = envFor(ctx, { allowPattern: true });
      try {
        const subject = operand(e, ctx, env);
        const pat =
          pattern.tag === "str"
            ? parsePayload(pattern.v, ctx, { allowPattern: true }).root
            : operand(pattern, ctx, env);
        const out = matchAll(env, pat, subject).map((s) => {
          const entries: [string, Value][] = [...s.bindings]
            .sort((x, y) => cpCompare(x[0], y[0]))
            .map(([k, v]) => [k, symValue(payloadOf(v))]);
          if (s.rest.length > 0) {
            const t = subject.t === "add" ? "add" : "mul";
            const rest = s.rest.length === 1 ? (s.rest[0] as SymNode) : joinRest(env, t, s.rest);
            entries.push(["rest", symValue(payloadOf(rest))]);
          }
          return record(entries);
        });
        return out;
      } finally {
        env.meter.flush();
      }
    },
    { doc: "Private. Every binding of a pattern against an expression." },
  ),
  rewriter("_down", "Private. One top-down rewrite pass.", rewriteDown),
  rewriter("_up", "Private. One bottom-up rewrite pass.", rewriteUp),
  rewriter("_fix", "Private. Rewrite to a fixed point.", (env, rules, root) =>
    rewriteFixpoint(env, rules, root, "down"),
  ),
];

function joinRest(env: Env, t: "add" | "mul", nodes: readonly SymNode[]): SymNode {
  return t === "add" ? mkAdd(env, nodes) : mkMul(env, nodes);
}
