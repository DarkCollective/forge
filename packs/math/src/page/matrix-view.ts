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
 * The viewer of `matrix`, page side (UI-TOOLKIT.md sections 1.1 to 1.5, MATH.md section 9): a summary line and a native
 * `<table>` with column and row numbers inside one focusable, labelled scroll region with sticky headers. The table is not
 * a `role="grid"`: screen readers read a native table, and the region scrolls with the keyboard. Nothing is windowed: a
 * matrix has at most 4096 cells, under the 5,000 that the table viewer draws whole (UI-TOOLKIT.md section 1.7). The
 * canonical text is not printed: Copy and Download give it. DOM from `createElement` and `textContent` only; the one
 * style is an adopted stylesheet in a shadow root (the CSP forbids `<style>` and `style` attributes, docs/UI.md
 * section 4). No import but types: this module is in the page chunk and must not pull in the kernel. The worker side is
 * `../kinds/matrix/view-data.ts`.
 */

/** What `view` of the kind sends. */
export interface MatrixView {
  readonly rows: number;
  readonly cols: number;
  /** A vector is one row. */
  readonly vector: boolean;
  /** Whether every cell is exact; null when a cell is of a kind that does not say. */
  readonly exact: boolean | null;
  /** The texts of the cells of the first rows (the host asks for at most so many), each row `cols` long. */
  readonly cells: readonly (readonly string[])[];
  /** True when the text of some cell was cut (it then ends in "…"). */
  readonly cut: boolean;
}

/** The output of an `ext` value as the page gets it (the part this viewer reads). */
interface Output {
  readonly kind: "ext";
  readonly extKind: string;
  readonly text: string;
  readonly truncated: boolean;
  readonly view?: unknown;
}

const MAX_SIDE = 256;
const MAX_CELLS = 4096;

const isSide = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= MAX_SIDE;

/** Whether `v` is a view this viewer can draw: the shape, the caps and the counts all agree. */
export function isMatrixView(v: unknown): v is MatrixView {
  if (typeof v !== "object" || v === null) return false;
  const { rows, cols, vector, exact, cells, cut } = v as Record<string, unknown>;
  if (!isSide(rows) || !isSide(cols) || rows * cols > MAX_CELLS) return false;
  if (typeof vector !== "boolean" || typeof cut !== "boolean") return false;
  if (vector && rows !== 1) return false;
  if (exact !== null && typeof exact !== "boolean") return false;
  if (!Array.isArray(cells) || cells.length > rows) return false;
  // `Array.from` visits the holes of a sparse array, which `every` would skip
  return Array.from(cells as unknown[]).every(
    (row) =>
      Array.isArray(row) &&
      row.length === cols &&
      Array.from(row as unknown[]).every((c) => typeof c === "string"),
  );
}

const count = (n: number): string => n.toLocaleString("en-US");

/** "3 by 4", or "vector of 3". */
export function shapeText(v: MatrixView): string {
  return v.vector ? `vector of ${count(v.cols)}` : `${count(v.rows)} by ${count(v.cols)}`;
}

/** The line above the grid: the shape, exact or approximate, and what is cut. */
export function summaryLine(v: MatrixView): string {
  const shape = v.vector
    ? `Vector of ${count(v.cols)}`
    : `${count(v.rows)} by ${count(v.cols)} matrix`;
  const exact = v.exact === null ? "" : v.exact ? ", exact" : ", approximate";
  const rows = v.cells.length < v.rows ? ` Showing the first ${count(v.cells.length)} rows.` : "";
  const cut = v.cut ? " Long values are cut and end in …." : "";
  return `${shape}${exact}.${rows}${cut}`;
}

const SHEET = `
/* the host shrinks with the pane, so that the grid scrolls inside it and never runs under the footer */
:host { display: flex; flex-direction: column; min-width: 0; min-height: 8rem; }
.summary { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text); }
.grid {
  overflow: auto;
  min-height: 0;
  max-height: 28rem;
  border: var(--border-width) solid var(--border);
  border-radius: var(--radius-s);
  background: var(--surface);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}
.grid:focus-visible {
  outline: var(--focus-width) solid var(--focus);
  outline-offset: var(--focus-offset);
}
table { border-collapse: separate; border-spacing: 0; width: max-content; }
th, td {
  box-sizing: border-box;
  min-width: 3rem;
  padding: var(--space-1) var(--space-3);
  border-bottom: var(--border-width) solid var(--border);
  border-right: var(--border-width) solid var(--border);
  background: var(--surface);
  white-space: nowrap;
  text-align: right;
}
td { direction: ltr; unicode-bidi: isolate; }
th {
  background: var(--surface-2);
  color: var(--text-muted);
  font-weight: var(--weight-normal);
}
thead th, thead td { position: sticky; top: 0; z-index: 2; background: var(--surface-2); }
tbody th { position: sticky; left: 0; z-index: 1; }
thead td { left: 0; z-index: 3; }
@media (forced-colors: active) {
  .grid, th, td, thead th, thead td { background: Canvas; color: CanvasText; border-color: CanvasText; }
  th { color: GrayText; }
  .grid:focus-visible { outline: 2px solid Highlight; }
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
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function header(scope: "col" | "row", n: number): HTMLElement {
  const th = el("th", String(n));
  th.setAttribute("scope", scope);
  return th;
}

function table(v: MatrixView): HTMLElement {
  const t = el("table");
  t.setAttribute("aria-label", v.vector ? shapeText(v) : `${shapeText(v)} matrix`);
  const head = el("thead");
  const top = el("tr");
  // the corner above the row numbers; a vector has no row numbers
  if (!v.vector) top.append(el("td"));
  for (let j = 0; j < v.cols; j++) top.append(header("col", j + 1));
  head.append(top);
  const body = el("tbody");
  v.cells.forEach((row, i) => {
    const tr = el("tr");
    if (!v.vector) tr.append(header("row", i + 1));
    for (const c of row) tr.append(el("td", c));
    body.append(tr);
  });
  t.append(head, body);
  return t;
}

/** Throws for a missing or damaged view: the host then shows the text form. */
export function renderMatrix(o: Output): HTMLElement {
  const v = o.view;
  if (!isMatrixView(v) || v.cells.length === 0) throw new TypeError("the matrix has no view data");
  const host = el("div");
  const root = host.attachShadow({ mode: "open" });
  const s = sharedSheet();
  if (s !== null) root.adoptedStyleSheets = [s];
  const summary = el("p", summaryLine(v));
  summary.className = "summary";
  summary.id = "summary";
  const region = el("div");
  region.className = "grid";
  region.tabIndex = 0;
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", "Matrix cells");
  region.setAttribute("aria-describedby", "summary");
  region.append(table(v));
  root.append(summary, region);
  return host;
}

export function createMatrixViewer() {
  return {
    kind: "matrix",
    noun: "matrix",
    render: (output: Output): HTMLElement => renderMatrix(output),
    summary: (output: Output): string | null =>
      isMatrixView(output.view) ? shapeText(output.view) : null,
    copyText: (output: Output): string => output.text,
    download: (output: Output) => ({
      filename: "matrix.txt",
      mime: "text/plain;charset=utf-8",
      bytes: new TextEncoder().encode(output.text),
    }),
    bytesOps: [{ op: "calc:matrix-text", label: "Matrix to text" }],
  };
}
