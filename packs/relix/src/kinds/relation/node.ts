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
 * The payload of the `relation` kind (RELIX.md section 2.2): an immutable tree. A node is
 * `{ id, op, params, children, origin }` plus what is worked out once when it is built, so that `sizeOf` is O(1) and the
 * limits are checked as the tree grows rather than when it is run:
 *
 *  - `nodes`, `chars` and `tableBytes` are the totals of the subtree; `size` is the charge of section 2.2:
 *    `16 + 2 * (parameter text) + 48 * (nodes) + (the size of every leaf table)`. A table that is in two leaves is charged
 *    twice, a conservative upper bound (X0 R8). The 48 bytes a node are R3's measurement: a node object with six fields,
 *    its parameter record and its children array hold 150 to 250 bytes in V8, so 48 charges only the part that grows with
 *    the node count, as the rest is the count of `params` entries, which `chars` and the 2 bytes a character cover.
 *  - `named` maps each explicit table name of the subtree to its table, so that two different tables with one name are
 *    found where the second one joins the tree (RELIX.md section 7.4) and `run` registers each table once.
 *  - `recurs` is the sorted list of `recur` names that no enclosing `fix` or `iterate` of the subtree binds.
 *
 * A leaf is `table` (a table payload and a Relix name, "" for a generated one), `tab` (a named input tab, resolved at run),
 * `text` (a parsed Relix expression), `inline` (inline table text), `generator`, `unit`, `empty` or `recur`.
 */
import { ForgeError } from "@forge/lang";
import type { TableLike as TablePayload } from "./table-like.js";

/** The parameter text of a `relix-expr` parameter. A plain string is a `str` parameter. */
export interface ExprParam {
  readonly expr: string;
}

export type ParamValue = string | number | bigint | boolean | ExprParam;

export type LeafOp = "table" | "tab" | "text" | "inline" | "generator" | "unit" | "empty" | "recur";

export const LEAF_OPS: readonly LeafOp[] = Object.freeze([
  "table",
  "tab",
  "text",
  "inline",
  "generator",
  "unit",
  "empty",
  "recur",
]);

/** The limits of one relation (RELIX.md section 2.2; a proposal there, fixed here). */
export const MAX_NODES = 4096;
export const MAX_PARAM_CHARS = 1024 * 1024;
/** Bytes charged for each node (see the header). */
export const NODE_BYTES = 48;

export interface RelationNode {
  /** Unique in the process; it names a node in a message and nowhere else (it is not part of equality). */
  readonly id: number;
  readonly op: string;
  readonly params: Readonly<Record<string, ParamValue>>;
  readonly children: readonly RelationNode[];
  /** The recipe step path or FL source position that built the node, for error attribution; null when unknown. */
  readonly origin: string | null;
  /** The table of a `table` leaf. */
  readonly table: TablePayload | null;
  readonly nodes: number;
  readonly chars: number;
  readonly tableBytes: number;
  readonly size: number;
  readonly named: ReadonlyMap<string, TablePayload>;
  readonly recurs: readonly string[];
}

let nextId = 1;

export function isLeaf(node: RelationNode): boolean {
  return (LEAF_OPS as readonly string[]).includes(node.op) && node.children.length === 0;
}

function paramChars(params: Readonly<Record<string, ParamValue>>): number {
  let n = 0;
  for (const [key, v] of Object.entries(params)) {
    n += key.length;
    if (typeof v === "string") n += v.length;
    else if (typeof v === "object") n += v.expr.length;
    else n += String(v).length;
  }
  return n;
}

function limitError(what: string, detail: Record<string, unknown>): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `a relation is at most ${MAX_NODES} nodes and ${MAX_PARAM_CHARS} characters of parameter text: ${what}`,
    detail: { source: "relix", ...detail },
  });
}

/**
 * Builds a node. `table` is the payload of a `table` leaf. Throws `E_LIMIT_VALUE` past the limits, and `E_PARAM_INVALID`
 * when two different tables with one name meet (RELIX.md section 7.4).
 */
