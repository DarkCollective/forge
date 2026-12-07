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
import { ForgeError, bool, str } from "@forge/lang";
import type { ErrorCode, ForgeRuntime } from "@forge/lang";
import { noSuchInputDetail, noSuchInputMessage } from "@forge/ops";
import type { ExtCountAnswer, ExtCountContext } from "@forge/ops";
import type { RelixWeb, RelixWebLimits } from "../engine/relix-web.mjs";
import { currentBake, loadEngine, runLimits } from "./engine.js";
import { assertStatements } from "./guard.js";
import {
  declareFl,
  discoverBatchReplay,
  flLimits,
  isKnownCode,
  makeResolver,
  noteLoop,
  stopCheck,
} from "./fl-bridge/batch.js";
import type { LoopResult, StopSource } from "./fl-bridge/batch.js";
import { originOf, siteOfColumn, stepOfCall, unknownColumnOf } from "./fl-bridge/origins.js";
import { fromEngineResult } from "./interchange/from-engine.js";
import { engineTypeOf, toEngineTable } from "./interchange/to-engine.js";
import { keepColumns, wasAnalysed } from "./kinds/relation/columns.js";
import type { Column } from "./kinds/relation/columns.js";
import { tabNamesOf } from "./kinds/relation/free-names.js";
import { makeNode } from "./kinds/relation/node.js";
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
      // A refusal of a limit names the knob (`maxFlCalls`, `timeout`, ...), as the engine's `limit` field has it.
      ...(typeof e["limit"] === "string" ? { limit: e["limit"] } : {}),
      relix: {
        kind: e.kind ?? "internal",
        message,
        ...(e.line !== undefined ? { line: e.line } : {}),
        ...(e.column !== undefined ? { column: e.column } : {}),
      },
    },
  });
}

/**
 * An analysis error that names a column which is not there says which operator found it and not which step wrote it: the
 * engine reads the printed script. The step and the parameter that hold the name are added to the message and to the detail
 * (`stepPath`, `param`, `column`), so the user sees where to look.
 */
export function locateColumn(e: unknown, root: RelationNode): unknown {
  if (!(e instanceof ForgeError) || e.detail["source"] !== "relix") return e;
  const column = unknownColumnOf(e.message);
  if (column === undefined) return e;
  const site = siteOfColumn(root, column, e.message);
  if (site === undefined) return e;
  const where = `in the "${site.param}" parameter of the relix:${site.op} step`;
  return e.with({
    message: `${e.message} (${where})`,
    detail: {
      ...e.detail,
      column,
      param: site.param,
      ...(site.step === undefined ? {} : { stepPath: site.step }),
    },
  });
}

function reply(text: string): { [key: string]: unknown } {
  const r = JSON.parse(text) as Reply;
  if (!r.ok) throw engineError(r.error);
  return r;
}

// ---------------------------------------------------------------------------------------------
// Input tabs (RELIX.md sections 3.1 and 7.4)
// ---------------------------------------------------------------------------------------------

let tabRuntime: ForgeRuntime | null = null;

/** Called by `activate`: the runtime that reads an input tab, with the word `relix:input`, for a `tab` leaf. */
export function setTabHost(runtime: ForgeRuntime | null): void {
  tabRuntime = runtime;
}

/** What a leaf read of its tab: kept with the leaf, so that a count after the bake reads nothing again. */
const tabTables = new WeakMap<RelationNode, Map<string, unknown>>();

/** The error of a tab that could not be read, at the step that built the leaf (RELIX.md section 7.4). */
function tabError(
  name: string,
  leaf: RelationNode,
  e: { code: string; message: string; detail?: unknown },
): ForgeError {
  const inner =
    typeof e.detail === "object" && e.detail !== null ? (e.detail as Record<string, unknown>) : {};
  const step = originOf(leaf);
  return new ForgeError({
    code: e.code as ErrorCode,
    message: e.message,
    detail: {
      ...inner,
      source: "relix",
      param: "tab",
      tab: name,
      ...(step === undefined ? {} : { stepPath: step }),
    },
  });
}

