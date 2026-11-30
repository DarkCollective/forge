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
 * The viewer of `relation` (RELIX.md section 2.2): the text form, the node count and the tables the relation reads. It does
 * not run the query. Nodes are built with `createElement` and `textContent` only; the one style is an adopted stylesheet in
 * a shadow root, as the CSP forbids `<style>` and `style` attributes (docs/UI.md section 4).
 */
import type { ExtOutput, Viewer } from "./page-types.js";

/** What `view` of the kind sends: `RelationView` in `kinds/relation/kind.ts`, checked here because it crossed a worker. */
export interface View {
  readonly text: string;
  readonly nodes: number;
  readonly tables: readonly {
    readonly name: string;
    readonly rows: number;
    readonly columns: readonly string[];
  }[];
}

export function isView(v: unknown): v is View {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o["text"] === "string" &&
    typeof o["nodes"] === "number" &&
    Array.isArray(o["tables"]) &&
    (o["tables"] as unknown[]).every((t) => {
      if (typeof t !== "object" || t === null) return false;
      const r = t as Record<string, unknown>;
      return (
        typeof r["name"] === "string" &&
        typeof r["rows"] === "number" &&
        Array.isArray(r["columns"]) &&
        (r["columns"] as unknown[]).every((c) => typeof c === "string")
      );
    })
  );
}

const SHEET_TEXT = `
:host { display: block; min-width: 0; }
.summary { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text); }
.query {
  margin: 0;
  padding: var(--space-2);
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--text);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
.tables { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; gap: var(--space-1); }
.tables li { font-size: var(--text-sm); color: var(--text); }
.name { font-family: var(--font-mono); }
.hint { margin: var(--space-2) 0 0; font-size: var(--text-sm); color: var(--text-muted); }
@media (forced-colors: active) {
  .query { background: Canvas; border: 1px solid CanvasText; }
  .hint { color: GrayText; }
}
`;

let sheet: CSSStyleSheet | null | undefined;

function sharedSheet(): CSSStyleSheet | null {
  if (sheet !== undefined) return sheet;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(SHEET_TEXT);
  } catch {
    sheet = null;
  }
  return sheet;
}

const plural = (n: number, one: string, many: string): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The first line: how big the query is. */
export function summaryLine(view: View): string {
  return `A query of ${plural(view.nodes, "step", "steps")} over ${plural(view.tables.length, "table", "tables")}. It has not run.`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderRelation(output: ExtOutput): HTMLElement {
  if (!isView(output.view)) throw new Error("the output carries no relation view");
  const view = output.view;
  const host = el("div");
  const root = host.attachShadow({ mode: "open" });
  const s = sharedSheet();
  if (s !== null) root.adoptedStyleSheets = [s];
  root.append(el("p", "summary", summaryLine(view)));
  root.append(el("pre", "query", view.text));
  if (view.tables.length > 0) {
    const list = el("ul", "tables");
    for (const t of view.tables) {
      const li = el("li");
      li.append(
        el("span", "name", t.name),
        document.createTextNode(
          `: ${plural(t.rows, "row", "rows")}, columns ${t.columns.join(", ")}`,
        ),
      );
      list.append(li);
    }
    root.append(list);
  }
  if (output.truncated) root.append(el("p", "hint", "The text is cut."));
  return host;
}

export function createRelationViewer(): Viewer {
  return {
    kind: "relation",
    noun: "relation",
    render: (output) => renderRelation(output),
    summary: (output) => (isView(output.view) ? summaryLine(output.view) : null),
    copyText: (output) => (isView(output.view) ? output.view.text : output.text),
    repairs: [{ from: "table", op: "relix:from", label: "Start a query from the table" }],
  };
}
