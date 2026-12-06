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
 * relix primitives: the private words under `vocab/relix.fth` (RELIX.md sections 3 and 4.8). Loading this module registers
 * the pack's two kinds, so a relation can exist wherever the vocabulary is loaded.
 *
 * A primitive has a fixed arity, and the operator words do not, so the design is (words.fth explains it):
 *
 *  - `_node ( args:list name:str -- ext{relation} )` builds the node of an operator word. The generator writes the call:
 *    `{ r cond } "select" relix:_node`. `args` holds the relations first (one for a unary operator, two for a binary and a
 *    base-and-step one), then the parameters in the header's order; the row of the operator table (`operators.generated.ts`)
 *    names them. It does no engine work, except the engine's own syntax check of each expression when the engine is loaded.
 *  - one primitive for each source (`_from _inline _generate _unit _empty _recur`), which only build a leaf, and one for
 *    each terminal (`_run _explain _optimized _schema _text _parse`), which are the only ones that call the engine. Those
 *    carry `hardKill` (RECIPES-1.2.md section 19.1 a); all carry the engine's version (PACKS.md section 5.5).
 */
import { ForgeError, definePrimitive, registerExtKind } from "@forge/lang";
import type { PrimitiveDef } from "@forge/lang";
import { ENGINE_PRIMITIVE_OPTIONS, ENGINE_RUNNING_OPTIONS, engineIfLoaded } from "../engine.js";
import { relationKind } from "../kinds/relation/kind.js";
import { makeNode } from "../kinds/relation/node.js";
import type { ParamValue, RelationNode } from "../kinds/relation/node.js";
import { relixExprKind } from "../kinds/relix-expr/kind.js";
import type { RelixExprPayload } from "../kinds/relix-expr/kind.js";
import { OPERATORS } from "../operators.generated.js";
import type { OperatorParamSpec, OperatorSpec } from "../operators.generated.js";
import * as session from "../session.js";

registerExtKind(relationKind);
registerExtKind(relixExprKind);

const BY_WORD: ReadonlyMap<string, OperatorSpec> = new Map(OPERATORS.map((o) => [o.word, o]));

/** A tagged value of the list `_node` is given. */
interface Tagged {
  readonly tag: string;
  readonly kind?: string;
  readonly v: unknown;
}

function invalid(param: string, message: string, extra: Record<string, unknown> = {}): ForgeError {
  return new ForgeError({
    code: "E_PARAM_INVALID",
    message,
    detail: { source: "relix", param, ...extra },
  });
}

/** The engine's own syntax check of a clause, when the engine is loaded (RELIX.md section 2.3.1). */
function checkClause(shape: string, text: string, param: string): void {
  const engine = engineIfLoaded();
  if (engine === null || text.trim() === "") return;
  const r = JSON.parse(engine.checkFragment(shape, text)) as {
    ok: boolean;
    error?: { message?: string; line?: number; column?: number; offset?: number };
  };
  if (r.ok) return;
  const e = r.error ?? {};
  throw new ForgeError({
    code: "E_COERCE",
    message: `not a Relix ${shape}: ${e.message ?? "a syntax error"}`,
    detail: {
      from: "str",
      to: "relix-expr",
      source: "relix",
      param,
      shape,
      offset: e.offset ?? 0,
      relix: { kind: "parse", message: e.message ?? "", line: e.line, column: e.column },
    },
  });
}

function checkRange(op: OperatorSpec, spec: OperatorParamSpec, n: number): void {
  const low = spec.min !== undefined && (spec.minExclusive === true ? n <= spec.min : n < spec.min);
  if (low || (spec.max !== undefined && n > spec.max)) {
    throw invalid(spec.name, `${op.word}: '${spec.name}' is out of range`, { value: n });
  }
}

/** The text of an optional parameter as the value it stands for, or undefined when it is absent (empty text). */
function optionalOf(
  op: OperatorSpec,
  spec: OperatorParamSpec,
  text: string,
): ParamValue | undefined {
  const t = text.trim();
  if (t === "") return undefined;
  switch (spec.type) {
    case "int": {
      if (!/^-?\d+$/.test(t))
        throw invalid(spec.name, `${op.word}: '${spec.name}' is not a whole number`);
      const n = BigInt(t);
      checkRange(op, spec, Number(n));
      return n >= -9007199254740991n && n <= 9007199254740991n ? Number(n) : n;
    }
    case "num": {
      if (!/^(?:\d+\.?\d*|\.\d+)$/.test(t))
        throw invalid(spec.name, `${op.word}: '${spec.name}' is not a number`);
      const n = Number(t);
      checkRange(op, spec, n);
      return n;
    }
    case "expr": {
      relixExprKind.fromText?.(text);
      if (spec.shape !== undefined) checkClause(spec.shape, text, spec.name);
      return { expr: text };
    }
    default:
      return checkChoice(op, spec, text);
  }
}