export function makeNode(init: {
  readonly op: string;
  readonly params?: Readonly<Record<string, ParamValue>>;
  readonly children?: readonly RelationNode[];
  readonly origin?: string | null;
  readonly table?: TablePayload | null;
  readonly tableBytes?: number;
}): RelationNode {
  const params = Object.freeze({ ...(init.params ?? {}) });
  const children = Object.freeze([...(init.children ?? [])]);
  const table = init.table ?? null;
  let nodes = 1;
  let chars = paramChars(params);
  let tableBytes = init.tableBytes ?? 0;
  for (const c of children) {
    nodes += c.nodes;
    chars += c.chars;
    tableBytes += c.tableBytes;
  }
  if (nodes > MAX_NODES) throw limitError(`${nodes} nodes`, { limit: "nodes", nodes });
  if (chars > MAX_PARAM_CHARS) throw limitError(`${chars} characters`, { limit: "chars", chars });

  // The explicit table names of the subtree, and the recur names nothing binds yet.
  let named: ReadonlyMap<string, TablePayload> = EMPTY_NAMED;
  const copy = (): Map<string, TablePayload> => new Map(named);
  const own = typeof params["name"] === "string" ? params["name"] : "";
  if (init.op === "table" && table !== null && own !== "") {
    named = new Map([[own, table]]);
  }
  for (const c of children) {
    if (c.named.size === 0) continue;
    if (named.size === 0) {
      named = c.named;
      continue;
    }
    let merged: Map<string, TablePayload> | null = null;
    for (const [name, t] of c.named) {
      const have = (merged ?? named).get(name);
      if (have !== undefined && have !== t) {
        throw new ForgeError({
          code: "E_PARAM_INVALID",
          message: `two different tables are both named '${name}' in one relation`,
          detail: { source: "relix", param: "name", constraint: "unique table name", value: name },
        });
      }
      if (have === undefined) {
        merged ??= copy();
        merged.set(name, t);
      }
    }
    if (merged !== null) named = merged;
  }

  let recurs: readonly string[];
  if (init.op === "recur") {
    recurs = [String(params["name"] ?? "")];
  } else if (init.op === "fix" || init.op === "iterate") {
    const bound = String(params["name"] ?? "");
    const union = new Set<string>();
    const [base, step] = children;
    for (const c of [base, step]) for (const r of c?.recurs ?? []) union.add(r);
    union.delete(bound);
    recurs = [...union].sort();
  } else {
    const union = new Set<string>();
    for (const c of children) for (const r of c.recurs) union.add(r);
    recurs = union.size === 0 ? EMPTY_RECURS : [...union].sort();
  }

  const size = 16 + 2 * chars + NODE_BYTES * nodes + tableBytes;
  return Object.freeze({
    id: nextId++,
    op: init.op,
    params,
    children,
    origin: init.origin ?? null,
    table,
    nodes,
    chars,
    tableBytes,
    size,
    named,
    recurs: Object.freeze(recurs),
  });
}

const EMPTY_NAMED: ReadonlyMap<string, TablePayload> = new Map();
const EMPTY_RECURS: readonly string[] = Object.freeze([]);

function sameParam(a: ParamValue | undefined, b: ParamValue | undefined): boolean {
  if (typeof a === "object" && typeof b === "object") return a.expr === b.expr;
  return a === b;
}

/**
 * Structural equality: the same `op`, equal parameters, equal children. A table leaf compares by the identity of its
 * payload, to keep the check cheap (RELIX.md section 2.2). `id` and `origin` are not part of it.
 */
export function sameNode(a: RelationNode, b: RelationNode): boolean {
  if (a === b) return true;
  if (a.op !== b.op || a.table !== b.table || a.children.length !== b.children.length) return false;
  if (a.nodes !== b.nodes || a.chars !== b.chars) return false;
  const ka = Object.keys(a.params);
  if (ka.length !== Object.keys(b.params).length) return false;
  for (const k of ka) if (!sameParam(a.params[k], b.params[k])) return false;
  for (let i = 0; i < a.children.length; i++) {
    if (!sameNode(a.children[i] as RelationNode, b.children[i] as RelationNode)) return false;
  }
  return true;
}
