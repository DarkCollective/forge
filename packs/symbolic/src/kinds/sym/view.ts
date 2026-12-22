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
 * The viewer of `sym`, page side (UI-TOOLKIT.md sections 1.1 and 1.4, MATH.md section 9): the lines of the 2-D layout in a
 * `<pre>`, and under it the canonical text, which is always there (and the whole of the viewer when the view is missing or
 * damaged). It is output only. DOM from `createElement` and `textContent` only; the one style is an adopted stylesheet in a
 * shadow root (the CSP forbids `<style>` and `style` attributes, docs/UI.md section 4). No import but types: this module
 * is in the page chunk and must not pull in the kernel. The worker side is `view-data.ts`.
 */

/** What `view` of the kind sends. */
export interface SymView {
  readonly lines: readonly string[];
  readonly nodes: number;
  readonly width: number;
  /** True when the lines were cut to the rows the host asked for. */
  readonly cut: boolean;
  readonly note?: string;
}

/** The output of an `ext` value as the page gets it (the part this viewer reads). */
interface Output {
  readonly kind: "ext";
  readonly extKind: string;
  readonly text: string;
  readonly truncated: boolean;
  readonly view?: unknown;
}

export function isSymView(v: unknown): v is SymView {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    Array.isArray(o["lines"]) &&
    (o["lines"] as unknown[]).every((l) => typeof l === "string") &&
    typeof o["nodes"] === "number" &&
    typeof o["cut"] === "boolean"
  );
}

const SHEET = `
:host { display: block; min-width: 0; }
.layout, .plain {
  margin: 0;
  padding: var(--space-2);
  overflow: auto;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--text);
  background: var(--surface-2);
  border-radius: var(--radius-s);
}
.layout { white-space: pre; line-height: 1.2; }
.plain { margin-top: var(--space-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.hint { margin: var(--space-2) 0 0; font-size: var(--text-sm); color: var(--text-muted); }
@media (forced-colors: active) {
  .layout, .plain { background: Canvas; border: 1px solid CanvasText; }
  .hint { color: GrayText; }
}
`;

let sheet: CSSStyleSheet | null | undefined;

function sharedSheet(): CSSStyleSheet | null {
  if (sheet !== undefined) return sheet;
  try {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(SHEET);
  } catch {
    sheet = null;
  }
  return sheet;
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

/** The one-line summary: how big the expression is. */
export function summaryLine(o: Output): string | null {
  if (!isSymView(o.view)) return null;
  const n = o.view.nodes;
  return `An expression of ${n.toLocaleString("en-US")} ${n === 1 ? "node" : "nodes"}.`;
}

export function renderSym(o: Output): HTMLElement {
  const host = el("div");
  const root = host.attachShadow({ mode: "open" });
  const s = sharedSheet();
  if (s !== null) root.adoptedStyleSheets = [s];
  const v = isSymView(o.view) ? o.view : null;
  if (v !== null && v.lines.length > 0) {
    // the picture is drawn with box characters, so a reader gets the text as its name
    const pre = el("pre", "layout", v.lines.join("\n"));
    pre.setAttribute("role", "img");
    pre.setAttribute("aria-label", o.text);
    root.append(pre);
  }
  root.append(el("pre", "plain", o.text));
  if (v !== null && v.cut)
    root.append(el("p", "hint", "The picture is cut; the text below is complete."));
  else if (v?.note !== undefined) root.append(el("p", "hint", `No picture: ${v.note}`));
  if (o.truncated) root.append(el("p", "hint", "The text is cut."));
  return host;
}

export function createSymViewer() {
  return {
    kind: "sym",
    noun: "algebraic expression",
    render: (output: Output): HTMLElement => renderSym(output),
    summary: (output: Output): string | null => summaryLine(output),
    // Copy as infix text: the canonical text, which reads back to the same expression
    copyText: (output: Output): string => output.text,
  };
}