/**
 * A choice parameter is one of its choices. The printer writes it as it is (a keyword, upper case), so a text that is not
 * one of them would be Relix text of the caller's own, and the words of the vocabulary check the choice before they get here.
 */
function checkChoice(op: OperatorSpec, spec: OperatorParamSpec, value: string): string {
  if (spec.type === "choice" && !(spec.choices ?? []).includes(value)) {
    throw invalid(
      spec.name,
      `${op.word}: '${spec.name}' is not one of ${(spec.choices ?? []).join(", ")}`,
      {
        value,
      },
    );
  }
  return value;
}

/**
 * The value of one argument. An optional parameter is written as text and empty text is an absent parameter (the
 * generator gives it the header `str=""`, see `isTextOptional` in the generator), so the result is undefined and the node
 * has no entry for it.
 */
function paramOf(
  op: OperatorSpec,
  index: number,
  item: Tagged | undefined,
): ParamValue | undefined {
  const spec = op.params[index];
  if (spec === undefined || item === undefined)
    throw invalid("args", `${op.word}: missing argument`);
  if (spec.optional === true && item.tag === "str") return optionalOf(op, spec, item.v as string);
  switch (item.tag) {
    case "ext": {
      if (item.kind !== "relix-expr") {
        throw invalid(
          spec.name,
          `${op.word}: '${spec.name}' takes an expression, not ${item.kind ?? "a value"}`,
        );
      }
      const text = (item.v as RelixExprPayload).text;
      if (spec.shape !== undefined) checkClause(spec.shape, text, spec.name);
      return { expr: text };
    }
    case "int": {
      const n = item.v as number | bigint;
      return typeof n === "bigint" && n >= -9007199254740991n && n <= 9007199254740991n
        ? Number(n)
        : n;
    }
    case "str":
      return checkChoice(op, spec, item.v as string);
    case "num":
    case "bool":
      return item.v as ParamValue;
    default:
      throw invalid(spec.name, `${op.word}: '${spec.name}' cannot take a ${item.tag}`);
  }
}

