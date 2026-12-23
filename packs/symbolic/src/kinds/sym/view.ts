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
 * The viewer of `sym`, page side (UI-TOOLKIT.md sections 1.1 to 1.5, MATH.md section 9): the lines of the 2-D layout in a
 * scroll region, and under it the canonical text, which is always there (and the whole of the viewer when the view is
 * missing or damaged). It is output only. The picture is drawn with box characters, so it is hidden from assistive
 * technology and the text is the accessible form; both regions are in the tab order so that a keyboard can scroll them.
 * DOM from `createElement` and `textContent` only; the one style is an adopted stylesheet in a shadow root (the CSP
 * forbids `<style>` and `style` attributes, docs/UI.md section 4). No import but types: this module is in the page chunk
 * and must not pull in the kernel. The worker side is `view-data.ts`.
 */

/** What `view` of the kind sends. */
export interface SymView {
  readonly lines: readonly string[];
  readonly nodes: number;
  readonly width: number;
  /** True when the lines were cut: to the rows the host asked for, or a line or the picture over the layout's limits. */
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

// The most the page draws, whatever a view holds (the layout's own limits are MAX_LINES and MAX_LAYOUT_WIDTH).
const MAX_DRAWN_LINES = 2_000;
const MAX_DRAWN_WIDTH = 512;
const MAX_NOTE = 200;

export function isSymView(v: unknown): v is SymView {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  const lines = o["lines"];
  return (
    Array.isArray(lines) &&
    lines.slice(0, MAX_DRAWN_LINES).every((l) => typeof l === "string") &&
    Number.isSafeInteger(o["nodes"]) &&
    (o["nodes"] as number) >= 0 &&
    typeof o["cut"] === "boolean"
  );
}

const SHEET = `
:host { display: block; min-width: 0; color: var(--text); }
.layout, .plain {
  overflow: auto;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--text);
  background: var(--surface);
  border: var(--border-width) solid var(--border);
  border-radius: var(--radius-s);
}
.layout { max-height: 28rem; }
.layout pre {
  margin: 0;
  padding: var(--space-2);
  width: max-content;
  font: inherit;
  white-space: pre;
  line-height: 1.2;
}
.plain {
  margin: 0;
  padding: var(--space-2);
  max-height: 14rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.layout + .plain { margin-top: var(--space-2); }
.layout:focus-visible, .plain:focus-visible {
  outline: var(--focus-width) solid var(--focus);
  outline-offset: calc(-1 * var(--focus-width));
}
.hint { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text-muted); }
@media (forced-colors: active) {
  .layout, .plain { background: Canvas; color: CanvasText; border-color: CanvasText; }
  .hint { color: GrayText; }
  .layout:focus-visible, .plain:focus-visible { outline: 2px solid Highlight; }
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

/** A region a keyboard can reach and scroll, with a name. */
function scrollRegion(node: HTMLElement, label: string): void {
  node.setAttribute("tabindex", "0");
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", label);
}

/** The lines to draw and whether any were left out here. */
function drawn(v: SymView): { readonly text: string; readonly cut: boolean } {
  let cut = v.cut || v.lines.length > MAX_DRAWN_LINES;
  const lines = v.lines.slice(0, MAX_DRAWN_LINES).map((l) => {
    if (l.length <= MAX_DRAWN_WIDTH) return l;
    cut = true;
    return `${l.slice(0, MAX_DRAWN_WIDTH - 1)}…`;
  });
  return { text: lines.join("\n"), cut };
}

/** What is not all there, in at most two short sentences; "" when everything is shown. */
function hint(o: Output, v: SymView | null, pictureCut: boolean): string {
  const parts: string[] = [];
  if (v !== null && v.lines.length === 0 && typeof v.note === "string" && v.note !== "") {
    const note = v.note.slice(0, MAX_NOTE);
    parts.push(`No picture: ${note}${note.endsWith(".") ? "" : "."}`);
  } else if (pictureCut) {
    parts.push(o.truncated ? "The picture is cut." : "The picture is cut. The text is complete.");
  }
  if (o.truncated)
    parts.push(
      `Only the first ${o.text.length.toLocaleString("en-US")} characters of the text are shown.`,
    );
  return parts.join(" ");
}

/** The shape in a few words, as the host puts it after the noun: how big the expression is. */
export function summaryLine(o: Output): string | null {
  if (!isSymView(o.view)) return null;
  const n = o.view.nodes;
  return `${n.toLocaleString("en-US")} ${n === 1 ? "node" : "nodes"}`;
}

export function renderSym(o: Output): HTMLElement {
  const host = el("div");
  const root = host.attachShadow({ mode: "open" });
  const s = sharedSheet();
  if (s !== null) root.adoptedStyleSheets = [s];
  const v = isSymView(o.view) ? o.view : null;
  const picture = v !== null && v.lines.length > 0 ? drawn(v) : null;
  const said = hint(o, v, picture?.cut === true);
  if (said !== "") root.append(el("p", "hint", said));
  if (picture !== null) {
    const region = el("div", "layout");
    scrollRegion(region, "Picture of the expression");
    const pre = el("pre", undefined, picture.text);
    pre.setAttribute("aria-hidden", "true");
    region.append(pre);
    root.append(region);
  }
  const plain = el("pre", "plain", o.text);
  scrollRegion(plain, "Expression as text");
  root.append(plain);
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
    download: (output: Output) => ({
      filename: "expression.txt",
      mime: "text/plain;charset=utf-8",
      bytes: new TextEncoder().encode(output.text),
    }),
    /** The "Convert to bytes" menu (UI-TOOLKIT.md section 1.5). */
    bytesOps: [{ op: "algebra:to-text", label: "Expression to text" }],
  };
}
