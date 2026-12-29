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

import { css, html, nothing } from "lit";
import type { CSSResultGroup, PropertyValues, TemplateResult } from "lit";
import { customElement, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { classMap } from "lit/directives/class-map.js";
import { guard } from "lit/directives/guard.js";
import type { GridData, GridFormat, GridIssue } from "../packs/page-types.js";
import { ForgeDialog } from "../shell/forge-dialog.js";
import { actions } from "../state/app.js";
import type { DialogId } from "../state/types.js";
import { looksNamed, pastedBlock } from "./delimited.js";
import { gridRequest } from "./open.js";
import type { GridRequest } from "./open.js";
import {
  SheetHistory,
  blankSheet,
  cellText,
  deleteColumn,
  deleteRow,
  gridOf,
  insertColumn,
  insertRow,
  isBlankSheet,
  pasteBlock,
  placeText,
  setCell,
  setNamed,
  shapeText,
  sheetOf,
} from "./sheet.js";
import type { Cell, Sheet } from "./sheet.js";

/** At most this many issues are listed; the rest are counted. */
const SHOWN_ISSUES = 4;

/** What the grid comes to: computed once per change of the sheet or the format. */
interface Outcome {
  readonly grid: GridData;
  readonly text: string;
  readonly issues: readonly GridIssue[];
  readonly types: readonly string[];
  /** Why the text cannot be used, when it cannot. */
  readonly tooLong: string | null;
}

/** The grid editor (UI-TOOLKIT.md section 3.7): one dialog for every text that is a table. */
@customElement("forge-grid-dialog")
export class ForgeGridDialog extends ForgeDialog {
  static override styles: CSSResultGroup = [
    ForgeDialog.styles,
    css`
      dialog {
        width: min(64rem, calc(100vw - 2 * var(--space-4)));
      }
      .body {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        min-height: 0;
      }
      p {
        margin: 0;
      }
      .hint,
      .shape {
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      .problem {
        padding: var(--space-2);
        border-radius: var(--radius-s);
        background: var(--danger-soft);
        color: var(--danger);
        font-size: var(--text-sm);
      }
      .tools,
      .ends {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        flex: none;
      }
      .tools label {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        font-size: var(--text-sm);
      }
      .tools input[type="checkbox"] {
        min-height: 0;
      }
      .scroll {
        flex: 1 1 auto;
        min-height: 9rem;
        max-height: 55vh;
        overflow: auto;
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-m);
      }
      table {
        border-collapse: separate;
        border-spacing: 0;
      }
      th,
      td {
        padding: 0;
        border-inline-end: var(--border-width) solid var(--border);
        border-block-end: var(--border-width) solid var(--border);
        vertical-align: top;
      }
      thead th {
        position: sticky;
        inset-block-start: 0;
        z-index: 1;
        background: var(--surface-2);
        font-weight: var(--weight-medium);
        text-align: start;
      }
      th.number {
        position: sticky;
        inset-inline-start: 0;
        z-index: 1;
        min-width: 2.5rem;
        padding: var(--space-2);
        background: var(--surface-2);
        color: var(--text-muted);
        font-size: var(--text-xs);
        font-weight: normal;
        text-align: end;
      }
      td.corner {
        position: sticky;
        inset-block-start: 0;
        inset-inline-start: 0;
        z-index: 2;
        background: var(--surface-2);
      }
      th .plain {
        display: block;
        padding: var(--space-1) var(--space-2);
        color: var(--text-muted);
        font-size: var(--text-xs);
      }
      textarea {
        display: block;
        min-width: max(100%, 7rem);
        max-width: 24rem;
        min-height: var(--hit-min);
        max-height: 9rem;
        padding: calc((var(--hit-min) - 1.4em) / 2) var(--space-2);
        border: 0;
        border-radius: 0;
        background: transparent;
        font-family: var(--font-mono);
        line-height: 1.4;
        white-space: pre;
        overflow: hidden;
        resize: none;
        field-sizing: content;
      }
      th textarea {
        font-weight: var(--weight-bold);
      }
      textarea:focus {
        outline: var(--focus-width) solid var(--focus);
        outline-offset: calc(-1 * var(--focus-width));
        overflow: auto;
      }
      textarea[aria-invalid="true"] {
        box-shadow: inset 0 0 0 2px var(--danger);
      }
      textarea.noted {
        box-shadow: inset 0 -2px 0 0 var(--accent);
      }
      .issues {
        margin: 0;
        padding: 0;
        list-style: none;
        display: grid;
        gap: var(--space-1);
        font-size: var(--text-sm);
        flex: none;
      }
      .issues .error {
        color: var(--danger);
      }
      .issues button {
        min-height: var(--hit-min);
      }
      .ends .shape {
        margin-inline-end: auto;
      }
      @media (max-width: 40rem) {
        dialog {
          width: calc(100vw - 2 * var(--space-2));
          max-height: calc(100vh - 2 * var(--space-2));
        }
        .body {
          padding: var(--space-3);
        }
      }
    `,
  ];

  protected readonly dialogId: DialogId = "grid";

  protected get heading(): string {
    return this.request === null ? "Edit as a grid" : `Edit ${this.request.subject}`;
  }

  private request: GridRequest | null = null;
  @state() private formatIndex = 0;
  private history = new SheetHistory(blankSheet(false));
  /** The sheet as it was opened: the same one again means there is nothing to use or lose. */
  private opened: Sheet = this.history.sheet;
  private openedFormat = 0;
  /** Why the text could not be read, with the grid empty. */
  @state() private unread: string | null = null;
  @state() private readNote: string | null = null;
  @state() private at: Cell = { row: 0, column: 0 };
  /** The person tried to close with changes: the dialog asks. */
  @state() private asking = false;
  @state() private spoken = "";
  private memo: { sheet: Sheet; format: GridFormat; outcome: Outcome } | null = null;

  private get format(): GridFormat {
    return this.request?.formats[this.formatIndex] as GridFormat;
  }

  private get changed(): boolean {
    return this.history.sheet !== this.opened || this.formatIndex !== this.openedFormat;
  }

  protected override willUpdate(changed: PropertyValues): void {
    super.willUpdate(changed);
    const next = this.isOpen ? gridRequest() : null;
    if (next === this.request) return;
    this.request = next;
    this.memo = null;
    if (next !== null) this.start(next);
  }

  private start(request: GridRequest): void {
    this.formatIndex = this.openedFormat = request.index;
    this.unread = this.readNote = null;
    this.asking = false;
    this.spoken = "";
    const format = this.format;
    let sheet = blankSheet(format.names === "required");
    if (request.text.trim() !== "") {
      const read = format.read(request.text);
      if (!read.ok) this.unread = read.message;
      else {
        const columns = read.grid.names?.length ?? read.grid.rows[0]?.length ?? 0;
        const tooBig = this.overLimit(read.grid.rows.length, columns);
        if (tooBig !== null) this.unread = tooBig;
        else {
          sheet = sheetOf(read.grid);
          this.readNote = read.note ?? null;
        }
      }
    }
    this.history = new SheetHistory(sheet);
    this.opened = sheet;
    this.at = { row: sheet.names === undefined ? 0 : -1, column: 0 };
    void this.updateComplete.then(() => this.focusCell(this.at));
  }

  private overLimit(rows: number, columns: number): string | null {
    const { limits } = this.format;
    if (rows <= limits.rows && columns <= limits.columns && rows * columns <= limits.cells) {
      return null;
    }
    const n = (x: number): string => x.toLocaleString("en-US");
    return `The grid holds at most ${n(limits.rows)} rows, ${n(limits.columns)} columns and ${n(limits.cells)} cells. This would be ${n(rows)} by ${n(columns)}.`;
  }

  private outcome(): Outcome {
    const { sheet } = this.history;
    const { format } = this;
    if (this.memo?.sheet === sheet && this.memo.format === format) return this.memo.outcome;
    const grid = gridOf(sheet);
    const text = isBlankSheet(sheet) && grid.rows.length === 0 ? "" : format.write(grid);
    const limit = Math.min(format.limits.chars ?? Infinity, this.request?.maxChars ?? Infinity);
    const length = Number.isFinite(limit) ? [...text].length : 0;
    const n = (x: number): string => x.toLocaleString("en-US");
    const outcome: Outcome = {
      grid,
      text,
      issues: text === "" ? [] : format.issues(grid),
      types: format.columnTypes?.(grid) ?? [],
      tooLong:
        length > limit
          ? `The text is ${n(length)} characters long. At most ${n(limit)} fit here.`
          : null,
    };
    this.memo = { sheet, format, outcome };
    return outcome;
  }

  // ---- closing -------------------------------------------------------------------------------------

  protected override mayClose(): boolean {
    if (!this.changed || this.asking) return true;
    this.asking = true;
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>("button.keep")?.focus(),
    );
    return false;
  }

  private use(): void {
    const { request } = this;
    const { text, issues, tooLong } = this.outcome();
    if (request === null || tooLong !== null || issues.some((i) => i.severity === "error")) return;
    // An untouched grid leaves the text as it was, down to its spaces.
    const same = !this.changed;
    actions.closeDialog();
    if (!same) request.apply(text);
  }

  // ---- edits ---------------------------------------------------------------------------------------

  private change(next: Sheet, typing: string | null = null): boolean {
    const rows = next.rows.length;
    const grew = rows > this.history.sheet.rows.length || next.columns > this.history.sheet.columns;
    const over = grew ? this.overLimit(rows, next.columns) : null;
    if (over !== null) {
      this.spoken = over;
      return false;
    }
    if (!this.history.push(next, typing)) return false;
    this.unread = null;
    this.asking = false;
    this.spoken = "";
    this.requestUpdate();
    return true;
  }

  private clampAt(): void {
    const { sheet } = this.history;
    const top = sheet.names === undefined ? 0 : -1;
    this.at = {
      row: Math.max(top, Math.min(this.at.row, sheet.rows.length - 1)),
      column: Math.max(0, Math.min(this.at.column, sheet.columns - 1)),
    };
  }

  private step(back: boolean): void {
    if (!(back ? this.history.undo() : this.history.redo())) return;
    this.asking = false;
    this.clampAt();
    this.spoken = back ? "Undone" : "Done again";
    this.requestUpdate();
    void this.updateComplete.then(() => this.focusCell(this.at));
  }

  private structure(next: Sheet, at: Cell, said: string): void {
    if (!this.change(next)) return;
    this.at = at;
    this.clampAt();
    this.spoken = said;
    void this.updateComplete.then(() => this.focusCell(this.at));
  }

  private addRow(): void {
    const at = this.at.row + 1;
    this.structure(
      insertRow(this.history.sheet, at),
      { row: at, column: 0 },
      `Row ${at + 1} added`,
    );
  }

  private addColumn(): void {
    const { sheet } = this.history;
    const at = this.at.column + 1;
    this.structure(
      insertColumn(sheet, at),
      { row: sheet.names === undefined ? this.at.row : -1, column: at },
      `Column ${at + 1} added`,
    );
  }

  private removeRow(): void {
    const { row } = this.at;
    this.structure(deleteRow(this.history.sheet, row), this.at, `Row ${row + 1} deleted`);
  }

  private removeColumn(): void {
    const { column } = this.at;
    this.structure(
      deleteColumn(this.history.sheet, column),
      this.at,
      `Column ${column + 1} deleted`,
    );
  }

  private onNamed(e: Event): void {
    const named = (e.target as HTMLInputElement).checked;
    if (this.change(setNamed(this.history.sheet, named))) this.clampAt();
  }

  private onFormat(e: Event): void {
    this.formatIndex = Number((e.target as HTMLSelectElement).value);
    this.asking = false;
    const { names } = this.format;
    // Names have no place in a matrix: they become its first row, where they can be seen and deleted.
    if (names !== "optional") this.change(setNamed(this.history.sheet, names === "required"));
    this.clampAt();
  }

  private onCellInput(e: Event, at: Cell): void {
    const text = (e.target as HTMLTextAreaElement).value;
    this.change(setCell(this.history.sheet, at, text), `${at.row}:${at.column}`);
  }

  private onPaste(e: ClipboardEvent, at: Cell): void {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    const { format } = this;
    const { sheet } = this.history;
    // A matrix in brackets is a block too.
    const read = format.names === "none" && /^\s*\[/.test(text) ? format.read(text) : undefined;
    const block = read?.ok === true ? read.grid.rows : pastedBlock(text);
    if (block === undefined) return;
    e.preventDefault();
    let from = at;
    // Into an empty table: a first row that looks like names goes to the names.
    if (at.row === 0 && sheet.names !== undefined && isBlankSheet(sheet) && looksNamed(block)) {
      from = { row: -1, column: at.column };
    }
    if (!this.change(pasteBlock(sheet, from, block))) return;
    const width = Math.max(...block.map((r) => r.length));
    this.spoken = `Pasted ${block.length} by ${width} cells`;
    void this.updateComplete.then(() => this.focusCell(from));
  }

  // ---- moving --------------------------------------------------------------------------------------

  private areaAt(at: Cell): HTMLTextAreaElement | null {
    return this.renderRoot.querySelector<HTMLTextAreaElement>(
      `textarea[data-cell="${at.row}:${at.column}"]`,
    );
  }

  /** Focuses a cell with its text selected, so that typing replaces it as in a spreadsheet. */
  private focusCell(at: Cell): void {
    const area = this.areaAt(at);
    if (area === null) return;
    area.focus();
    area.select();
    area.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  private move(rows: number, columns: number): void {
    const { sheet } = this.history;
    const top = sheet.names === undefined ? 0 : -1;
    const row = this.at.row + rows;
    const column = this.at.column + columns;
    if (row < top || row >= sheet.rows.length || column < 0 || column >= sheet.columns) return;
    this.focusCell({ row, column });
  }

  private onKey(e: KeyboardEvent, at: Cell): void {
    if (e.isComposing) return;
    const area = e.target as HTMLTextAreaElement;
    const command = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    const { sheet } = this.history;
    const top = sheet.names === undefined ? 0 : -1;
    const handled = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (command && !e.altKey && (key === "z" || key === "y")) {
      handled();
      this.step(key === "z" && !e.shiftKey);
      return;
    }
    if (command && (e.key === "Home" || e.key === "End")) {
      handled();
      this.focusCell(
        e.key === "Home"
          ? { row: top, column: 0 }
          : { row: sheet.rows.length - 1, column: sheet.columns - 1 },
      );
      return;
    }
    if (e.key === "Enter") {
      if (command) {
        handled();
        this.use();
        return;
      }
      // Shift or Alt with Enter is a line break in the cell, as in a spreadsheet; the browser makes it for Shift.
      if (e.shiftKey) return;
      handled();
      if (e.altKey) {
        area.setRangeText("\n", area.selectionStart, area.selectionEnd, "end");
        area.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      // Below the last row, a new one, unless this one is still empty.
      const row = sheet.rows[at.row];
      if (at.row === sheet.rows.length - 1 && row?.some((c) => c.trim() !== "")) {
        const next = insertRow(sheet, at.row + 1, false);
        this.structure(next, { row: at.row + 1, column: at.column }, `Row ${at.row + 2} added`);
      } else this.move(1, 0);
      return;
    }
    if (command || e.altKey || e.shiftKey) return;
    const { value, selectionStart: start, selectionEnd: end } = area;
    // The whole cell selected (or nothing in it) is a cell that was moved to, not one being typed in.
    const whole = start === 0 && end === value.length;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      if (!whole && value.includes("\n")) return;
      handled();
      this.move(e.key === "ArrowUp" ? -1 : 1, 0);
    } else if (e.key === "ArrowLeft" && (whole || end === 0)) {
      handled();
      this.move(0, -1);
    } else if (e.key === "ArrowRight" && (whole || start === value.length)) {
      handled();
      this.move(0, 1);
    } else if (e.key === "F2") {
      handled();
      area.setSelectionRange(value.length, value.length);
    }
  }

  // ---- render --------------------------------------------------------------------------------------

  private renderCell(at: Cell, label: string, issue: GridIssue | undefined) {
    const text = cellText(this.history.sheet, at);
    const bad = issue?.severity === "error";
    return html`<textarea
      class=${classMap({ noted: issue?.severity === "note" })}
      data-cell="${at.row}:${at.column}"
      rows="1"
      cols="10"
      aria-label=${label}
      aria-invalid=${bad ? "true" : "false"}
      title=${issue?.message ?? nothing}
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      .value=${live(text)}
      @focus=${() => {
        if (this.at.row !== at.row || this.at.column !== at.column) {
          this.history.settle();
          this.at = at;
        }
      }}
      @input=${(e: Event) => this.onCellInput(e, at)}
      @paste=${(e: ClipboardEvent) => this.onPaste(e, at)}
      @keydown=${(e: KeyboardEvent) => this.onKey(e, at)}
    ></textarea>`;
  }

  private renderTable(outcome: Outcome) {
    const { sheet } = this.history;
    const issues = new Map<string, GridIssue>();
    for (const issue of outcome.issues) {
      if (issue.row === undefined || issue.column === undefined) continue;
      const key = `${issue.row}:${issue.column}`;
      if (issues.get(key)?.severity !== "error") issues.set(key, issue);
    }
    const columns = Array.from({ length: sheet.columns }, (_, c) => c);
    const nameOf = (c: number): string => sheet.names?.[c]?.trim() || `column ${c + 1}`;
    return html`<div class="scroll">
      <table aria-label=${this.heading}>
        <thead>
          <tr>
            <td class="corner"></td>
            ${columns.map((c) => {
              const type = outcome.types[c] ?? "";
              return html`<th scope="col">
                ${
                  sheet.names === undefined
                    ? html`<span class="plain">${c + 1}</span>`
                    : this.renderCell(
                        { row: -1, column: c },
                        `Name of column ${c + 1}`,
                        issues.get(`-1:${c}`),
                      )
                }
                ${type === "" ? nothing : html`<span class="plain">${type}</span>`}
              </th>`;
            })}
          </tr>
        </thead>
        <tbody>
          ${sheet.rows.map((row, r) => {
            const found = columns.map((c) => issues.get(`${r}:${c}`));
            const said = found
              .map((i) => (i === undefined ? "" : i.severity + i.message))
              .join("|");
            // A row is drawn again only when something in it changed: a grid may have thousands of cells.
            return html`<tr>
              ${guard(
                [row, r, sheet.names, said],
                () =>
                  html`<th class="number" scope="row">${r + 1}</th>
                    ${columns.map(
                      (c) =>
                        html`<td>
                          ${this.renderCell({ row: r, column: c }, `Row ${r + 1}, ${nameOf(c)}`, found[c])}
                        </td>`,
                    )}`,
              )}
            </tr>`;
          })}
        </tbody>
      </table>
    </div>`;
  }

  private renderTools() {
    const { sheet } = this.history;
    const { format, at } = this;
    const formats = this.request?.formats ?? [];
    return html`<div class="tools">
      <button type="button" ?disabled=${!this.history.canUndo} @click=${() => this.step(true)}>
        Undo
      </button>
      <button type="button" ?disabled=${!this.history.canRedo} @click=${() => this.step(false)}>
        Redo
      </button>
      <button type="button" @click=${this.addRow}>Add row</button>
      <button type="button" @click=${this.addColumn}>Add column</button>
      <button
        type="button"
        ?disabled=${at.row < 0 || sheet.rows.length === 0}
        @click=${this.removeRow}
      >
        ${at.row < 0 ? "Delete row" : `Delete row ${at.row + 1}`}
      </button>
      <button type="button" ?disabled=${sheet.columns <= 1} @click=${this.removeColumn}>
        Delete column ${at.column + 1}
      </button>
      ${
        format.names === "optional"
          ? html`<label
              ><input
                type="checkbox"
                .checked=${live(sheet.names !== undefined)}
                @change=${this.onNamed}
              />
              First row is names</label
            >`
          : nothing
      }
      ${
        formats.length > 1
          ? html`<label
              >Write as
              <select @change=${this.onFormat}>
                ${formats.map(
                  (f, i) =>
                    html`<option value=${i} ?selected=${i === this.formatIndex}>
                      ${f.label}
                    </option>`,
                )}
              </select></label
            >`
          : nothing
      }
    </div>`;
  }

  private renderIssues(outcome: Outcome) {
    const all = [
      ...outcome.issues.filter((i) => i.severity === "error"),
      ...outcome.issues.filter((i) => i.severity === "note"),
    ];
    if (all.length === 0) return nothing;
    const more = all.length - SHOWN_ISSUES;
    return html`<ul class="issues" aria-label="Notes on the grid">
      ${all.slice(0, SHOWN_ISSUES).map((issue) => {
        const place = placeText(this.history.sheet, issue);
        return html`<li class=${issue.severity}>
          ${place === "" ? nothing : `${place}: `}${issue.message}
          ${
            issue.row === undefined || issue.column === undefined
              ? nothing
              : html`<button
                  type="button"
                  class="ghost"
                  aria-label="Go to ${place}"
                  @click=${() =>
                    this.focusCell({ row: issue.row as number, column: issue.column as number })}
                >
                  Go to
                </button>`
          }
        </li>`;
      })}
      ${more > 0 ? html`<li>And ${more} more.</li>` : nothing}
    </ul>`;
  }

  private renderEnds(outcome: Outcome) {
    if (this.asking) {
      return html`<div class="ends" role="group" aria-label="Unsaved changes">
        <span class="shape">Close and lose the changes?</span>
        <button type="button" @click=${() => actions.closeDialog()}>Lose the changes</button>
        <button
          type="button"
          class="primary keep"
          @click=${() => {
            this.asking = false;
            void this.updateComplete.then(() => this.focusCell(this.at));
          }}
        >
          Keep editing
        </button>
      </div>`;
    }
    const bad = outcome.tooLong !== null || outcome.issues.some((i) => i.severity === "error");
    return html`<div class="ends">
      <span class="shape">${shapeText(outcome.grid)}</span>
      <button
        type="button"
        @click=${() => {
          if (this.mayClose()) actions.closeDialog();
        }}
      >
        Cancel
      </button>
      <button type="button" class="primary" ?disabled=${bad} @click=${this.use}>
        Use the grid
      </button>
    </div>`;
  }

  protected renderBody(): TemplateResult {
    if (this.request === null) return html``;
    const outcome = this.outcome();
    return html`${
        this.unread === null
          ? nothing
          : html`<p class="problem">
              The text is not shown as a grid. ${this.unread} It stays as it is unless you use a new
              grid.
            </p>`
      }
      ${this.format.hint === undefined ? nothing : html`<p class="hint">${this.format.hint}</p>`}
      ${this.readNote === null ? nothing : html`<p class="hint">${this.readNote}</p>`}
      ${this.renderTools()} ${this.renderTable(outcome)}
      ${outcome.tooLong === null ? nothing : html`<p class="problem">${outcome.tooLong}</p>`}
      ${this.renderIssues(outcome)} ${this.renderEnds(outcome)}
      <p class="sr-only" role="status" aria-live="polite">${this.spoken}</p>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-grid-dialog": ForgeGridDialog;
  }
}
