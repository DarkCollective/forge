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
 * Operator vectors generated from the reference (RELIX.md section 12.3, work package R11).
 *
 * The reference corpus (`../corpus/reference-corpus.json`) holds every example of the engine's reference with the answer the
 * JVM gave. For each example whose last query is built from one operator of the page over inline tables, this module writes a
 * vector for that operator's word: `ref` names the page and the example, the steps around the operator reproduce the
 * example's expression, and the expected value is the JVM's answer (not ours), as the table of the pack.
 *
 * How an example becomes a vector:
 *  1. `decompose` (the engine's own, RELIX.md 9.2) gives the statements of the script: the inline tables, the views and the
 *     queries, each as a tree of operators with their parameters.
 *  2. The last query is the one of the example. A name that is a view is replaced by its tree; a name that is an inline table
 *     is a leaf. A name that is anything else (a source, a generator, the catalogue) rules the example out.
 *  3. The operator under test is the highest node whose word the page documents. The nodes above it become `finish` steps,
 *     the nodes below it `setup` steps (a binary operator takes its right side as the `right` lane), so each step is one
 *     word and the operator under test is the one the vector names. Only a chain of single-input operators can be a
 *     surrounding, which rules out the rest.
 *  4. The expected value is the JVM's rows for that query, read through the pack's own result mapping (RELIX.md 5.3).
 *
 * The function is deterministic, so a test can regenerate the file and compare it with the committed one.
 */
import { fromEngineResult } from "../../src/interchange/from-engine.js";
import { tableKind } from "../../src/interchange/to-engine.js";
import { OPERATORS } from "../../src/operators.generated.js";
import type { OperatorSpec } from "../../src/operators.generated.js";

/** One example of the corpus. */
export interface CorpusExample {
  readonly id: string;
  readonly valid: boolean;
  readonly script: string;
  readonly jvm: string;
  readonly stable: boolean;
}

/** The engine entry points the generator needs. */
export interface Decomposer {
  decompose(script: string): string;
}

interface Tree {
  readonly kind: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly children: readonly Tree[];
}

interface Statement {
  readonly kind: string;
  readonly name?: string;
  readonly text?: string;
  readonly tree?: Tree;
}

/** A step of a generated vector. */
export interface GeneratedStep {
  kind: "op";
  op: string;
  params?: Record<string, unknown>;
  pipe?: "left";
  right?: { steps: GeneratedStep[] };
}

export interface GeneratedVector {
  name: string;
  ref: string;
  op: string;
  params: Record<string, unknown>;
  setup: GeneratedStep[];
  finish?: GeneratedStep[];
  pipe?: "left";
  right?: { steps: GeneratedStep[] };
  input: { value: string; enc: "utf8" };
  expect: { json: unknown };
  /** On the first three vectors of each word: the help example (RECIPES.md section 9.1). */
  example?: { title: string; note: string };
}

export interface Skipped {
  readonly id: string;
  readonly reason: string;
}

const camel = (kebab: string): string =>
  kebab.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());

class Skip extends Error {}

function skip(reason: string): never {
  throw new Skip(reason);
}

const BY_WORD: ReadonlyMap<string, OperatorSpec> = new Map(OPERATORS.map((o) => [o.word, o]));

/** The text of the table an `inline-table` statement declares: what is between the brackets, trimmed. */
function tableText(statement: string): string {
  const open = statement.indexOf("[");
  const close = statement.lastIndexOf("]");
  return statement.slice(open + 1, close).trim();
}

/** A tree whose views are replaced and whose table names are leaves with their text. */
interface Resolved {
  readonly kind: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly children: readonly Resolved[];
  /** For a table leaf: its name in the script and the text of its rows. */
  readonly table?: { readonly name: string; readonly text: string };
}

