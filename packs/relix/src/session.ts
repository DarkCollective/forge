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
 * Tables cross through the public text form of the `table` kind (`getExtKind("table")`, the faithful JSON of D2), because
 * `@forge/ops` does not export the payload. A NUMBER becomes an `int` column when every value is integral and fits 64 bits,
 * a `num` column when every value survives a double, and otherwise a `str` column of the exact decimal text. Dates, times,
 * timestamps and durations are `str` columns of their ISO text, and a struct or an array is a `str` column of JSON: the
 * `origin` annotation and the `json` column kind that RELIX.md section 2.1 asks of the table are R4's.
 */
import { ForgeError, getExtKind } from "@forge/lang";
import type { RelixWebLimits } from "../engine/relix-web.mjs";
import { loadEngine, runLimits } from "./engine.js";
import { planScript } from "./kinds/relation/print.js";
import type { ScriptPlan } from "./kinds/relation/print.js";
import type { RelationNode } from "./kinds/relation/node.js";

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
// Tables
// ---------------------------------------------------------------------------------------------

interface Faithful {
  columns: { name: string; type: string }[];
  rows: unknown[][];
}

function tableKind() {
  const kind = getExtKind("table");
  if (kind === undefined) {
    throw new ForgeError({
      code: "E_INTERNAL",
      message: "the table kind is not registered",
      detail: { source: "relix" },
    });
  }
  return kind;
}

/** A `table` payload as the engine's `TableJson` (RELIX.md section 5.2). */
export function toEngineTable(table: unknown): {
  columns: { name: string; type: string }[];
  rows: unknown[][];
} {
  const f = JSON.parse(tableKind().toText(table, Number.POSITIVE_INFINITY)) as Faithful;
  const columns = f.columns.map((c) => ({
    name: c.name,
    type: c.type === "str" ? "STRING" : c.type === "bool" ? "BOOLEAN" : "NUMBER",
  }));
  const rows = f.rows.map((row) =>
    row.map((cell) => (typeof cell === "number" ? String(cell) : cell)),
  );
  return { columns, rows };
}

/** Plain decimal text: no exponent, no trailing zeros, no `-0`. */
export function plainDecimal(text: string): string {
  const m = /^(-?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(text.trim());
  if (m === null) return text;
  let digits = (m[2] as string) + (m[3] ?? "");
  let scale = (m[3] ?? "").length - Number(m[4] ?? 0);
  if (scale < 0) {
    digits += "0".repeat(-scale);
    scale = 0;
  }
  let int = digits.slice(0, digits.length - scale) || "0";
  let frac = digits.slice(digits.length - scale).padStart(scale, "0");
  frac = frac.replace(/0+$/, "");
  int = int.replace(/^0+(?=\d)/, "");
  const negative = m[1] === "-" && (int !== "0" || frac !== "");
  return `${negative ? "-" : ""}${int}${frac === "" ? "" : `.${frac}`}`;
}

const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const INT64_MAX = (1n << 63n) - 1n;
const INT64_MIN = -(1n << 63n);

interface Col {
  name: string;
  type: string;
  cells: unknown[];
}

/** Unwraps a tagged cell of an `ANY` column (`{"k":"NUMBER","v":"3.25"}`) to its kind and value. */
function tagged(cell: unknown): { k: string; v: unknown } | null {
  if (cell !== null && typeof cell === "object" && !Array.isArray(cell)) {
    const o = cell as { k?: unknown; v?: unknown };
    if (typeof o.k === "string" && "v" in o && Object.keys(o).length === 2)
      return { k: o.k, v: o.v };
  }
  return null;
}

/** One column of an engine result as a column of the faithful form of a table: its type and its JSON cells. */
function columnOf(col: Col): { type: string; cells: unknown[] } {
  let type = col.type;
  let cells = col.cells;
  if (type === "ANY") {
    const kinds = new Set<string>();
    let allTagged = true;
    for (const c of cells) {
      if (c === null) continue;
      const t = tagged(c);
      if (t === null) allTagged = false;
      else kinds.add(t.k);
    }
    if (allTagged && kinds.size === 1) {
      type = [...kinds][0] as string;
      cells = cells.map((c) => (c === null ? null : (tagged(c) as { v: unknown }).v));
    } else {
      // A number keeps its exact decimal text as the JSON number; the rest is canonical JSON.
      cells = cells.map((c) => {
        if (c === null) return null;
        const t = tagged(c);
        if (t === null) return JSON.stringify(c);
        return t.k === "NUMBER" ? plainDecimal(String(t.v)) : JSON.stringify(t.v);
      });
      return { type: "str", cells };
    }
  }
  switch (type) {
    case "NUMBER": {
      const plain = cells.map((c) => (c === null ? null : plainDecimal(String(c))));
      const present = plain.filter((c): c is string => c !== null);
      if (present.every((t) => /^-?\d+$/.test(t))) {
        const fits = present.every((t) => {
          const n = BigInt(t);
          return n >= INT64_MIN && n <= INT64_MAX;
        });
        if (fits) {
          return {
            type: "int",
            cells: plain.map((t) => {
              if (t === null) return null;
              const n = BigInt(t);
              return n >= -SAFE && n <= SAFE ? Number(n) : t;
            }),
          };
        }
      } else if (
        present.every((t) => Number.isFinite(Number(t)) && plainDecimal(String(Number(t))) === t)
      ) {
        return { type: "num", cells: plain.map((t) => (t === null ? null : Number(t))) };
      }
      return { type: "str", cells: plain };
    }
    case "BOOLEAN":
      return { type: "bool", cells };
    case "STRING":
    case "DATE":
    case "TIME":
    case "TIMESTAMP":
    case "TIMESTAMPTZ":
    case "DURATION":
      return { type: "str", cells };
    default:
      // STRUCT, ARRAY and anything else: canonical JSON text.
      return {
        type: "str",
        cells: cells.map((c) =>
          c === null ? null : typeof c === "string" ? c : JSON.stringify(c),
        ),
      };
  }
}

/** An engine result (`columns`, `rows`) as a `table` payload. */
export function fromEngineResult(
  columns: { name: string; type: string }[],
  rows: unknown[][],
): unknown {
  const built = columns.map((c, i) =>
    columnOf({ name: c.name, type: c.type, cells: rows.map((r) => r[i] ?? null) }),
  );
  const faithful = {
    columns: columns.map((c, i) => ({ name: c.name, type: (built[i] as { type: string }).type })),
    rows: rows.map((_r, ri) => built.map((b) => b.cells[ri])),
  };
  return tableKind().fromText?.(JSON.stringify(faithful));
}

// ---------------------------------------------------------------------------------------------
// Terminals
// ---------------------------------------------------------------------------------------------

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
      reply(engine.registerTable(opened.session, t.name, toEngineTable(t.table)));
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
