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
 * View as Relix, the static walk (RELIX.md section 9.1, point 1). A recipe is read as JSON: no bake, no data, no engine.
 * Each `relix:` step becomes a node of the relation tree, slot lanes become children, and the tables at the leaves are
 * names. What the text cannot hold is collected as `LostItem`s, so that the dialog can say what it left out.
 *
 * The walk does what the compiler does for a recipe, in the part that matters here: data above a binary step feeds the
 * slot that `pipe` names (`left` unless it says `right`), the other slot is a lane that starts with a source, and a
 * relation operator that finds a table (or nothing) above it starts from a leaf named after the tab.
 */
import { makeNode } from "../kinds/relation/node.js";
import type { ParamValue, RelationNode } from "../kinds/relation/node.js";
import { ident } from "../kinds/relation/print.js";
import { OPERATORS } from "../operators.generated.js";
import type { OperatorParamSpec, OperatorSpec } from "../operators.generated.js";

/** The parts of a recipe the walk reads. The recipe package's own types are structurally the same. */
export interface ViewStep {
  readonly kind: string;
  readonly op?: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly disabled?: boolean;
  readonly breakpoint?: boolean;
  readonly note?: string;
  readonly hash?: string;
  readonly pipe?: string;
  readonly left?: { readonly steps: readonly ViewStep[] };
  readonly right?: { readonly steps: readonly ViewStep[] };
  readonly base?: { readonly steps: readonly ViewStep[] };
  readonly step?: { readonly steps: readonly ViewStep[] };
  readonly name?: string;
  readonly steps?: readonly ViewStep[];
  readonly text?: string;
}

export interface ViewRecipe {
  readonly steps: readonly ViewStep[];
}

/** Why a piece of the recipe is not in the text. `code` is stable, `message` is for people. */
export interface LostItem {
  readonly code:
    | "bytes-before"
    | "not-relix-after"
    | "terminal"
    | "disabled"
    | "layout"
    | "renamed"
    | "comment"
    | "annotation"
    | "register"
    | "return"
    | "reference"
    | "data"
    | "unknown";
  readonly message: string;
  /** Step paths, `/steps/0/right/steps/1`. */
  readonly paths: readonly string[];
}

export interface RegisterView {
  readonly name: string;
  readonly root: RelationNode;
  readonly path: string;
}

export interface TabLeaf {
  /** The Relix name of the leaf. */
  readonly name: string;
  /** The tab it reads, when it is a `relix:input`. */
  readonly tab: string | null;
  readonly format: string;
  readonly header: boolean;
}

export interface Walked {
  /** The relation of the main line, or null when the recipe has no Relix step. */
  readonly root: RelationNode | null;
  readonly views: readonly RegisterView[];
  readonly leaves: readonly TabLeaf[];
  readonly lost: readonly LostItem[];
  /** The `fl.*` functions that the expressions call. */
  readonly flFunctions: readonly string[];
}

export interface WalkOptions {
  /** The name of the table that a recipe with no `input:tab` and no `relix:input` starts from (the active tab). */
  readonly defaultName?: string;
  /**
   * Write every table name as a plain identifier (`customers.csv` as `customers_csv`), because an inline table is declared
   * by assignment and the engine accepts only a plain name there.
   */
  readonly plainNames?: boolean;
}

const BY_WORD: ReadonlyMap<string, OperatorSpec> = new Map(OPERATORS.map((o) => [o.word, o]));

const SOURCES: ReadonlySet<string> = new Set([
  "input",
  "from",
  "inline",
  "generate",
  "unit",
  "empty",
  "recur",
]);
const TERMINALS: ReadonlySet<string> = new Set([
  "run",
  "explain",
  "optimized",
  "schema",
  ">text",
  "parse",
]);

const FL_CALL = /\bfl\.[A-Za-z_][A-Za-z0-9_]*/g;

interface Walk {
  readonly lost: Map<string, { message: string; paths: string[] }>;
  readonly leaves: TabLeaf[];
  readonly views: RegisterView[];
  readonly fl: Set<string>;
  readonly options: WalkOptions;
}

function lose(w: Walk, code: LostItem["code"], message: string, path: string): void {
  const key = `${code}\u0000${message}`;
  const have = w.lost.get(key);
  if (have === undefined) w.lost.set(key, { message, paths: [path] });
  else have.paths.push(path);
}

/** The text of a parameter value; null for a register reference, which has no value without a bake. */
function textOf(v: unknown): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  if (typeof v === "object" && v !== null) {
    if ("value" in v && typeof (v as { value: unknown }).value === "string") {
      return (v as { value: string }).value;
    }
  }
  return null;
}