function resolve(
  tree: Tree,
  tables: ReadonlyMap<string, string>,
  views: ReadonlyMap<string, Tree>,
  depth = 0,
): Resolved {
  if (depth > 12) skip("views nest too deeply");
  if (tree.kind === "relation") {
    const name = String(tree.params["name"]);
    const view = views.get(name);
    if (view !== undefined) return resolve(view, tables, views, depth + 1);
    const text = tables.get(name);
    if (text === undefined) skip(`'${name}' is not an inline table`);
    return { kind: "relation", params: tree.params, children: [], table: { name, text } };
  }
  if (!BY_WORD.has(tree.kind)) skip(`'${tree.kind}' is not an operator word`);
  return {
    kind: tree.kind,
    params: tree.params,
    children: tree.children.map((c) => resolve(c, tables, views, depth + 1)),
  };
}

/** The param values of a node by the parameter names of its word (`max-rounds` for `maxRounds`), or a reason to skip. */
function paramsOf(
  node: Resolved,
  rename: ReadonlyMap<string, string>,
  viewNames: ReadonlySet<string>,
): Record<string, unknown> {
  const spec = BY_WORD.get(node.kind) as OperatorSpec;
  const out: Record<string, unknown> = {};
  const used = new Set<string>();
  for (const p of spec.params) {
    const key = [p.name, camel(p.name)].find((k) => k in node.params);
    if (key === undefined) {
      if (p.optional !== true && p.default === undefined)
        skip(`'${node.kind}' has no value for the required parameter '${p.name}'`);
      continue;
    }
    used.add(key);
    let v = node.params[key];
    if (v === null || v === undefined) continue;
    if (typeof v === "object") skip(`parameter '${p.name}' is not a plain value`);
    if (p.optional === true) v = String(v);
    // The engine reports a number as text in some places (`"0.5"`); a number parameter takes a number.
    else if ((p.type === "num" || p.type === "int") && typeof v === "string") {
      if (v.trim() === "" || !Number.isFinite(Number(v)))
        skip(`parameter '${p.name}' is not a number`);
      v = Number(v);
    }
    // A column written with its table's name (`Customers.id`) names the leaf the pack gives an inline table (`I1`).
    if (typeof v === "string") {
      for (const view of viewNames) {
        if (new RegExp(`\\b${view}\\.`).test(v))
          skip(`a column is qualified by the view '${view}'`);
      }
      for (const [from, to] of rename)
        v = (v as string).replace(new RegExp(`\\b${from}\\.`, "g"), `${to}.`);
    }
    out[p.name] = v;
  }
  for (const k of Object.keys(node.params)) {
    // A parameter the word does not take is harmless at its default: `outer: false` of an unnest.
    const unset = node.params[k] === false || node.params[k] === null;
    if (!used.has(k) && !unset)
      skip(`'${node.kind}' has the parameter '${k}', which its word does not take`);
  }
  return out;
}

const step = (
  node: Resolved,
  rename: ReadonlyMap<string, string>,
  views: ReadonlySet<string>,
): GeneratedStep => {
  const params = paramsOf(node, rename, views);
  return {
    kind: "op",
    op: `relix:${node.kind}`,
    ...(Object.keys(params).length > 0 ? { params } : {}),
  };
};

/**
 * The steps that build a subtree: its table (a source ignores the input), then the operators bottom up. A two-input operator
 * is a step with the `left` input piped and its right side as the `right` lane.
 */
function chain(
  node: Resolved,
  rename: ReadonlyMap<string, string>,
  views: ReadonlySet<string>,
): GeneratedStep[] {
  if (node.table !== undefined)
    return [{ kind: "op", op: "relix:inline", params: { table: node.table.text } }];
  const [left, right] = node.children;
  if (left === undefined || node.children.length > 2) skip(`'${node.kind}' has no input`);
  const own = step(node, rename, views);
  if (right === undefined) return [...chain(left, rename, views), own];
  const lane = chain(right, rename, views);
  if (lane.length > 8) skip("a lane is longer than 8 steps");
  return [...chain(left, rename, views), { ...own, pipe: "left", right: { steps: lane } }];
}