/** Reads one input tab as `relix:input` does (CSV with a header row), and answers its table. */
async function readTab(name: string, leaf: RelationNode): Promise<unknown> {
  if (tabRuntime === null) {
    throw tabError(name, leaf, {
      code: "E_PARAM_INVALID",
      message: noSuchInputMessage(name),
      detail: noSuchInputDetail(name, []),
    });
  }
  const bake = currentBake();
  const res = await tabRuntime.call("relix:input", [str(""), str(name), str("csv"), bool(true)], {
    ...(bake === null
      ? {}
      : {
          signal: bake.signal,
          ...(bake.abortFlag === null ? {} : { abortFlag: bake.abortFlag }),
          limits: { maxSteps: bake.limits.maxSteps },
        }),
  });
  if (!res.ok) throw tabError(name, leaf, res.error);
  const top = res.stack[res.stack.length - 1];
  const node = top?.tag === "ext" && top.kind === "relation" ? (top.v as RelationNode) : null;
  if (node === null || node.table === null) {
    throw tabError(name, leaf, {
      code: "E_INTERNAL",
      message: `relix:input left no table for the tab '${name}'`,
    });
  }
  return node.table;
}

/**
 * The input tabs a relation reads, by the name its text uses: every `tab` leaf and every free name of a `text` leaf, unless
 * a table of the relation has that name. A name that no tab has is `E_PARAM_INVALID` (`param: "tab"`, `reason:
 * "no-such-input"`), reported at the step that built the leaf.
 */
async function resolveTabs(root: RelationNode): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  const seen = new Set<RelationNode>();
  const leaves: { name: string; leaf: RelationNode }[] = [];
  const visit = (n: RelationNode): void => {
    if (seen.has(n)) return;
    seen.add(n);
    for (const name of tabNamesOf(n)) leaves.push({ name, leaf: n });
    for (const c of n.children) visit(c);
  };
  visit(root);
  for (const { name, leaf } of leaves) {
    if (root.named.has(name)) continue;
    let kept = tabTables.get(leaf);
    if (kept === undefined) {
      kept = new Map();
      tabTables.set(leaf, kept);
    }
    let table = kept.get(name) ?? out.get(name);
    if (table === undefined) {
      table = await readTab(name, leaf);
      kept.set(name, table);
    }
    out.set(name, table);
  }
  return out;
}

/**
 * The `ForgeError` of an FL error that the final run read (RELIX.md section 7.5): the FL error's own code and message, its
 * detail plus `via`, `function` and `arguments`, and `stepPath`, the step whose clause holds the call (the worker puts it in
 * the error's `path`). The function is read in the printed script, in printing order, from the relation the run was built from.
 */
function flFailure(e: EngineError, root: RelationNode | null): ForgeError {
  const fe = (e["flError"] ?? {}) as { code?: unknown; message?: unknown; detail?: unknown };
  const code = isKnownCode(fe.code) ? fe.code : isKnownCode(e.code) ? e.code : "E_USER";
  const message =
    typeof fe.message === "string" ? fe.message : (e.message ?? "an fl function failed");
  const fn = typeof e["function"] === "string" ? e["function"] : "";
  const inner =
    typeof fe.detail === "object" && fe.detail !== null
      ? (fe.detail as Record<string, unknown>)
      : {};
  const step = root === null || fn === "" ? undefined : stepOfCall(root, fn);
  return new ForgeError({
    code,
    message,
    detail: {
      ...inner,
      source: "relix",
      relix: { kind: "fl", message },
      via: "relix",
      function: fn,
      arguments: e["arguments"] ?? [],
      ...(step === undefined ? {} : { stepPath: step }),
    },
  });
}

/** The limits of the engine for the bake in progress: its deadline, and the result cap of the pack. */
function limitsFor(extra: RelixWebLimits = {}): RelixWebLimits {
  return {
    ...runLimits(),
    maxResultRows: MAX_RESULT_ROWS,
    maxFlCalls: flLimits().maxCalls,
    ...extra,
  };
}

/** What stops FL calls made for the bake in progress. */
function bakeStop(): StopSource {
  const bake = currentBake();
  return {
    ...(bake === null ? {} : { signal: bake.signal }),
    abortFlag: bake?.abortFlag ?? null,
    deadlineAt: bake?.deadlineAt ?? null,
    maxSteps: bake?.limits.maxSteps ?? Number.MAX_SAFE_INTEGER,
  };
}

/**
 * One run of a script over a session. A session that declares no `fl` function is one engine call, as it always was. One that
 * does goes through the loop of section 6.5, and the answer is the last run's, the one with no misses; an FL error that run
 * read is raised as the error of section 7.5.
 */