function paramValue(
  w: Walk,
  spec: OperatorParamSpec,
  raw: unknown,
  path: string,
): ParamValue | undefined {
  let text = textOf(raw);
  if (raw === undefined) {
    if (spec.default === undefined) return undefined;
    text = String(spec.default);
  } else if (text === null) {
    lose(w, "reference", "A parameter that reads a register has no value without a bake.", path);
    return undefined;
  }
  const t = (text ?? "").trim();
  if (spec.optional === true && t === "") return undefined;
  switch (spec.type) {
    case "int":
    case "num": {
      const n = Number(t);
      return t !== "" && Number.isFinite(n) ? n : t === "" ? undefined : t;
    }
    case "bool":
      return t === "true";
    case "expr": {
      for (const m of (text ?? "").matchAll(FL_CALL)) w.fl.add(m[0]);
      return { expr: text ?? "" };
    }
    default:
      return text ?? "";
  }
}

/** The state of the lane being walked: the relation so far, and where a table above it came from. */
interface Lane {
  cur: RelationNode | null;
  /** The name of a tab named by `input:tab`, or by the tab that the recipe starts from. */
  tab: string | null;
  tabFormat: string;
  started: boolean;
  /** The name of the first leaf. */
  firstLeaf: string | null;
  stopped: boolean;
}

function newLane(): Lane {
  return {
    cur: null,
    tab: null,
    tabFormat: "csv",
    started: false,
    firstLeaf: null,
    stopped: false,
  };
}

/** The Relix name of a table leaf: as written, or a plain identifier when the walk is asked for one. */
function leafName(w: Walk, raw: string, path: string): string {
  if (w.options.plainNames !== true || ident(raw) === raw) return raw;
  let name = raw.replace(/[^A-Za-z0-9_]/g, "_");
  if (!/^[A-Za-z_]/.test(name)) name = `_${name}`;
  while (ident(name) !== name) name += "_";
  lose(
    w,
    "renamed",
    `Table \`${raw}\` is named \`${name}\` here, so that its rows can be declared.`,
    path,
  );
  return name;
}

function leafFor(w: Walk, lane: Lane): RelationNode {
  const name = leafName(w, lane.tab ?? w.options.defaultName ?? "input", "/steps");
  w.leaves.push({ name, tab: null, format: lane.tabFormat, header: true });
  lane.firstLeaf ??= name;
  return makeNode({ op: "tab", params: { name } });
}

function sourceNode(w: Walk, lane: Lane, word: string, step: ViewStep, path: string): RelationNode {
  const p = step.params ?? {};
  switch (word) {
    case "input": {
      const tab = textOf(p["tab"]) ?? "";
      const format = textOf(p["format"]) ?? "csv";
      const header = textOf(p["header"]) !== "false";
      const name = leafName(w, tab, path);
      w.leaves.push({ name, tab, format, header });
      lane.firstLeaf ??= name;
      return makeNode({ op: "tab", params: { name } });
    }
    case "from": {
      const named = (textOf(p["name"]) ?? "").trim();
      const name = leafName(
        w,
        named !== "" ? named : (lane.tab ?? w.options.defaultName ?? "input"),
        path,
      );
      w.leaves.push({ name, tab: null, format: lane.tabFormat, header: true });
      lane.firstLeaf ??= name;
      return makeNode({ op: "tab", params: { name } });
    }
    case "inline":
      return makeNode({ op: "inline", params: { table: { expr: textOf(p["table"]) ?? "" } } });
    case "generate": {
      const generator = textOf(p["generator"]) ?? "Range";
      return makeNode({
        op: "generator",
        params:
          generator === "Range"
            ? {
                generator,
                lo: textOf(p["lo"]) ?? "1",
                hi: textOf(p["hi"]) ?? "1",
                step: textOf(p["step"]) ?? "1",
              }
            : { generator },
      });
    }
    case "unit":
      return makeNode({ op: "unit" });
    case "empty":
      return makeNode({ op: "empty" });
    default: {
      const name = textOf(p["name"]) ?? "";
      void path;
      return makeNode({ op: "recur", params: { name } });
    }
  }
}

function slotLane(step: ViewStep, name: string): readonly ViewStep[] | undefined {
  return (step as unknown as Record<string, { steps: readonly ViewStep[] } | undefined>)[name]
    ?.steps;
}

/** The relation that a slot lane leaves, or a leaf when the lane is empty. */
function walkSlot(
  w: Walk,
  steps: readonly ViewStep[] | undefined,
  base: string,
  fallback: () => RelationNode,
): RelationNode {
  const lane = newLane();
  walkSteps(w, lane, steps ?? [], base);
  return lane.cur ?? fallback();
}

