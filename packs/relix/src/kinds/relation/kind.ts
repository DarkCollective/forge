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
 * The `relation` ext kind (RELIX.md section 2.2): a lazy relational expression. The payload is the root `RelationNode`
 * (`node.ts`), frozen, with its size worked out when it was built, so `sizeOf` reads one field. The text form is the Relix
 * expression in keyword spelling with table leaves by name and no data (`print.ts`). `fromText` parses an expression: it
 * makes a `text` leaf, and when the engine is loaded it asks the engine's parser first (a syntax error is `E_COERCE`);
 * before that it accepts any non-empty text and defers the check to the first run, as RELIX.md section 2.2 says.
 */
import { ForgeError } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import { engineIfLoaded } from "../../engine.js";
import { cutText } from "../relix-expr/kind.js";
import { knownColumns } from "./columns.js";
import { freeNamesOf } from "./free-names.js";
import type { Column } from "./columns.js";
import { MAX_PARAM_CHARS, makeNode, sameNode } from "./node.js";
import type { RelationNode } from "./node.js";
import { toExpression } from "./print.js";

export type RelationPayload = RelationNode;

/** What the viewer gets (structured-clone-safe). It does not run the query. */
export interface RelationView {
  readonly text: string;
  readonly nodes: number;
  readonly tables: readonly {
    readonly name: string;
    readonly rows: number;
    readonly columns: readonly string[];
  }[];
  /** The output columns, when the engine has analysed the relation (R8); absent otherwise. It never runs the query. */
  readonly columns?: readonly Column[];
}

const texts = new WeakMap<RelationNode, string>();

/** The expression text of a node, worked out once. */
export function textOf(node: RelationNode): string {
  let t = texts.get(node);
  if (t === undefined) {
    t = toExpression(node);
    texts.set(node, t);
  }
  return t;
}

/** A leaf for Relix text that is parsed later (or, when the engine is loaded, already checked). */
export function textLeaf(text: string, tabs: readonly string[] = []): RelationNode {
  return makeNode({
    op: "text",
    params: {
      text: { expr: text },
      ...(tabs.length === 0 ? {} : { tabs: JSON.stringify(tabs) }),
    },
  });
}

function coerceError(
  reason: string,
  offset: number,
  extra: Record<string, unknown> = {},
): ForgeError {
  return new ForgeError({
    code: "E_COERCE",
    message: `not a Relix expression: ${reason}`,
    detail: { from: "str", to: "relation", reason, offset, source: "relix", ...extra },
  });
}

/** The UTF-16 offset of a 1-based line and column (code points) in `text`. */
function offsetOf(text: string, line: number, column: number): number {
  let l = 1;
  let c = 1;
  let i = 0;
  while (i < text.length && (l < line || (l === line && c < column))) {
    const cp = text.codePointAt(i) ?? 0;
    i += cp > 0xffff ? 2 : 1;
    if (cp === 10) {
      l++;
      c = 1;
    } else c++;
  }
  return i;
}

/**
 * A `relation` has a `schema` (LANGUAGE-0.3.md section 4.2): the columns of the engine's analysis, when it has been made
 * (`session.prepareColumns`, by the worker's `onStepOutput` hook). Reading it is O(1) and never loads the engine.
 */
export type RelationKind = ExtKind<RelationPayload> & {
  schema(p: RelationPayload): readonly Column[] | null;
};

export const relationKind: RelationKind = {
  kind: "relation",
  equals: sameNode,
  // O(1): the total was worked out when the node was built (RELIX.md section 2.2).
  sizeOf: (p) => p.size,
  schema: (p) => knownColumns(p),
  toText: (p, max) => cutText(textOf(p), max),
  fromText(text: string): RelationPayload {
    if (text.trim() === "") throw coerceError("the text is empty", 0);
    if (text.length > MAX_PARAM_CHARS) {
      throw new ForgeError({
        code: "E_LIMIT_VALUE",
        message: "a relation's text is at most 1 MiB",
        detail: { source: "relix", limit: "chars" },
      });
    }
    const engine = engineIfLoaded();
    if (engine !== null) {
      const r = JSON.parse(engine.print(text, { mode: "expression" })) as {
        ok: boolean;
        error?: { message?: string; line?: number; column?: number };
      };
      if (!r.ok) {
        const e = r.error ?? {};
        const offset =
          e.line !== undefined && e.column !== undefined ? offsetOf(text, e.line, e.column) : 0;
        throw coerceError(e.message ?? "a syntax error", offset, {
          line: e.line,
          column: e.column,
        });
      }
    }
    // The free names are the input tabs the text reads (RELIX.md section 3.1); they are found when the engine is there.
    return textLeaf(text, engine === null ? [] : freeNamesOf(engine, text));
  },
  view(p): RelationView {
    const tables: { name: string; rows: number; columns: string[] }[] = [];
    for (const [name, t] of p.named) {
      tables.push({ name, rows: t.rows, columns: t.columns.map((c) => c.name) });
    }
    const columns = knownColumns(p);
    return {
      text: textOf(p),
      nodes: p.nodes,
      tables,
      ...(columns === null ? {} : { columns }),
    };
  },
};
