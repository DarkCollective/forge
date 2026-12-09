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
 * From a decomposed script to recipe steps (RELIX.md section 9.2, steps 3 to 5). One walk does both jobs of the importer: it
 * writes the steps of a query, and it collects what the dialog needs to ask about it (the relation names the script does not
 * define, the expressions that have no step, the notes), so that what is shown and what is built cannot disagree.
 *
 * The walk is the inverse of "View as Relix" (`view/build.ts`). At each binary node the left child continues the main line
 * (`pipe: "left"`) and the right child becomes a slot lane; at a `fix` or `iterate` node the base child continues the main
 * line (`pipe: "base"`) and the step child becomes the `step` lane. A named relation (`V := { ... }`) is written out where it
 * is used, once for each use. An inline table becomes `relix:inline`, a generator source `relix:generate`, a relation name that
 * the script does not define `relix:input` of the tab it is bound to.
 *
 * What it does not do: it never reads a name as anything but a name. A script's text reaches a step only as the text of a
 * parameter that the engine printed itself (`decompose`), and the recipe's own check of a parameter (section 2.3.1) runs
 * when the steps are in the recipe, as it does for steps typed by hand.
 */
import { OPERATORS } from "../operators.generated.js";
import type { OperatorParamSpec, OperatorSpec } from "../operators.generated.js";
import type { DNode, DStatement, Decomposed } from "./decompose.js";
import { requoteRenameSpec } from "./rename-spec.js";
import type { WireBinding, WireName, WireQuery, WireRefused } from "./wire.js";

type Step = Record<string, unknown>;

const BY_WORD: ReadonlyMap<string, OperatorSpec> = new Map(OPERATORS.map((o) => [o.word, o]));

/** The most steps one import writes: the relation limit of section 2.2 is 4096 nodes, and a step is a node. */
export const MAX_IMPORT_STEPS = 4000;

const kebab = (name: string): string => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** What the script defines, by name. */
export interface Env {
  readonly views: ReadonlyMap<string, DNode>;
  readonly inline: ReadonlyMap<string, DStatement>;
  readonly generators: ReadonlyMap<string, DStatement>;
  /** The sources the browser cannot read: a file, a database. The name is offered for binding to an input tab. */
  readonly foreign: ReadonlyMap<string, string>;
  readonly queries: readonly { readonly id: string; readonly statement: DStatement }[];
}

export function envOf(d: Decomposed): Env {
  const views = new Map<string, DNode>();
  const inline = new Map<string, DStatement>();
  const generators = new Map<string, DStatement>();
  const foreign = new Map<string, string>();
  const queries: { id: string; statement: DStatement }[] = [];
  for (const s of d.statements) {
    if (s.kind === "relation" && s.name !== undefined && s.tree !== undefined) {
      views.set(s.name, s.tree);
    } else if (s.kind === "inline-table" && s.name !== undefined) {
      inline.set(s.name, s);
    } else if (s.kind === "source" && s.name !== undefined) {
      if (s.type === "generator" && s.accepted) generators.set(s.name, s);
      else foreign.set(s.name, s.type ?? "unknown");
    } else if (s.kind === "query") {
      queries.push({ id: `q${queries.length + 1}`, statement: s });
    }
  }
  return { views, inline, generators, foreign, queries };
}

/** The statements that are not imported, with where they are (RELIX.md section 9.2, step 3). */
export function refusedOf(d: Decomposed): WireRefused[] {
  return d.refused.map((r) => ({
    kind: r.kind,
    line: r.line,
    column: r.column,
    message: r.reason,
  }));
}

interface Ctx {
  readonly env: Env;
  readonly bindings: Readonly<Record<string, WireBinding>>;
  readonly names: Map<string, WireName>;
  readonly blocked: WireRefused[];
  readonly notes: Set<string>;
  readonly reach: Map<string, number>;
  readonly stack: string[];
  steps: number;
}

const at = (n: DNode): { line: number; column: number } => ({
  line: n.line ?? 1,
  column: n.column ?? 1,
});

function block(c: Ctx, n: DNode, message: string): Step[] {
  c.blocked.push({ kind: "expression", ...at(n), message });
  return [];
}

const opStep = (word: string, params: Record<string, unknown>, slots: Step = {}): Step => ({
  kind: "op",
  op: `relix:${word}`,
  ...(Object.keys(params).length > 0 ? { params } : {}),
  ...slots,
});

/** True for an optional parameter with no default: the recipe holds it as text, empty for absent (RELIX.md section 3.1). */
const isTextOptional = (p: OperatorParamSpec): boolean =>
  p.optional === true && p.default === undefined;

type Converted = { ok: true; value: unknown | undefined } | { ok: false; why: string };