async function runOnce(
  engine: Awaited<ReturnType<typeof loadEngine>>,
  session: number,
  plan: ScriptPlan,
  root: RelationNode,
  options: { limit?: number } | null,
  fl: readonly unknown[],
  stop: StopSource,
): Promise<{ [key: string]: unknown }> {
  if (fl.length === 0) return reply(engine.run(session, plan.script, options));
  const done: LoopResult = await discoverBatchReplay({
    run: () => engine.run(session, plan.script, { ...(options ?? {}), limits: limitsFor() }),
    fill: (entries) => {
      const r = JSON.parse(engine.flFill(session, entries as never)) as Reply;
      if (!r.ok) throw engineError(r.error);
    },
    resolve: makeResolver(stop),
    checkStop: () => stopCheck(stop),
    maxRounds: flLimits().maxRounds,
  });
  noteLoop(done);
  const r = done.reply as unknown as Reply;
  if (!r.ok) throw r.error.kind === "fl" ? flFailure(r.error, root) : engineError(r.error);
  return r;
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

/**
 * The third layer of RELIX.md section 11.2 (`guard.ts`): the printed script holds exactly the declarations the plan has and
 * the one query, or nothing is run.
 */
export function assertPlannedScript(engine: RelixWeb, plan: ScriptPlan): void {
  assertStatements(engine, plan.script, plan.declarations.length);
}

/**
 * Runs `use` over an open engine session with the relation's tables registered and the `fl` functions the script calls
 * declared (RELIX.md section 6.3). The session is closed when `use` has finished, a promise included.
 */
async function withSession<T>(
  root: RelationNode,
  limits: RelixWebLimits,
  use: (
    api: Awaited<ReturnType<typeof loadEngine>>,
    session: number,
    plan: ScriptPlan,
    fl: readonly unknown[],
  ) => T | Promise<T>,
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
  assertPlannedScript(engine, plan);
  const tabs = await resolveTabs(root);
  const opened = reply(engine.open({ limits })) as { session: number };
  try {
    for (const t of plan.tables) {
      registerTable(engine, opened.session, t.name, t.table);
    }
    for (const [name, table] of tabs) registerTable(engine, opened.session, name, table);
    const fl = declareFl(engine, opened.session, plan.script);
    return await use(engine, opened.session, plan, fl);
  } catch (e) {
    throw locateColumn(e, root);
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
  return withSession(root, limitsFor(), async (engine, session, plan, fl) => {
    const options = limit > 0 ? { limit: Math.min(limit, MAX_RESULT_ROWS) } : null;
    const r = (await runOnce(engine, session, plan, root, options, fl, bakeStop())) as {
      results: Result[];
    };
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
  assertPlannedScript(engine, plan);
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

// ---------------------------------------------------------------------------------------------
// Per-step schema and counts (R8)
// ---------------------------------------------------------------------------------------------

/** The type of a column as the per-step schema names it: the table kind's names where they say the same thing. */
export function schemaTypeOf(engineType: string): string {
  switch (engineType) {
    case "NUMBER":
      return "num";
    case "STRING":
      return "str";
    case "BOOLEAN":
      return "bool";
    default:
      return engineType.toLowerCase();
  }
}

/** A table with its columns and no rows: all that an analysis reads of a leaf (the types, not the data). */
function standInOf(table: {
  readonly columns: readonly {
    readonly name: string;
    readonly type: string;
    readonly origin?: string;
    readonly json?: true;
  }[];
}): { columns: { name: string; type: string }[]; rows: unknown[][] } {
  return {
    columns: table.columns.map((c) => ({
      name: c.name,
      type: engineTypeOf({
        name: c.name,
        type: c.json === true ? "json" : c.type,
        ...(c.origin === undefined ? {} : { origin: c.origin }),
      }),
    })),
    rows: [],
  };
}

/**
 * The output columns of a relation by analysis alone (`schema` of the engine): the leaf tables are registered with their
 * columns and no rows, so nothing is read and nothing runs. Null when the engine says no (an unknown name, a name that is
 * an input tab, an error): a schema that is not known is not an error of the step.
 */
function analyse(
  engine: RelixWeb,
  root: RelationNode,
  tabs: ReadonlyMap<string, unknown>,
): Column[] | null {
  if (root.recurs.length > 0) return null;
  let plan: ScriptPlan;
  try {
    plan = planScript(root);
    assertPlannedScript(engine, plan);
  } catch {
    return null;
  }
  const opened = JSON.parse(engine.open({ limits: limitsFor() })) as Reply;
  if (!opened.ok) return null;
  const id = opened["session"] as number;
  try {
    for (const t of plan.tables) {
      const stand = standInOf(t.table as Parameters<typeof standInOf>[0]);
      if (!(JSON.parse(engine.registerTable(id, t.name, stand)) as Reply).ok) return null;
    }
    for (const [name, table] of tabs) {
      const stand = standInOf(table as Parameters<typeof standInOf>[0]);
      if (!(JSON.parse(engine.registerTable(id, name, stand)) as Reply).ok) return null;
    }
    declareFl(engine, id, plan.script);
    const r = JSON.parse(engine.schema(id, plan.script)) as Reply;
    if (!r.ok) return null;
    const results = r["results"] as { columns?: { name: string; type: string }[] }[] | undefined;
    const cols = results?.[results.length - 1]?.columns;
    return cols === undefined
      ? null
      : cols.map((c) => ({ name: c.name, type: schemaTypeOf(c.type) }));
  } finally {
    engine.close(id);
  }
}

/**
 * Makes the columns of a relation known to the kind's `schema` (R8). It is called by the worker only when a step has left a
 * relation, so the engine is loaded here and nowhere else on account of a schema: a bake that makes no relation never
 * reaches it. It does not throw; a relation that cannot be analysed keeps no columns.
 */
export async function prepareColumns(root: RelationNode): Promise<void> {
  if (wasAnalysed(root)) return;
  let engine: RelixWeb;
  try {
    engine = await loadEngine();
  } catch {
    return; // not kept: a later bake asks again
  }
  let tabs: Map<string, unknown>;
  try {
    tabs = await resolveTabs(root);
  } catch {
    keepColumns(root, null); // a tab that is not there is the run's error, not the schema's
    return;
  }
  keepColumns(root, analyse(engine, root, tabs));
}

/** The limits of RELIX.md section 8.1 for an untrusted bake, which a count is held to (the time is the deadline's). */
export const COUNT_LIMITS = {
  maxInputCells: 2_000_000,
  maxMaterializedRows: 1_000_000,
  maxProcessedRows: 50_000_000,
  maxFixpointRounds: 10_000,
  maxResultRows: 1,
} as const;

/** The count of a cell the engine returned for `COUNT(*)`: a number, or the text of one, or a tagged one. */
function countOf(cell: unknown): number | null {
  const v = typeof cell === "object" && cell !== null ? (cell as { v?: unknown }).v : cell;
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * The number of rows of a relation, by a count query over it (`γ COUNT(*) → n (R)`, RELIX.md RQ2). The relation is run, so
 * the leaf tables are registered with their data; the query is held to the limits of section 8.1 and to the deadline of the
 * context, and stops when its flag is set. Every failure is an answer, never a throw.
 */
export async function countRows(
  root: RelationNode,
  context: ExtCountContext,
): Promise<ExtCountAnswer> {
  const counted = makeNode({
    op: "group",
    params: { spec: { expr: "COUNT(*) -> n" } },
    children: [root],
  });
  try {
    const engine = await loadEngine();
    const left = Math.max(1, Math.ceil(context.deadlineAt - Date.now()));
    engine.setCancelFlag(context.abortFlag);
    try {
      const stop: StopSource = {
        abortFlag: context.abortFlag,
        deadlineAt: context.deadlineAt,
        maxSteps: context.limits.maxSteps,
      };
      return await withSession(
        counted,
        { ...COUNT_LIMITS, timeoutMs: left },
        async (api, id, plan, fl) => {
          const r = (await runOnce(api, id, plan, counted, { limit: 1 }, fl, stop)) as {
            results: Result[];
          };
          const last = r.results[r.results.length - 1];
          const n = countOf(last?.rows[0]?.[0]);
          if (n === null)
            throw engineError({ kind: "internal", message: "the count was not a number" });
          return { status: "ok", rows: n } as const;
        },
      );
    } finally {
      engine.setCancelFlag(null);
    }
  } catch (e) {
    const f = e instanceof ForgeError ? e : engineError({ kind: "internal", message: String(e) });
    return { status: "failed", code: f.code, message: f.message };
  }
}