function operatorNode(
  w: Walk,
  lane: Lane,
  spec: OperatorSpec,
  step: ViewStep,
  path: string,
): RelationNode {
  const params: Record<string, ParamValue> = {};
  for (const ps of spec.params) {
    const v = paramValue(w, ps, step.params?.[ps.name], path);
    if (v !== undefined) params[ps.name] = v;
  }
  const data = (): RelationNode => {
    if (lane.cur === null) lane.cur = leafFor(w, lane);
    return lane.cur;
  };
  const empty = (): RelationNode => makeNode({ op: "empty" });
  if (spec.arity === "unary") return makeNode({ op: spec.word, params, children: [data()] });
  const pair: readonly [string, string] =
    spec.arity === "binary" ? ["left", "right"] : ["base", "step"];
  const piped = step.pipe ?? pair[0];
  const lanes = pair.map((slot) =>
    slot === piped
      ? data()
      : walkSlot(w, slotLane(step, slot), `${path}/${slot}/steps`, () => empty()),
  );
  return makeNode({ op: spec.word, params, children: lanes });
}

function annotations(w: Walk, step: ViewStep, path: string): void {
  if (step.disabled === true) return;
  if (step.breakpoint === true) lose(w, "annotation", "Breakpoints are not in the text.", path);
  if (typeof step.note === "string" && step.note !== "") {
    lose(w, "annotation", "Step notes are not in the text.", path);
  }
  if (typeof step.hash === "string") lose(w, "annotation", "Hash pins are not in the text.", path);
}

function walkSteps(w: Walk, lane: Lane, steps: readonly ViewStep[], base: string): void {
  steps.forEach((step, i) => {
    const path = `${base}/${i}`;
    if (lane.stopped) {
      lose(w, "not-relix-after", "Steps after the Relix part are not Relix.", path);
      return;
    }
    if (step.kind === "comment") {
      lose(w, "comment", "Comment steps are not in the text.", path);
      return;
    }
    if (step.disabled === true) {
      lose(w, "disabled", "Disabled steps are not in the text.", path);
      return;
    }
    annotations(w, step, path);
    if (step.kind === "register") {
      const inner = newLane();
      inner.tab = lane.tab;
      walkSteps(w, inner, step.steps ?? [], `${path}/steps`);
      if (inner.cur !== null && (step.name ?? "") !== "") {
        w.views.push({ name: step.name as string, root: inner.cur, path });
      } else {
        lose(w, "register", "A register that holds no relation is not in the text.", path);
      }
      return;
    }
    if (step.kind === "return") {
      lose(w, "return", "Return steps are not in the text.", path);
      return;
    }
    const op = step.kind === "op" ? (step.op ?? "") : "";
    if (op.startsWith("relix:")) {
      const word = op.slice("relix:".length);
      if (TERMINALS.has(word)) {
        lose(w, "terminal", `\`${op}\` ends the query and is not part of the script.`, path);
        return;
      }
      if (SOURCES.has(word)) {
        lane.cur = sourceNode(w, lane, word, step, path);
        lane.started = true;
        return;
      }
      const spec = BY_WORD.get(word);
      if (spec !== undefined) {
        lane.cur = operatorNode(w, lane, spec, step, path);
        lane.started = true;
        return;
      }
      lose(w, "unknown", `\`${op}\` is not an operator of the printer.`, path);
      return;
    }
    // a byte, text or table step, or a control step: not Relix
    if (lane.started) {
      lane.stopped = true;
      lose(w, "not-relix-after", "Steps after the Relix part are not Relix.", path);
      return;
    }
    if (op === "input:tab") {
      const tab = textOf(step.params?.["tab"]);
      if (tab !== null && tab !== "") lane.tab = tab;
    }
  });
}

/** Walks a recipe. Pure: the same recipe gives the same tree and the same list. */
export function walkRecipe(recipe: ViewRecipe, options: WalkOptions = {}): Walked {
  const w: Walk = {
    lost: new Map(),
    leaves: [],
    views: [],
    fl: new Set(),
    options,
  };
  const lane = newLane();
  walkSteps(w, lane, recipe.steps, "/steps");
  const beforeCount = lane.started ? countBefore(recipe) : 0;
  if (beforeCount > 0) {
    const where = lane.firstLeaf === null ? "the first Relix step" : `\`${lane.firstLeaf}\``;
    lose(
      w,
      "bytes-before",
      `${beforeCount} step${beforeCount === 1 ? "" : "s"} before ${where} ${beforeCount === 1 ? "is" : "are"} not Relix.`,
      "/steps",
    );
  }
  return {
    root: lane.cur,
    views: w.views,
    leaves: w.leaves,
    lost: [...w.lost].map(([key, v]) => ({
      code: key.split("\u0000")[0] as LostItem["code"],
      message: v.message,
      paths: v.paths,
    })),
    flFunctions: [...w.fl].sort(),
  };
}

/** The steps of the main line that come before the first Relix step and are not comments or disabled. */
function countBefore(recipe: ViewRecipe): number {
  let n = 0;
  for (const step of recipe.steps) {
    const op = step.kind === "op" ? (step.op ?? "") : "";
    if (op.startsWith("relix:") && step.disabled !== true) break;
    if (step.kind === "comment" || step.disabled === true) continue;
    if (step.kind === "register" || step.kind === "return") continue;
    n += 1;
  }
  return n;
}
