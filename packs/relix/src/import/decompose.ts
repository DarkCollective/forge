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
 * The engine's `decompose` (RELIX.md section 9.2, step 2) as this pack reads it. The engine parses the script with
 * `ScriptParser` and answers the statements and, for each relational expression, a tree of `{ kind, params, children }`
 * with each clause printed by its own printer in keyword spelling. This module is the typed reading of that JSON. It trusts
 * nothing: the text came from the user, and the answer is JSON that a bug of the engine could also get wrong, so every
 * field is checked where it is read and a shape that is not understood is an error, never a guess.
 */
import type { RelixWeb } from "../../engine/relix-web.mjs";

/** One node of an expression tree. `kind` is the word of the operator table, or a leaf: `relation`, `unit`, `empty`, `recur`. */
export interface DNode {
  readonly kind: string;
  readonly op: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly children: readonly DNode[];
  readonly slots: readonly string[];
  readonly line?: number;
  readonly column?: number;
}

export interface DStatement {
  readonly kind: string;
  readonly name?: string;
  /** For a `source`: `generator`, or the kind that the browser has no connector for. */
  readonly type?: string;
  readonly generator?: string;
  readonly args?: Readonly<Record<string, unknown>>;
  /** For an inline table and a generator source: the statement as the engine prints it. */
  readonly text?: string;
  /** For a `query`: `expression` (a tree) or `named` (a relation by name). */
  readonly target?: string;
  readonly tree?: DNode;
  readonly line?: number;
  readonly column?: number;
  readonly accepted: boolean;
}

export interface DRefused {
  readonly kind: string;
  readonly line: number;
  readonly column: number;
  readonly reason: string;
}

export interface Decomposed {
  readonly statements: readonly DStatement[];
  readonly refused: readonly DRefused[];
}

export type DecomposeResult =
  | { readonly ok: true; readonly value: Decomposed }
  | {
      readonly ok: false;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    };

/** The deepest tree that is read: past it the answer is refused rather than walked (the host's stack is not ours to spend). */
const MAX_DEPTH = 400;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const int = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) ? v : undefined;

class ShapeError extends Error {}

function readNode(v: unknown, depth: number): DNode {
  if (depth > MAX_DEPTH) throw new ShapeError("the expression is nested too deeply");
  if (!isObject(v)) throw new ShapeError("a node is not an object");
  const kind = str(v["kind"]);
  const params = v["params"];
  const children = v["children"];
  const slots = v["slots"];
  if (
    kind === undefined ||
    !isObject(params) ||
    !Array.isArray(children) ||
    !Array.isArray(slots)
  ) {
    throw new ShapeError("a node has no kind, parameters, children or slots");
  }
  const line = int(v["line"]);
  const column = int(v["column"]);
  return {
    kind,
    op: str(v["op"]) ?? "",
    params,
    children: children.map((c) => readNode(c, depth + 1)),
    slots: slots.map((s) => String(s)),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
  };
}

function readStatement(v: unknown): DStatement {
  if (!isObject(v)) throw new ShapeError("a statement is not an object");
  const kind = str(v["kind"]);
  if (kind === undefined) throw new ShapeError("a statement has no kind");
  const name = str(v["name"]);
  const type = str(v["type"]);
  const generator = str(v["generator"]);
  const text = str(v["text"]);
  const target = str(v["target"]);
  const line = int(v["line"]);
  const column = int(v["column"]);
  const args = v["args"];
  return {
    kind,
    ...(name === undefined ? {} : { name }),
    ...(type === undefined ? {} : { type }),
    ...(generator === undefined ? {} : { generator }),
    ...(isObject(args) ? { args } : {}),
    ...(text === undefined ? {} : { text }),
    ...(target === undefined ? {} : { target }),
    ...(v["tree"] === undefined ? {} : { tree: readNode(v["tree"], 0) }),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
    accepted: v["accepted"] !== false,
  };
}

/** Reads the JSON text of the engine's `decompose`. Never throws. */
export function readDecomposed(json: string): DecomposeResult {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return { ok: false, message: "The engine's answer could not be read." };
  }
  if (!isObject(v)) return { ok: false, message: "The engine's answer could not be read." };
  if (v["ok"] !== true) {
    const e = isObject(v["error"]) ? v["error"] : {};
    const line = int(e["line"]);
    const column = int(e["column"]);
    return {
      ok: false,
      message: str(e["message"]) ?? "The script could not be read.",
      ...(line === undefined ? {} : { line }),
      ...(column === undefined ? {} : { column }),
    };
  }
  try {
    const statements = v["statements"];
    const refused = v["refused"];
    if (!Array.isArray(statements) || !Array.isArray(refused)) {
      throw new ShapeError("the answer has no statements");
    }
    return {
      ok: true,
      value: {
        statements: statements.map(readStatement),
        refused: refused.map((r): DRefused => {
          if (!isObject(r)) throw new ShapeError("a refusal is not an object");
          return {
            kind: str(r["kind"]) ?? "statement",
            line: int(r["line"]) ?? 1,
            column: int(r["column"]) ?? 1,
            reason: str(r["reason"]) ?? "this statement is not imported",
          };
        }),
      },
    };
  } catch (e) {
    return {
      ok: false,
      message:
        e instanceof ShapeError
          ? `The engine's answer is not understood: ${e.message}.`
          : "The engine's answer could not be read.",
    };
  }
}

/** Parses and decomposes `text` with the engine. */
export function decomposeScript(engine: RelixWeb, text: string): DecomposeResult {
  return readDecomposed(engine.decompose(text));
}
