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
 * The session: what a terminal does with a relation (RELIX.md sections 1.2, 5 and 7). It prints the relation to a script
 * (`print.ts`), opens an engine session, registers the table leaves, makes the one engine call, closes the session, and
 * turns the answer into a Forge value or a `ForgeError`. A session lives for one call; registering once per bake is R9's.
 *
 * Tables cross through `interchange/` (RELIX.md sections 5 and 2.1): the `origin` annotation and the `json` column of the
 * `table` kind carry the types that a plain column cannot, and the column table is at the head of `to-engine.ts` and
 * `from-engine.ts`.
 */
import { ForgeError } from "@forge/lang";
import type { RelixWebLimits } from "../engine/relix-web.mjs";
import { loadEngine, runLimits } from "./engine.js";
import { fromEngineResult } from "./interchange/from-engine.js";
import { toEngineTable } from "./interchange/to-engine.js";
import { planScript } from "./kinds/relation/print.js";
import type { ScriptPlan } from "./kinds/relation/print.js";
import type { RelationNode } from "./kinds/relation/node.js";

export { plainDecimal } from "./interchange/decimal.js";
export { fromEngineResult } from "./interchange/from-engine.js";
export { toEngineTable } from "./interchange/to-engine.js";

/** The pack's row limit of one result (RELIX.md section 8.1). */
export const MAX_RESULT_ROWS = 100_000;

interface EngineError {
  readonly kind?: string;
  readonly code?: string;
  readonly message?: string;
  readonly line?: number;
  readonly column?: number;
  readonly [key: string]: unknown;
}

type Reply = { ok: true; [key: string]: unknown } | { ok: false; error: EngineError };

const CODES = new Set([
  "E_COERCE",
  "E_INTERNAL",
  "E_USER",
  "E_ABORTED",
  "E_LIMIT_TIME",
  "E_LIMIT_TOTAL",
  "E_LIMIT_VALUE",
  "E_LIMIT_STEPS",
  "E_PARAM_INVALID",
]);

/** The `ForgeError` of an engine failure (RELIX.md section 7.1): the engine's code, and its text in `detail.relix`. */
export function engineError(e: EngineError): ForgeError {
  const code = typeof e.code === "string" && CODES.has(e.code) ? e.code : "E_INTERNAL";
  const message = e.message ?? "the Relix engine failed";
  return new ForgeError({
    code: code as never,
    message,
    detail: {
      source: "relix",
      relix: {
        kind: e.kind ?? "internal",
        message,
        ...(e.line !== undefined ? { line: e.line } : {}),
        ...(e.column !== undefined ? { column: e.column } : {}),
      },
    },
  });
}

function reply(text: string): { [key: string]: unknown } {
  const r = JSON.parse(text) as Reply;
  if (!r.ok) throw engineError(r.error);
  return r;
}

/** The limits of the engine for the bake in progress: its deadline, and the result cap of the pack. */
function limitsFor(extra: RelixWebLimits = {}): RelixWebLimits {
  return { ...runLimits(), maxResultRows: MAX_RESULT_ROWS, ...extra };
}

// ---------------------------------------------------------------------------------------------
// Terminals
// ---------------------------------------------------------------------------------------------

/**
 * Registers a table with the engine. A cell that does not parse under its column's `origin` is `E_COERCE` that names the
 * column and the row (RELIX.md section 5.2); the engine words it as a parameter error of the registered table.
 */
function registerTable(
  engine: Awaited<ReturnType<typeof loadEngine>>,
  session: number,
  name: string,
  table: unknown,
): void {
  const r = JSON.parse(engine.registerTable(session, name, toEngineTable(table))) as Reply;
  if (r.ok) return;
  const cell = /row (\d+), column '([^']*)'/.exec(r.error.message ?? "");
  if (cell === null) throw engineError(r.error);
  throw new ForgeError({
    code: "E_COERCE",
    message: `${r.error.message}`,
    detail: {
      source: "relix",
      table: name,
      row: Number(cell[1]),
      column: cell[2] as string,
      relix: { kind: r.error.kind ?? "input", message: r.error.message ?? "" },
    },
  });
}

