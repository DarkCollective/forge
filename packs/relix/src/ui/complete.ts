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
 * Completion for a `relix-expr` (UI-TOOLKIT.md section 3.4; RELIX.md sections 2.3 and 4.2). Pure and synchronous, with no
 * engine: it offers
 *
 *  - the columns of the data entering the step (`HelperContext.inputs`, from the last bake), a name that is not a plain
 *    identifier written in backticks (RELIX.md section 4.2). A binary step has two inputs, and a column of both is offered
 *    under each, with the input's name in its detail;
 *  - the functions of the engine's catalogue (`functions.ts`), written with the opening parenthesis;
 *  - the `fl.*` names of `ctx.flFunctions` when the page supplies them. The `fl` library is R9a's, and no page supplies
 *    the list yet, so none is offered today.
 *
 * It offers nothing inside a string literal or a comment. The completion says what it replaces (`from`, `to`, UTF-16
 * offsets), because the text before the caret is the prefix being typed.
 */
import { OPERATORS } from "../operators.generated.js";
import { ENGINE_FUNCTIONS } from "./functions.js";

export interface CompletionInput {
  readonly name: string;
  readonly schema?: readonly { readonly name: string; readonly type: string }[];
}

export interface CompletionContext {
  readonly op: string;
  readonly param: string;
  readonly inputs?: readonly CompletionInput[];
  /** The `fl.*` function names (`fl.base64.decode`), when the page has them (R9a). */
  readonly flFunctions?: readonly string[];
}

export interface Completion {
  readonly label: string;
  readonly insert: string;
  readonly detail?: string;
  /** The UTF-16 offset where the replaced text starts (the prefix typed so far). */
  readonly from: number;
  /** The UTF-16 offset where it ends (the caret, or after a closing backtick that is already there). */
  readonly to: number;
}

/** The most items one list holds. */
export const MAX_COMPLETIONS = 100;

/** Words that a column of the same spelling would need backticks for. */
const RESERVED: ReadonlySet<string> = new Set(
  [
    ...OPERATORS.map((o) => o.keyword),
    "AND",
    "OR",
    "NOT",
    "IN",
    "LIKE",
    "IS",
    "NULL",
    "AS",
    "ASC",
    "DESC",
    "TRUE",
    "FALSE",
    "BETWEEN",
    "CASE",
    "WHEN",
    "THEN",
    "ELSE",
    "END",
    "DISTINCT",
    "NULLS",
    "FIRST",
    "LAST",
    "ROWS",
    "OVER",
    "PARTITION",
    "SORT",
    "BY",
    "QUERY",
    "FROM",
  ].map((w) => w.toUpperCase()),
);

const PLAIN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A column name as the clause writes it: bare when it is a plain identifier, else in backticks with a backtick doubled. */
export function columnInsert(name: string): string {
  return PLAIN.test(name) && !RESERVED.has(name.toUpperCase())
    ? name
    : `\`${name.replace(/`/g, "``")}\``;
}

type Where =
  | { readonly kind: "code" }
  | { readonly kind: "quoted" }
  | { readonly kind: "comment" }
  | { readonly kind: "backtick"; readonly start: number };

/** What the caret is inside: scans the text before it for strings, backticks and comments. */
function whereIs(text: string, caret: number): Where {
  let i = 0;
  while (i < caret) {
    const c = text[i] as string;
    const next = text[i + 1];
    if (c === "-" && next === "-") {
      const nl = text.indexOf("\n", i);
      if (nl < 0 || nl >= caret) return { kind: "comment" };
      i = nl + 1;
    } else if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0 || end + 2 > caret) return { kind: "comment" };
      i = end + 2;
    } else if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      for (;;) {
        if (j >= caret) return c === "`" ? { kind: "backtick", start: i } : { kind: "quoted" };
        if (text[j] === c) {
          // A doubled quote is one character of the literal.
          if (text[j + 1] === c) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  return { kind: "code" };
}

const WORD = /[\p{L}\p{N}_.]/u;

/** The start of the identifier that ends at `caret`, in UTF-16 units. */
function wordStart(text: string, caret: number): number {
  let at = caret;
  while (at > 0) {
    // A code point may be two units.
    const lo = text.charCodeAt(at - 1);
    const width = lo >= 0xdc00 && lo <= 0xdfff && at > 1 ? 2 : 1;
    const ch = text.slice(at - width, at);
    if (!WORD.test(ch)) break;
    at -= width;
  }
  return at;
}

function matches(label: string, prefix: string): number {
  if (prefix === "") return 0;
  const a = label.toLowerCase();
  const p = prefix.toLowerCase();
  if (a.startsWith(p)) return 0;
  return a.includes(p) ? 1 : -1;
}

/**
 * The completions at `caret`. An empty prefix lists everything (the Columns button and Ctrl+Space); `typing` is for the
 * page, which opens the list on its own only while an identifier is being typed (it passes the prefix's length).
 */
export function completeRelixExpr(
  text: string,
  caret: number,
  ctx: CompletionContext,
): readonly Completion[] {
  const at = Math.max(0, Math.min(caret, text.length));
  const where = whereIs(text, at);
  if (where.kind === "comment" || where.kind === "quoted") return [];

  const inBacktick = where.kind === "backtick";
  const from = where.kind === "backtick" ? where.start : wordStart(text, at);
  const prefix = where.kind === "backtick" ? text.slice(where.start + 1, at) : text.slice(from, at);
  // A closing backtick that is already after the caret is replaced with the name's own.
  const to = inBacktick && text[at] === "`" ? at + 1 : at;

  const ranked: { readonly rank: number; readonly group: number; readonly item: Completion }[] = [];
  // A column of two inputs is listed under each, and the list names the input when there are two (UI-TOOLKIT.md section 3.4).
  const inputs = ctx.inputs ?? [];
  const named = inputs.filter((i) => i.schema !== undefined).length > 1;
  for (const [index, input] of inputs.entries()) {
    const seen = new Set<string>();
    for (const c of input.schema ?? []) {
      const rank = matches(c.name, prefix);
      if (rank < 0 || seen.has(c.name)) continue;
      seen.add(c.name);
      ranked.push({
        rank,
        group: index,
        item: {
          label: c.name,
          insert: columnInsert(c.name),
          detail: named ? `${c.type}, ${input.name}` : c.type,
          from,
          to,
        },
      });
    }
  }
  if (!inBacktick) {
    for (const [name, category, min, max] of ENGINE_FUNCTIONS) {
      const rank = matches(name, prefix);
      if (rank < 0) continue;
      const args =
        max < 0
          ? `${min}+ args`
          : min === max
            ? `${min} arg${min === 1 ? "" : "s"}`
            : `${min} to ${max} args`;
      ranked.push({
        rank,
        group: inputs.length,
        item: { label: `${name}()`, insert: `${name}(`, detail: `${category}, ${args}`, from, to },
      });
    }
    for (const name of ctx.flFunctions ?? []) {
      const rank = matches(name, prefix);
      if (rank < 0) continue;
      ranked.push({
        rank,
        group: inputs.length + 1,
        item: { label: `${name}()`, insert: `${name}(`, detail: "fl", from, to },
      });
    }
  }
  ranked.sort((a, b) => a.rank - b.rank || a.group - b.group);
  return ranked.slice(0, MAX_COMPLETIONS).map((r) => r.item);
}