function convertParam(p: OperatorParamSpec, raw: unknown): Converted {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (isTextOptional(p)) {
    const text = String(raw).trim();
    return { ok: true, value: text === "" ? undefined : text };
  }
  switch (p.type) {
    case "int": {
      const n = typeof raw === "number" ? raw : Number(String(raw).trim());
      if (!Number.isSafeInteger(n)) return { ok: false, why: `${p.name} is not a whole number` };
      return { ok: true, value: n === p.default ? undefined : n };
    }
    case "num": {
      const n = typeof raw === "number" ? raw : Number(String(raw).trim());
      if (!Number.isFinite(n)) return { ok: false, why: `${p.name} is not a number` };
      return { ok: true, value: n === p.default ? undefined : n };
    }
    case "bool": {
      const b = raw === true;
      return { ok: true, value: b === (p.default === true) ? undefined : b };
    }
    case "choice": {
      const s = String(raw);
      if (p.choices !== undefined && !p.choices.includes(s)) {
        return { ok: false, why: `${p.name} "${s}" is not one of ${p.choices.join(", ")}` };
      }
      return { ok: true, value: s === p.default ? undefined : s };
    }
    default: {
      const s = String(raw);
      return { ok: true, value: p.default !== undefined && s === p.default ? undefined : s };
    }
  }
}

/** The parameters the engine reported that the operator has no parameter for: harmless when they say "none", a loss otherwise. */
function strayParams(spec: OperatorSpec, n: DNode): string[] {
  const known = new Set(spec.params.map((p) => p.name));
  const out: string[] = [];
  for (const [key, v] of Object.entries(n.params)) {
    if (known.has(kebab(key))) continue;
    if (v === false || v === null || v === undefined || v === "" || v === 0) continue;
    out.push(key);
  }
  return out;
}

function operatorStep(c: Ctx, spec: OperatorSpec, n: DNode, slots: Step): Step | null {
  const stray = strayParams(spec, n);
  if (stray.length > 0) {
    block(c, n, `${spec.keyword} with ${stray.join(", ")} has no step in a pipeline.`);
    return null;
  }
  const params: Record<string, unknown> = {};
  for (const p of spec.params) {
    const key = Object.keys(n.params).find((k) => kebab(k) === p.name);
    const r = convertParam(p, key === undefined ? undefined : n.params[key]);
    if (!r.ok) {
      block(c, n, `${spec.keyword}: ${r.why}.`);
      return null;
    }
    if (r.value !== undefined) params[p.name] = r.value;
  }
  // `decompose` gives the names of a rename clause without their backticks (`rename-spec.ts`).
  if (spec.word === "rename" && typeof params["spec"] === "string") {
    params["spec"] = requoteRenameSpec(params["spec"]);
  }
  if (spec.word === "cover" && n.params["exact"] === true) {
    c.notes.add(
      "COVER EXACT needs a solver, which the browser has none of: the step fails when the pipeline runs.",
    );
  }
  if (spec.word === "optimize") {
    c.notes.add(
      "OPTIMIZE needs a solver, which the browser has none of: the step fails when the pipeline runs.",
    );
  }
  return opStep(spec.word, params, slots);
}

/** The body of an inline table as `relix:inline` holds it: the rows between the brackets, without the name or `csv[`. */
export function inlineBody(text: string): string | null {
  const open = text.indexOf("[");
  const close = text.lastIndexOf("]");
  if (open < 0 || close <= open) return null;
  return text
    .slice(open + 1, close)
    .replace(/^\s*\n/, "")
    .trimEnd();
}

function leaf(c: Ctx, n: DNode): Step[] {
  const raw = n.params["name"];
  if (typeof raw !== "string" || raw === "") return block(c, n, "A relation has no name.");
  const view = c.env.views.get(raw);
  if (view !== undefined) {
    if (c.stack.includes(raw)) return block(c, n, `${raw} is defined in terms of itself.`);
    c.reach.set(raw, (c.reach.get(raw) ?? 0) + 1);
    c.stack.push(raw);
    const steps = lane(c, view);
    c.stack.pop();
    return steps;
  }
  const table = c.env.inline.get(raw);
  if (table !== undefined) {
    const body = inlineBody(table.text ?? "");
    if (body === null) return block(c, n, `The table ${raw} could not be read.`);
    return [opStep("inline", { table: body })];
  }
  const gen = c.env.generators.get(raw);
  if (gen !== undefined) return [generate(gen)];
  // A name the script does not define: bound to an input tab or a saved relation.
  const foreignType = c.env.foreign.get(raw);
  if (!c.names.has(raw)) {
    c.names.set(raw, {
      name: raw,
      source: foreignType !== undefined,
      detail:
        foreignType !== undefined
          ? `The script reads it from a ${foreignType} source, which the browser cannot open.`
          : "The script does not define it.",
    });
  }
  const b = c.bindings[raw];
  if (b === undefined) return [opStep("input", { tab: raw })];
  if (b.kind === "saved") return [{ kind: "op", op: b.op, params: {} }];
  const params: Record<string, unknown> = { tab: b.tab };
  if (b.format !== undefined && b.format !== "csv") params["format"] = b.format;
  if (b.header === false) params["header"] = false;
  return [opStep("input", params)];
}