/** Runs `use` over an open engine session with the relation's tables registered. */
async function withSession<T>(
  root: RelationNode,
  limits: RelixWebLimits,
  use: (api: Awaited<ReturnType<typeof loadEngine>>, session: number, plan: ScriptPlan) => T,
): Promise<T> {
  if (root.recurs.length > 0) {
    throw new ForgeError({
      code: "E_PARAM_INVALID",
      message: `relix:recur '${root.recurs[0]}' is outside a fix or iterate that names it`,
      detail: { source: "relix", param: "name", value: root.recurs[0] },
    });
  }
  const engine = await loadEngine();
  const plan = planScript(root);
  const opened = reply(engine.open({ limits })) as { session: number };
  try {
    for (const t of plan.tables) {
      registerTable(engine, opened.session, t.name, t.table);
    }
    return use(engine, opened.session, plan);
  } finally {
    engine.close(opened.session);
  }
}

interface Result {
  columns: { name: string; type: string }[];
  rows: unknown[][];
}

/** `relix:run`: executes the query. `limit` 0 is the pack's row limit. */
export function run(root: RelationNode, limit: number): Promise<unknown> {
  return withSession(root, limitsFor(), (engine, session, plan) => {
    const options = limit > 0 ? { limit: Math.min(limit, MAX_RESULT_ROWS) } : null;
    const r = reply(engine.run(session, plan.script, options)) as { results: Result[] };
    const last = r.results[r.results.length - 1];
    if (last === undefined)
      throw engineError({ kind: "internal", message: "the query gave no result" });
    return fromEngineResult(last.columns, last.rows);
  });
}

/** `relix:explain`. */
export function explain(root: RelationNode, format: string, asWritten: boolean): Promise<string> {
  return withSession(root, limitsFor(), (engine, session, plan) => {
    const r = reply(engine.explain(session, plan.script, { format, asWritten })) as {
      results: { text?: string; plan?: unknown }[];
    };
    const one = r.results[r.results.length - 1];
    return format === "json" ? JSON.stringify(one?.plan ?? null) : (one?.text ?? "");
  });
}

/** `relix:optimized`. */
export function optimized(root: RelationNode, rewrites: boolean): Promise<string> {
  return withSession(root, limitsFor(), (engine, session, plan) => {
    const r = reply(engine.optimized(session, plan.script, { rewrites })) as {
      results: { text: string; rewrites?: { code: string; detail: string }[] }[];
    };
    const one = r.results[r.results.length - 1];
    let text = one?.text ?? "";
    if (rewrites) {
      const lines = (one?.rewrites ?? []).map((w) => `${w.code}: ${w.detail}`);
      text += `\n\n-- rewrites\n${lines.join("\n")}`;
    }
    return text;
  });
}

/** `relix:schema`: one row per output column, as `relix.schema` has them. */
export function schema(root: RelationNode): Promise<unknown> {
  return withSession(root, limitsFor(), (engine, session, plan) => {
    const r = reply(engine.schema(session, plan.script)) as {
      results: { columns: { name: string; type: string; ordinal: number }[] }[];
    };
    const cols = r.results[r.results.length - 1]?.columns ?? [];
    return fromEngineResult(
      [
        { name: "name", type: "STRING" },
        { name: "type", type: "STRING" },
        { name: "ordinal", type: "NUMBER" },
      ],
      cols.map((c) => [c.name, c.type, String(c.ordinal)]),
    );
  });
}

/** `relix:>text`: the text of the relation normalised by the engine's printer, in the chosen spelling. */
export async function text(root: RelationNode, spelling: string): Promise<string> {
  const engine = await loadEngine();
  const plan = planScript(root);
  const r = reply(engine.print(plan.script, { mode: "script", spelling })) as { text: string };
  // The script's last statement is the query; an expression with no statements reads back as the query alone.
  const body = r.text.trimEnd();
  if (plan.declarations.length > 0) return body;
  const m = /^query \{ ([\s\S]*) \};?$/.exec(body);
  return m === null ? body : (m[1] as string);
}

/** `relix:parse`: Relix text to a relation, checked by the engine. */
export async function parse(source: string): Promise<RelationNode> {
  const engine = await loadEngine();
  const kind = (await import("./kinds/relation/kind.js")).relationKind;
  void engine;
  return kind.fromText?.(source) as RelationNode;
}
