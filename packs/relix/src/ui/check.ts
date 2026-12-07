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
 * Tier 2 of the check of a `relix-expr` parameter (RELIX.md section 2.3; UI-TOOLKIT.md section 3.5), in the bake Worker.
 * `worker.ts` registers `checkRelixExpr` for the `ext.check` request. It never loads the engine: with none loaded the
 * answer is `unavailable`, and the page asks again after the next bake.
 *
 * Two questions are asked of the engine, in this order (RELIX.md section 2.3.1; `fragments/templates.ts`):
 *
 *  1. Syntax: `checkFragment(shape, text)`, which also refuses a clause that closes its template early. An answer with an
 *     offset is turned into a position by `fromFragmentAnswer` (UTF-16 to code points). The column-list rule "every item
 *     must be a column name" has no position, and the result has none.
 *  2. Schema: only when the syntax is right, the step has one data input whose columns are known, and the shape reads
 *     nothing but those columns. The clause is wrapped in the `script` form over an empty stand-in table with the input's
 *     columns, and `schema` analyses it. An analysis error is reported when the engine points inside the clause; one in the
 *     template, or with no position, is dropped, so that a check never says more than it knows. The `fl.*` functions the
 *     clause calls are declared on the check's session as the bake does (`declareFl`), so that they are not reported as
 *     unknown; with no exposure report an error that names one of them is dropped, and so is any answer when declaring fails.
 */
import type { ExtCheckAnswer, ExtCheckInput, ExtCheckRequest } from "@forge/ops";
import type { RelixWeb } from "../../engine/relix-web.mjs";
import { declareFl, flNamesIn, flReport } from "../fl-bridge/batch.js";
import { fragmentShapeOf } from "../fragments/lookup.js";
import { clausePosition, fromFragmentAnswer } from "../fragments/positions.js";
import { wrapFragment } from "../fragments/templates.js";
import type { FragmentShape } from "../fragments/templates.js";
import { OPERATORS } from "../operators.generated.js";

/**
 * The shapes whose names are all columns of the one input. The others hold names the clause makes itself (the unknowns of
 * `equations`, the aliases of `rename`) or text that is not an expression (`frame`, `inline-table`).
 */
export const SCHEMA_SHAPES: ReadonlySet<FragmentShape> = new Set<FragmentShape>([
  "cond",
  "proj",
  "group",
  "sort",
  "cols",
  "operand",
  "window-fn",
  "agg-call",
]);

/** The name of the stand-in relation in the wrapper. */
const STAND_IN = "_input";

/** Columns that the `window-fn` template reads on its own (`SORT _k AS _o`). */
const TEMPLATE_COLUMNS = ["_k"] as const;

const ENGINE_TYPES: ReadonlySet<string> = new Set([
  "NUMBER",
  "STRING",
  "BOOLEAN",
  "DATE",
  "TIME",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "DURATION",
  "ANY",
]);

/** The engine type of a column of a schema, as the bake reports it (`int`, `str`, ... of a table, or an engine type). */
export function engineTypeOfSchema(type: string): string {
  const upper = type.toUpperCase();
  if (ENGINE_TYPES.has(upper)) return upper;
  switch (type) {
    case "int":
    case "num":
      return "NUMBER";
    case "str":
      return "STRING";
    case "bool":
      return "BOOLEAN";
    default:
      // A type this module does not know is not a reason to refuse a clause.
      return "ANY";
  }
}

function arityOf(op: string): string | undefined {
  const word = op.startsWith("relix:") ? op.slice("relix:".length) : op;
  return OPERATORS.find((o) => o.word === word)?.arity;
}

interface Reply {
  readonly ok: boolean;
  readonly error?: {
    readonly kind?: string;
    readonly message?: string;
    readonly line?: number;
    readonly column?: number;
    readonly offset?: number;
  };
}

function parseReply(text: string): Reply {
  try {
    return JSON.parse(text) as Reply;
  } catch {
    return { ok: false, error: { kind: "internal" } };
  }
}

function inputWithSchema(request: ExtCheckRequest): ExtCheckInput | undefined {
  const inputs = request.inputs ?? [];
  if (inputs.length !== 1) return undefined;
  const only = inputs[0] as ExtCheckInput;
  return only.schema !== undefined && only.schema.length > 0 ? only : undefined;
}

/** Whether an engine message names one of the `fl.*` functions the clause calls. */
function namesFlCall(message: string, text: string): boolean {
  const lower = message.toLowerCase();
  return flNamesIn(text).some((n) => lower.includes(n));
}

/** The analysis of the clause over the columns of its input: an answer only when the engine points inside the clause. */
function schemaCheck(
  engine: RelixWeb,
  shape: FragmentShape,
  request: ExtCheckRequest,
  input: ExtCheckInput,
): ExtCheckAnswer | null {
  const opened = parseReply(engine.open()) as Reply & { session?: number };
  if (!opened.ok || typeof opened.session !== "number") return null;
  const session = opened.session;
  try {
    const have = new Set((input.schema ?? []).map((c) => c.name));
    const columns = (input.schema ?? []).map((c) => ({
      name: c.name,
      type: engineTypeOfSchema(c.type),
    }));
    for (const name of TEMPLATE_COLUMNS)
      if (!have.has(name)) columns.push({ name, type: "NUMBER" });
    if (!parseReply(engine.registerTable(session, STAND_IN, { columns, rows: [] })).ok) return null;
    const wrapped = wrapFragment(shape, request.text, { form: "script", input: STAND_IN });
    // The `fl.*` functions the clause calls are declared as the bake does; a name that is not an exposed op stays unknown.
    try {
      declareFl(engine, session, request.text);
    } catch {
      return null;
    }
    const reply = parseReply(engine.schema(session, wrapped.source));
    if (reply.ok) return { status: "ok" };
    const e = reply.error ?? {};
    // With no exposure report (no runtime yet) every `fl.*` call is undeclared: an error about one says nothing.
    if (flReport() === null && namesFlCall(e.message ?? "", request.text)) return null;
    if (e.kind !== "analysis" || e.line === undefined || e.column === undefined) return null;
    const at = clausePosition(wrapped, request.text, e.line, e.column);
    if (at.region !== "inside") return null;
    return {
      status: "invalid",
      message: e.message ?? "the engine could not analyse the clause",
      line: at.line,
      column: at.column,
    };
  } finally {
    engine.close(session);
  }
}

/** The answer of the `ext.check` of a `relix-expr`. `engine` is the engine when it is loaded, else null. */
export function checkRelixExpr(request: ExtCheckRequest, engine: RelixWeb | null): ExtCheckAnswer {
  const shape = fragmentShapeOf(request.op, request.param);
  if (shape === undefined) return { status: "ok" };
  if (engine === null) return { status: "unavailable", reason: "engine-not-loaded" };
  const syntax = parseReply(engine.checkFragment(shape, request.text));
  if (!syntax.ok) {
    const r = fromFragmentAnswer(request.text, syntax as Parameters<typeof fromFragmentAnswer>[1]);
    return r.ok
      ? { status: "ok" }
      : {
          status: "invalid",
          message: r.message,
          ...(r.line !== undefined ? { line: r.line } : {}),
          ...(r.column !== undefined ? { column: r.column } : {}),
        };
  }
  const input = inputWithSchema(request);
  if (input === undefined || !SCHEMA_SHAPES.has(shape) || arityOf(request.op) !== "unary") {
    return { status: "ok" };
  }
  return schemaCheck(engine, shape, request, input) ?? { status: "ok" };
}