/** The leaves of a tree in the order the pack's printer walks them, which is the order it numbers them `I1`, `I2`. */
function leaves(node: Resolved, out: Resolved[] = []): Resolved[] {
  if (node.table !== undefined) out.push(node);
  for (const c of node.children) leaves(c, out);
  return out;
}

/** The expected value: the JVM's answer for the example's last query, as the pack's table. */
function expectedOf(jvm: string, queryIndex: number): unknown {
  const r = JSON.parse(jvm) as {
    ok: boolean;
    results: { columns: { name: string; type: string }[]; rows: unknown[][] }[];
  };
  if (!r.ok) skip("the JVM refuses the example");
  const result = r.results[queryIndex];
  if (result === undefined) skip("the JVM gave no result for the query");
  const table = fromEngineResult(result.columns, result.rows);
  return { $ext: "table", text: tableKind().toText(table, Number.POSITIVE_INFINITY) };
}

/** The page of an example id: `operators/select.md#2` is `operators/select.md`. */
const pageOf = (id: string): string => id.slice(0, id.indexOf("#"));

/** The page's own name without its parenthesised spellings: `Transitive Closure (CLOSURE / RCLOSURE, ...)` is `Transitive Closure`. */
const plainName = (name: string): string => name.replace(/\s*\(.*$/s, "").trim();

/** The most examples a word may have in its help (RECIPES.md section 9.1, rule 1). */
const MAX_EXAMPLES = 3;

/**
 * The title of a word's help example: the page's name, or the word when the page has none. The first example of a word has no
 * number, the later ones are numbered by their place among the word's examples, so the titles of one word differ.
 */
const titleOf = (name: string | undefined, word: string, nth: number): string =>
  `Reference example${nth === 1 ? "" : ` ${nth}`}: ${name === undefined || plainName(name) === "" ? word : plainName(name)}`;

/** The note: which example of which page this is, with the answer's source (the JVM's, not ours). */
const noteOf = (name: string | undefined, id: string): string =>
  `Example ${id.slice(id.indexOf("#") + 1)} of the reference page "${name === undefined ? pageOfId(id) : plainName(name)}"; the result is the reference engine's answer.`;
const pageOfId = (id: string): string => id.slice(0, id.indexOf("#"));

/**
 * The vectors of the corpus. `pages` maps each operator word to the reference pages that document it (the doc keys of the
 * operator table).
 */
export function generateOpVectors(
  corpus: readonly CorpusExample[],
  engine: Decomposer,
  pages: Readonly<Record<string, readonly string[]>>,
  pageNames: Readonly<Record<string, string>> = {},
): { vectors: GeneratedVector[]; skipped: Skipped[] } {
  const vectors: GeneratedVector[] = [];
  const exampleCount = new Map<string, number>();
  const skipped: Skipped[] = [];
  for (const ex of corpus) {
    if (!ex.valid || ex.id.startsWith("probes#")) continue;
    try {
      if (!ex.stable) skip("the JVM's two runs differ");
      const d = JSON.parse(engine.decompose(ex.script)) as { ok: boolean; statements: Statement[] };
      if (!d.ok) skip("decompose refuses the script");
      const queries = d.statements.filter((s) => s.kind === "query");
      const last = queries[queries.length - 1];
      if (last?.tree === undefined) skip("the script has no query");
      // Only the statements a vector can reproduce: tables, views and queries (a def, a source or an import cannot be a step).
      for (const s of d.statements) {
        if (!["inline-table", "relation", "query"].includes(s.kind))
          skip(`the script has a '${s.kind}' statement`);
      }
      const tables = new Map<string, string>();
      const views = new Map<string, Tree>();
      for (const s of d.statements) {
        if (s.kind === "inline-table" && s.name !== undefined && s.text !== undefined)
          tables.set(s.name, tableText(s.text));
        if (s.kind === "relation" && s.name !== undefined && s.tree !== undefined)
          views.set(s.name, s.tree);
      }
      const viewNames = new Set(views.keys());
      const names = (t: Tree): boolean =>
        t.kind === "why" ||
        t.children.some(names) ||
        (t.kind === "relation" &&
          views.has(String(t.params["name"])) &&
          names(views.get(String(t.params["name"])) as Tree));
      if (names(last.tree))
        skip("the result names its tables (provenance), and the pack numbers its own");
      const root = resolve(last.tree, tables, views);
      // The operator under test: the highest node of a word the example's page documents.
      const page = pageOf(ex.id);
      const words = Object.entries(pages)
        .filter(([, keys]) => keys.includes(page))
        .map(([w]) => w);
      const path: Resolved[] = [];
      let target: Resolved | undefined;
      for (let cur: Resolved = root; ;) {
        if (words.includes(cur.kind)) {
          target = cur;
          break;
        }
        if (cur.table !== undefined || cur.children.length !== 1) break;
        path.push(cur);
        cur = cur.children[0] as Resolved;
      }
      if (target === undefined)
        skip(`no operator of the page ${page} on the way down from the root`);
      // Table names to the pack's leaf names; a name on two leaves cannot be told apart.
      const all = leaves(root);
      const rename = new Map<string, string>();
      const seen = new Set<string>();
      all.forEach((leaf, i) => {
        const name = (leaf.table as { name: string }).name;
        if (seen.has(name)) rename.delete(name);
        else rename.set(name, `I${i + 1}`);
        seen.add(name);
      });
      const finish = [...path].reverse().map((n) => step(n, rename, viewNames));
      const base: GeneratedVector = {
        name: `${target.kind}: the reference example ${ex.id}`,
        ref: `relix-core docs/reference/${ex.id}`,
        op: `relix:${target.kind}`,
        params: paramsOf(target, rename, viewNames),
        setup: [],
        input: { value: "", enc: "utf8" },
        expect: { json: expectedOf(ex.jvm, queries.length - 1) },
      };
      const [first, second] = target.children;
      if (first === undefined || target.children.length > 2)
        skip(`'${target.kind}' has ${target.children.length} inputs`);
      base.setup = chain(first, rename, viewNames);
      if (second !== undefined) {
        base.pipe = "left";
        base.right = { steps: chain(second, rename, viewNames) };
      }
      if (base.setup.length > 8 || (base.right?.steps.length ?? 0) > 8 || finish.length > 8)
        skip("a chain is longer than 8 steps");
      if (finish.length > 0) base.finish = finish;
      // Key order of the committed file: name, ref, op, params, setup, pipe, right, finish, input, expect.
      // Every vector is a help example, up to the three a word may have (the others stay plain vectors). Every vector here runs
      // through Try it as the vector does (the help example carries `setup`, `finish` and the lanes), and the seeded random
      // words match the JVM since R1b, so no generated vector is left out for that.
      const nth = (exampleCount.get(target.kind) ?? 0) + 1;
      exampleCount.set(target.kind, nth);
      const example =
        nth > MAX_EXAMPLES
          ? undefined
          : {
              title: titleOf(pageNames[page], target.kind, nth),
              note: noteOf(pageNames[page], ex.id),
            };
      vectors.push({
        name: base.name,
        ref: base.ref,
        op: base.op,
        params: base.params,
        setup: base.setup,
        ...(base.pipe === undefined ? {} : { pipe: base.pipe }),
        ...(base.right === undefined ? {} : { right: base.right }),
        ...(base.finish === undefined ? {} : { finish: base.finish }),
        input: base.input,
        expect: base.expect,
        ...(example === undefined ? {} : { example }),
      });
    } catch (e) {
      if (e instanceof Skip) skipped.push({ id: ex.id, reason: e.message });
      else throw e;
    }
  }
  return { vectors, skipped };
}
