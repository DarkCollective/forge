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
 * The viewer of `demo-tally` (UI-TOOLKIT.md section 1): a list of bars, one for each byte value, built with
 * `createElement` and `textContent` only. The only style is one adopted stylesheet over the app's tokens, in a shadow
 * root (the CSP forbids `<style>` and `style` attributes); a bar's length is set through the CSSOM.
 */
import type { ExtOutput, Viewer } from "./page-types.js";

/** What `view` of the kind sends: `TallyView` in `kinds/demo-tally/kind.ts`, checked here because it crossed a worker. */
interface View {
  readonly rows: readonly (readonly [number, number])[];
  readonly distinct: number;
  readonly total: number;
}

function isView(v: unknown): v is View {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    Array.isArray(o["rows"]) &&
    (o["rows"] as unknown[]).every(
      (r) =>
        Array.isArray(r) &&
        r.length === 2 &&
        Number.isInteger(r[0]) &&
        (r[0] as number) >= 0 &&
        (r[0] as number) <= 255 &&
        typeof r[1] === "number" &&
        r[1] >= 1,
    ) &&
    typeof o["distinct"] === "number" &&
    typeof o["total"] === "number"
  );
}

const SHEET_TEXT = `
:host { display: block; min-width: 0; }
.summary { margin: 0 0 var(--space-2); font-size: var(--text-sm); color: var(--text); }
.bars { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-1); }
.bar-row {
  display: grid;
  grid-template-columns: 5rem minmax(0, 1fr) 6rem;
  align-items: center;
  gap: var(--space-2);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--text);
}
.label { white-space: nowrap; }
.track { background: var(--surface-2); border-radius: var(--radius-s); height: 0.75rem; }
.fill {
  display: block;
  height: 100%;
  width: calc(var(--pct, 0) * 1%);
  min-width: 2px;
  background: var(--accent);
  border-radius: var(--radius-s);
}
.count { text-align: right; }
.hint { margin: var(--space-2) 0 0; font-size: var(--text-sm); color: var(--text-muted); }
@media (forced-colors: active) {
  .track { background: Canvas; border: 1px solid CanvasText; }
  .fill { background: Highlight; }
  .hint { color: GrayText; }
}
`;

let sheet: CSSStyleSheet | null | undefined;

/** One sheet for every viewer; `null` where the browser has no constructable stylesheets (the tokens still apply by inheritance). */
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

/** The first line: how many byte values and how many bytes. */
export function summaryLine(view: View): string {
  if (view.distinct === 0) return "An empty tally: no bytes counted.";
  return `${plural(view.distinct, "byte value", "byte values")}, ${plural(view.total, "byte", "bytes")} counted`;
}

/** `41`, or `41 (A)` for a printable ASCII byte. */
export function byteLabel(byte: number): string {
  const hex = (byte < 16 ? "0" : "") + byte.toString(16);
  return byte >= 0x20 && byte <= 0x7e ? `${hex} (${String.fromCharCode(byte)})` : hex;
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

export function renderTally(output: ExtOutput): HTMLElement {
  if (!isView(output.view)) throw new Error("the output carries no tally view");
  const view = output.view;
  const host = el("div");
  const root = host.attachShadow({ mode: "open" });
  const s = sharedSheet();
  if (s !== null) root.adoptedStyleSheets = [s];

  root.append(el("p", "summary", summaryLine(view)));
  const list = el("ul", "bars");
  const most = view.rows.reduce((m, r) => Math.max(m, r[1]), 1);
  for (const [byte, count] of view.rows) {
    const row = el("li", "bar-row");
    const label = byteLabel(byte);
    row.setAttribute("aria-label", `${label}: ${count.toLocaleString("en-US")}`);
    const name = el("span", "label", label);
    name.setAttribute("aria-hidden", "true");
    const track = el("span", "track");
    track.setAttribute("aria-hidden", "true");
    const fill = el("span", "fill");
    // the length goes through the CSSOM: a `style` attribute is blocked by the CSP
    fill.style.setProperty("--pct", String(Math.max(0, Math.min(100, (count / most) * 100))));
    track.append(fill);
    const n = el("span", "count", count.toLocaleString("en-US"));
    n.setAttribute("aria-hidden", "true");
    row.append(name, track, n);
    list.append(row);
  }
  root.append(list);
  if (view.rows.length < view.distinct) {
    root.append(
      el(
        "p",
        "hint",
        `Showing the first ${view.rows.length.toLocaleString("en-US")} of ${view.distinct.toLocaleString("en-US")} byte values.`,
      ),
    );
  }
  return host;
}

export function createTallyViewer(): Viewer {
  return {
    kind: "demo-tally",
    noun: "byte tally",
    render: (output) => renderTally(output),
    summary(output) {
      return isView(output.view) ? summaryLine(output.view) : null;
    },
    repairs: [{ from: "bytes", op: "demo:tally", label: "Count the byte values" }],
  };
}