function generate(s: DStatement): Step {
  const name = s.generator ?? "Range";
  if (name !== "Range") return opStep("generate", { generator: name, lo: 0, hi: 0 });
  const num = (key: string, fallback: number): number => {
    const v = Number(s.args?.[key]);
    return Number.isSafeInteger(v) ? v : fallback;
  };
  const params: Record<string, unknown> = { generator: name, lo: num("lo", 1), hi: num("hi", 1) };
  const step = num("step", 1);
  if (step !== 1) params["step"] = step;
  return opStep("generate", params);
}

/** The steps that leave the relation of `n`, from a source to the operator at `n`. */
function lane(c: Ctx, n: DNode): Step[] {
  c.steps += 1;
  if (c.steps > MAX_IMPORT_STEPS) {
    if (c.steps === MAX_IMPORT_STEPS + 1)
      block(c, n, `The query is larger than ${MAX_IMPORT_STEPS} steps.`);
    return [];
  }
  switch (n.kind) {
    case "relation":
      return leaf(c, n);
    case "unit":
      return [opStep("unit", {})];
    case "empty":
      return [opStep("empty", {})];
    case "recur": {
      const name = n.params["name"];
      return typeof name === "string"
        ? [opStep("recur", { name })]
        : block(c, n, "A recursion has no name.");
    }
    default:
  }
  const spec = BY_WORD.get(n.kind);
  if (spec === undefined) {
    // `function-call`, `empty-relation`, or a node that a later engine knows and this pack does not: no step, and a position.
    return block(c, n, `${n.op === "" ? n.kind : n.op} has no step in a pipeline.`);
  }
  const want = spec.arity === "unary" ? 1 : 2;
  if (n.children.length !== want) {
    return block(
      c,
      n,
      `${spec.keyword} has ${n.children.length} operands here; the step takes ${want}.`,
    );
  }
  const [first, second] = n.children as readonly [DNode, DNode | undefined];
  const above = lane(c, first);
  if (spec.arity === "unary") {
    const step = operatorStep(c, spec, n, {});
    return step === null ? [] : [...above, step];
  }
  const other = lane(c, second as DNode);
  const step =
    spec.arity === "binary"
      ? operatorStep(c, spec, n, { pipe: "left", right: { steps: other } })
      : operatorStep(c, spec, n, { pipe: "base", step: { steps: other } });
  return step === null ? [] : [...above, step];
}

/** The tree that a query writes: its own expression, or the named relation it points at. */
function treeOf(env: Env, s: DStatement): { tree: DNode | null; blocked: WireRefused[] } {
  const where = { line: s.line ?? 1, column: s.column ?? 1 };
  if (s.target === "named") {
    const view = s.name === undefined ? undefined : env.views.get(s.name);
    if (view === undefined) {
      return {
        tree: null,
        blocked: [
          {
            kind: "query",
            ...where,
            message: `The query names ${s.name ?? "a relation"}, which the script does not define.`,
          },
        ],
      };
    }
    return { tree: view, blocked: [] };
  }
  if (s.tree === undefined) {
    return {
      tree: null,
      blocked: [{ kind: "query", ...where, message: "The query has no expression." }],
    };
  }
  return { tree: s.tree, blocked: [] };
}

export interface QueryWalk {
  readonly steps: readonly Step[];
  readonly names: readonly WireName[];
  readonly blocked: readonly WireRefused[];
  readonly notes: readonly string[];
}

/** Walks one query with the given bindings. */
export function walkQuery(
  env: Env,
  statement: DStatement,
  bindings: Readonly<Record<string, WireBinding>>,
): QueryWalk {
  const { tree, blocked } = treeOf(env, statement);
  const c: Ctx = {
    env,
    bindings,
    names: new Map(),
    blocked: [...blocked],
    notes: new Set(),
    reach: new Map(),
    stack: statement.target === "named" && statement.name !== undefined ? [statement.name] : [],
    steps: 0,
  };
  const steps = tree === null ? [] : lane(c, tree);
  for (const [name, n] of c.reach) {
    if (n > 1) c.notes.add(`${name} is used ${n} times, so it is written out in each place.`);
  }
  return { steps, names: [...c.names.values()], blocked: c.blocked, notes: [...c.notes] };
}

const labelOf = (s: DStatement): string => {
  const where = `line ${s.line ?? 1}`;
  return s.target === "named" && s.name !== undefined
    ? `query ${s.name} (${where})`
    : `query at ${where}`;
};

/** What the dialog asks about each query of the script. */
export function queriesOf(env: Env): WireQuery[] {
  return env.queries.map(({ id, statement }) => {
    const w = walkQuery(env, statement, {});
    return {
      id,
      label: labelOf(statement),
      line: statement.line ?? 1,
      column: statement.column ?? 1,
      names: w.names,
      blocked: w.blocked,
      notes: w.notes,
    };
  });
}