/** The node of an operator word. */
export function buildNode(name: string, args: readonly Tagged[]): RelationNode {
  const op = BY_WORD.get(name);
  if (op === undefined)
    throw new ForgeError({
      code: "E_INTERNAL",
      message: `unknown operator '${name}'`,
      detail: { source: "relix" },
    });
  if (op.browser === "no") {
    throw new ForgeError({
      code: "E_USER",
      message: `${op.keyword} is not available in the browser: it needs the solver (T13)`,
      detail: { source: "relix", op: op.word, reason: "not in the browser" },
    });
  }
  const kids = op.arity === "unary" ? 1 : 2;
  const children = args.slice(0, kids).map((a, i) => {
    if (a.tag !== "ext" || a.kind !== "relation") {
      throw invalid("args", `${op.word}: input ${i + 1} is not a relation`, { reason: "type" });
    }
    return a.v as RelationNode;
  });
  const params: Record<string, ParamValue> = {};
  op.params.forEach((p, i) => {
    const value = paramOf(op, i, args[kids + i]);
    if (value !== undefined) params[p.name] = value;
  });
  if (op.word === "cover" && params["exact"] === true) {
    throw invalid("exact", "COVER EXACT is not available in the browser", {
      constraint: "not in the browser (T13)",
    });
  }
  if (op.arity === "base-step") {
    const bound = String(params["name"] ?? "");
    for (const c of children) {
      for (const r of c.recurs) {
        if (r !== bound) {
          throw invalid("name", `relix:recur '${r}' matches no enclosing fix or iterate`, {
            value: r,
          });
        }
      }
    }
  }
  return makeNode({ op: op.word, params, children });
}

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "relix",
    "_node",
    "( args:list name:str -- ext{relation} )",
    (args: Tagged[], name: string) => buildNode(name, args),
    {
      doc: "Private. The node of an operator word: its relations and parameters in one list, and its row.",
      ...ENGINE_PRIMITIVE_OPTIONS,
    },
  ),
  definePrimitive(
    "relix",
    "_from",
    "( t:ext{table} name:str -- ext{relation} )",
    (table: { size: number }, name: string) =>
      makeNode({ op: "table", params: { name }, table: table as never, tableBytes: table.size }),
    { doc: "Private. A leaf for a table.", ...ENGINE_PRIMITIVE_OPTIONS },
  ),
  definePrimitive(
    "relix",
    "_inline",
    "( table:ext{relix-expr} -- ext{relation} )",
    (table: RelixExprPayload) => {
      checkClause("inline-table", table.text, "table");
      return makeNode({ op: "inline", params: { table: { expr: table.text } } });
    },
    { doc: "Private. A leaf for an inline table.", ...ENGINE_PRIMITIVE_OPTIONS },
  ),
  definePrimitive(
    "relix",
    "_generate",
    "( generator:str lo:int hi:int step:int -- ext{relation} )",
    (generator: string, lo: number | bigint, hi: number | bigint, step: number | bigint) => {
      // The name is written between quotes in a `source` statement: it is a bare word, as a generator's name is.
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(generator)) {
        throw invalid("generator", "the name of a generator is a bare word", { value: generator });
      }
      if (generator === "Range" && Number(step) < 1) {
        throw invalid("step", "the step of a Range is at least 1", { constraint: "step >= 1" });
      }
      return makeNode({
        op: "generator",
        params:
          generator === "Range"
            ? { generator, lo: String(lo), hi: String(hi), step: String(step) }
            : { generator },
      });
    },
    { doc: "Private. A leaf for a generator.", ...ENGINE_PRIMITIVE_OPTIONS },
  ),
  definePrimitive("relix", "_unit", "( -- ext{relation} )", () => makeNode({ op: "unit" }), {
    doc: "Private. The relation with one row and no columns.",
    ...ENGINE_PRIMITIVE_OPTIONS,
  }),
  definePrimitive("relix", "_empty", "( -- ext{relation} )", () => makeNode({ op: "empty" }), {
    doc: "Private. The relation with no rows and no columns.",
    ...ENGINE_PRIMITIVE_OPTIONS,
  }),
  definePrimitive(
    "relix",
    "_recur",
    "( name:str -- ext{relation} )",
    (name: string) => {
      if (name.trim() === "")
        throw invalid("name", "relix:recur needs the name of the enclosing fix or iterate");
      return makeNode({ op: "recur", params: { name } });
    },
    {
      doc: "Private. The accumulator of an enclosing fix or iterate.",
      ...ENGINE_PRIMITIVE_OPTIONS,
    },
  ),
  definePrimitive(
    "relix",
    "_run",
    "( r:ext{relation} limit:int -- ext{table} )",
    (r: RelationNode, limit: number | bigint) => session.run(r, Number(limit)),
    { doc: "Private. Runs a relation.", ...ENGINE_RUNNING_OPTIONS },
  ),
  definePrimitive(
    "relix",
    "_explain",
    "( r:ext{relation} format:str as-written:bool -- str )",
    (r: RelationNode, format: string, asWritten: boolean) => session.explain(r, format, asWritten),
    { doc: "Private. The plan of a relation.", ...ENGINE_RUNNING_OPTIONS },
  ),
  definePrimitive(
    "relix",
    "_optimized",
    "( r:ext{relation} rewrites:bool -- str )",
    (r: RelationNode, rewrites: boolean) => session.optimized(r, rewrites),
    { doc: "Private. The rewritten tree of a relation.", ...ENGINE_RUNNING_OPTIONS },
  ),
  definePrimitive(
    "relix",
    "_schema",
    "( r:ext{relation} -- ext{table} )",
    (r: RelationNode) => session.schema(r),
    { doc: "Private. The output columns of a relation.", ...ENGINE_RUNNING_OPTIONS },
  ),
  definePrimitive(
    "relix",
    "_text",
    "( r:ext{relation} spelling:str -- str )",
    (r: RelationNode, spelling: string) => session.text(r, spelling),
    {
      doc: "Private. The Relix text of a relation, normalised by the engine.",
      ...ENGINE_RUNNING_OPTIONS,
    },
  ),
  definePrimitive(
    "relix",
    "_parse",
    "( text:str -- ext{relation} )",
    (text: string) => session.parse(text),
    { doc: "Private. Parses Relix text into a relation.", ...ENGINE_RUNNING_OPTIONS },
  ),
];
