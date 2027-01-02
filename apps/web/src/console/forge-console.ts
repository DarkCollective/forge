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
import { LitElement, css, html, nothing } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";
import { baseStyles, paneStyles } from "../styles/shared.js";
import { store } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import type { ConsoleController, ConsoleViewState } from "./controller.js";
import { MAX_LEVEL_CHARS, type AskAnswers, type StackLevel } from "../fl/protocol.js";
import { FORMAT_COMMANDS, STYLE_LABELS, asNumberFormat, showNumbers } from "./format-setting.js";
import { MAX_NUMBER_DIGITS, NUMBER_STYLES, type NumberFormat } from "./number-format.js";
import { getConsoleController, getSolverModel } from "./instance.js";
import { insertItem, subjectsOf, type MenuItem, type Subject } from "./functions.js";
import { onLine, takeLine } from "./handoff.js";
import "./forge-ask.js";
import "./forge-functions.js";
import "./forge-solver.js";
import "./forge-variables.js";
import { MAX_NAME_CHARS } from "../variables/variable.js";

/**
 * Console pane (UI.md section 5): an FL read-eval-print loop over the console worker. Everything shown
 * is text (`${...}` bindings): output, errors, metadata and source never reach HTML.
 */
@customElement("forge-console")
export class ForgeConsole extends LitElement {
  static override styles = [
    baseStyles,
    paneStyles,
    css`
      :host {
        container-type: inline-size;
      }
      .pane-body {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        overflow: hidden;
      }
      .session {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        gap: var(--space-2);
      }
      /* A wide console is usually a low one: the stack stands beside the log, which keeps the full height for both. */
      @container (min-width: 50rem) {
        .session {
          flex-direction: row;
        }
        .session .stack {
          flex: 0 0 45%;
          max-height: none;
        }
        /* One row whatever the font: a second one would leave a low console no room for the levels. */
        .session .stack-bar {
          flex-wrap: nowrap;
          overflow-x: auto;
          scrollbar-width: thin;
        }
        .session .stack-bar > * {
          flex: none;
        }
        .session forge-ask,
        .session forge-functions,
        .session forge-solver,
        .session forge-variables {
          min-height: 0;
        }
      }
      forge-ask,
      forge-functions,
      forge-solver,
      forge-variables {
        flex: 1 1 60%;
        min-height: 6rem;
      }
      .scrollback {
        flex: 1;
        min-height: 3rem;
        overflow: auto;
        margin: 0;
        padding: var(--space-2);
        background: var(--bg);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
        font-family: var(--font-mono);
        font-size: var(--text-sm);
      }
      .entry {
        margin: 0;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      .entry.input .prompt {
        color: var(--accent);
        user-select: none;
      }
      .entry.error {
        color: var(--danger);
      }
      .entry.info {
        color: var(--text-muted);
      }
      .last {
        flex: none;
        max-height: 4.5em;
        overflow: auto;
        font-family: var(--font-mono);
        font-size: var(--text-sm);
      }
      .hint {
        flex: none;
        max-height: 8.5em;
        overflow: auto;
        padding: var(--space-1) var(--space-2);
        background: var(--surface-2);
        border-radius: var(--radius-s);
        font-size: var(--text-sm);
      }
      .hint .head {
        display: flex;
        align-items: flex-start;
        gap: var(--space-2);
      }
      .hint .head p {
        flex: 1;
        min-width: 0;
      }
      .hint .head code {
        margin-inline-end: var(--space-1);
        font-weight: var(--weight-bold);
        overflow-wrap: anywhere;
      }
      .hint ol {
        margin: 0;
        padding-inline-start: 1.5em;
      }
      .hint p {
        margin: 0;
      }
      .stack {
        display: flex;
        flex-direction: column;
        flex: 0 1 auto;
        min-height: 0;
        max-height: 55%;
        background: var(--surface-2);
        border-radius: var(--radius-s);
      }
      .stack-bar {
        display: flex;
        flex-wrap: wrap;
        flex: none;
        gap: var(--space-1) var(--space-2);
        align-items: center;
        padding: var(--space-1) var(--space-2);
      }
      .stack-bar h3 {
        color: var(--text-muted);
        font-size: var(--text-xs);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        margin-inline-end: auto;
      }
      .stack-bar label {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
        min-height: var(--hit-min);
        font-size: var(--text-sm);
      }
      .stack-bar input {
        min-height: 0;
        accent-color: var(--accent);
      }
      .store {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1) var(--space-2);
        padding: 0 var(--space-2) var(--space-1);
        font-size: var(--text-sm);
      }
      .store input {
        width: 10em;
        font-family: var(--font-mono);
      }
      .levels {
        flex: 1;
        min-height: 0;
        overflow: auto;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .levels button {
        width: 100%;
        min-height: 0;
        justify-content: flex-start;
        align-items: flex-end;
        padding: var(--space-1) var(--space-2);
        border-color: transparent;
        border-radius: 0;
        background: transparent;
        font-family: var(--font-mono);
        font-weight: var(--weight-normal);
        text-align: start;
      }
      .levels button[aria-pressed="true"] {
        background: var(--accent-soft);
        border-color: var(--accent);
      }
      .levels .n {
        flex: none;
        min-width: 2.5em;
        color: var(--text-muted);
      }
      .levels .value {
        min-width: 0;
        margin-inline-start: auto;
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }
      .levels .layout {
        overflow-x: auto;
        white-space: pre;
        line-height: 1.2;
      }
      .levels .more {
        padding: var(--space-1) var(--space-2);
        color: var(--text-muted);
        font-size: var(--text-sm);
      }
      .line {
        display: flex;
        gap: var(--space-2);
        align-items: center;
      }
      .line label {
        font-family: var(--font-mono);
        font-size: var(--text-sm);
        color: var(--accent);
        white-space: nowrap;
      }
      .line input {
        flex: 1;
        min-width: 0;
        font-family: var(--font-mono);
      }
      .pane-head {
        flex-wrap: wrap;
      }
      .tools {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
        align-items: center;
      }
      .tools select {
        max-width: 10rem;
      }
      .tools .format {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1);
        font-size: var(--text-sm);
      }
      .tools input[type="number"] {
        width: 4em;
      }
      details.inspector {
        flex: none;
        max-height: 40%;
        overflow: auto;
      }
      details.inspector summary {
        cursor: pointer;
        font-size: var(--text-sm);
        font-weight: var(--weight-bold);
        color: var(--text-muted);
        min-height: var(--hit-min);
        display: flex;
        align-items: center;
      }
      .inspect-form {
        display: flex;
        gap: var(--space-2);
        margin-bottom: var(--space-2);
      }
      .inspect-form input {
        flex: 1;
        min-width: 0;
        font-family: var(--font-mono);
      }
      .inspect-out h3 {
        font-size: var(--text-xs);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        margin-top: var(--space-2);
      }
      pre.block {
        margin: 0;
        padding: var(--space-2);
        background: var(--bg);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
        font-family: var(--font-mono);
        font-size: var(--text-sm);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      .err {
        color: var(--danger);
      }
    `,
  ];

  /** The chosen level of the stack, or 0: the buttons then act on level 1. */
  @state() private level = 0;
  /** What stands in the place of the log. */
  @state() private side: "log" | "functions" | "solver" | "variables" = "log";
  /** The function that the menu last put at the prompt: what it needs stands above the line until that runs. */
  @state() private hint: MenuItem | null = null;
  /** The prompt before and after the menu last put something there. */
  private put: { readonly before: string; readonly after: string } | null = null;
  /** The form of the Store button: null when it is closed, else what is wrong with the last name ("" for nothing). */
  @state() private storing: string | null = null;

  private readonly controller: ConsoleController = getConsoleController();
  private view: ConsoleViewState = this.controller.getState();
  private unsubscribe: (() => void) | undefined;
  private unwatch: (() => void) | undefined;
  /** The menu of a session, made when it is first shown. */
  private menu: { readonly of: readonly unknown[]; readonly subjects: readonly Subject[] } = {
    of: [],
    subjects: [],
  };
  // Re-render when the catalogue changes: the inspector's word list follows it.
  private readonly catalogue = new StoreController(this, store, (s) => s.catalogue);

  @query("input.cmd") private cmd?: HTMLInputElement;
  @query(".scrollback") private scrollback?: HTMLElement;
  @query(".levels") private levels?: HTMLElement;

  override connectedCallback(): void {
    super.connectedCallback();
    this.view = this.controller.getState();
    this.unsubscribe = this.controller.subscribe(() => {
      const before = this.view;
      this.view = this.controller.getState();
      const moved = this.view.panel !== before.panel;
      if (this.view.packs !== before.packs) getSolverModel().forget(); // a new session
      if (moved) this.level = 0;
      this.requestUpdate();
      if (before.asking !== null && this.view.asking === null) void this.focusCommand();
      if (moved || this.view.entries.length !== before.entries.length) void this.scrollToEnd();
    });
    this.controller.start();
    this.unwatch = onLine(() => void this.takeOffer());
    void this.takeOffer();
  }

  /** A pipeline that was opened here: it takes the place of what stands at the prompt, which Up brings back. */
  private async takeOffer(): Promise<void> {
    await this.updateComplete;
    const { cmd } = this;
    const offer = cmd === undefined ? null : takeLine();
    if (cmd === undefined || offer === null) return;
    if (cmd.value.trim() !== "") this.controller.history.push(cmd.value);
    this.side = "log";
    cmd.value = offer.line;
    this.put = null;
    this.hint = {
      word: "From the pipeline",
      says: "Press Enter to run it, or change it first.",
      more: offer.notes.join(" "),
      needs: [],
      insert: ["", ""],
      example: "",
    };
    cmd.focus();
    const at = offer.line.startsWith(" ") ? 0 : offer.line.length;
    cmd.setSelectionRange(at, at);
  }

  override disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.unwatch?.();
    super.disconnectedCallback();
  }

  /** Move focus to the input line (called by the shell's pane shortcuts). */
  focusPrimary(): void {
    const form = this.renderRoot.querySelector<HTMLElement>("forge-ask");
    (form ?? this.cmd ?? this.renderRoot.querySelector<HTMLElement>("h2"))?.focus();
  }

  /** After a form, back to the prompt, unless the user has gone elsewhere in the meantime. */
  private async focusCommand(): Promise<void> {
    const inForm = this.shadowRoot?.activeElement?.localName === "forge-ask";
    await this.updateComplete;
    if (inForm) this.cmd?.focus();
  }

  private async scrollToEnd(): Promise<void> {
    await this.updateComplete;
    // The newest entry and level 1 are both at the bottom.
    for (const el of [this.scrollback, this.levels]) if (el) el.scrollTop = el.scrollHeight;
  }

  private onKeydown(e: KeyboardEvent): void {
    const input = e.currentTarget as HTMLInputElement;
    const history = this.controller.history;
    if (e.key === "Enter") {
      e.preventDefault();
      if (this.view.busy) return;
      const line = input.value;
      input.value = "";
      this.hint = null;
      void this.controller.submit(line);
    } else if (e.key === "ArrowUp" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const previous = history.previous(input.value);
      if (previous !== undefined) {
        e.preventDefault();
        input.value = previous;
        input.setSelectionRange(previous.length, previous.length);
      }
    } else if (e.key === "ArrowDown" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const next = history.next();
      if (next !== undefined) {
        e.preventDefault();
        input.value = next;
        input.setSelectionRange(next.length, next.length);
      }
    } else if (e.key === "Escape") {
      if (this.view.pending !== "") {
        e.preventDefault();
        e.stopPropagation();
        this.controller.cancelPending();
      } else if (this.view.busy) {
        e.preventDefault();
        e.stopPropagation();
        this.controller.stop();
      }
    }
  }

  private onInspect(e: Event): void {
    e.preventDefault();
    const input = this.renderRoot.querySelector<HTMLInputElement>("input.word");
    if (input) void this.controller.inspect(input.value);
  }

  private wordNames(): string[] {
    const c = this.catalogue.value;
    return c.status === "ready" ? c.catalogue.ops.map((o) => o.qname) : [];
  }

  /** Show the functions, the solver form or the variables, or the log again when they are there already. */
  private async toggle(side: "functions" | "solver" | "variables"): Promise<void> {
    this.side = this.side === side ? "log" : side;
    await this.updateComplete;
    if (this.side === "log") return this.scrollToEnd();
    this.renderRoot.querySelector<HTMLElement>(`forge-${side}`)?.focus();
  }

  private subjects(): readonly Subject[] {
    const c = this.catalogue.value;
    const { vocabs, packs } = this.view;
    if (c.status !== "ready" || vocabs.length === 0) return [];
    const of = [c.catalogue, vocabs, packs];
    if (of.some((x, i) => x !== this.menu.of[i]))
      this.menu = { of, subjects: subjectsOf(c.catalogue, vocabs, packs) };
    return this.menu.subjects;
  }

  /** Put a function of the menu at the prompt, where the cursor was, and go there. */
  private choose(item: MenuItem): void {
    const { cmd } = this;
    if (cmd === undefined || this.view.busy) return;
    const from = cmd.selectionStart ?? cmd.value.length;
    const to = cmd.selectionEnd ?? from;
    const before = cmd.value;
    // another choice while a quoted blank waits takes the place of the first
    const other =
      this.put?.after === before && from === to && before.slice(from - 1, from + 1) === '""';
    const line = other ? (this.put?.before ?? "") : before;
    const place = other ? [line.length, line.length] : [from, to];
    const empty = this.view.panel.depth === 0;
    const put = insertItem(line, place[0] ?? 0, place[1] ?? 0, item, empty);
    this.put = { before: line, after: put.line };
    cmd.value = put.line;
    this.hint = item;
    cmd.focus();
    cmd.setSelectionRange(put.cursor, put.cursor);
  }

  private renderFunctions() {
    return html`<forge-functions
      role="region"
      aria-label="Functions"
      .subjects=${this.subjects()}
      .starting=${this.view.starting}
      @choose=${(e: CustomEvent<MenuItem>) => this.choose(e.detail)}
    ></forge-functions>`;
  }

  /** What the function at the prompt does and takes. */
  private renderHint() {
    const { hint } = this;
    if (hint === null || this.view.asking !== null) return nothing;
    const { needs } = hint;
    return html`<div class="hint" role="group" aria-label="About the function">
      <div class="head">
        <p><code>${hint.word}</code> ${hint.says}</p>
        <button
          type="button"
          aria-label="Close the reminder"
          @click=${() => {
            this.hint = null;
            this.cmd?.focus();
          }}
        >
          Close
        </button>
      </div>
      ${
        needs.length === 0
          ? nothing
          : needs.every((n) => n.note === "")
            ? html`<p>
                It takes${needs.length > 1 ? " in this order" : ""}:
                ${needs.map((n) => n.name).join("; ")}.
              </p>`
            : html`<p>It takes${needs.length > 1 ? " in this order" : ""}:</p>
                <ol>
                  ${needs.map((n) => html`<li>${n.name}${n.note === "" ? nothing : html`: ${n.note}`}</li>`)}
                </ol>`
      }
      ${(hint.more ?? "") === "" ? nothing : html`<p>${hint.more}</p>`}
      ${hint.example === "" ? nothing : html`<p>Example: <code>${hint.example}</code></p>`}
    </div>`;
  }

  private renderVariables() {
    const v = this.view;
    return html`<forge-variables
      role="region"
      aria-label="Variables"
      .variables=${v.variables}
      .packs=${v.packs}
      .unreadable=${v.unreadable}
      .undoable=${v.variableUndo}
      .format=${v.format}
      .off=${v.busy || v.starting}
      .controller=${this.controller}
    ></forge-variables>`;
  }

  private async openStore(): Promise<void> {
    this.storing = this.storing === null ? "" : null;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLInputElement>("#store-name")?.focus();
  }

  private async onStore(e: Event): Promise<void> {
    e.preventDefault();
    const input = this.renderRoot.querySelector<HTMLInputElement>("#store-name");
    if (input === null) return;
    const name = input.value.trim();
    this.storing = await this.controller.act({ op: "store", level: Math.max(1, this.level), name });
    await this.updateComplete;
    if (this.storing === null)
      this.renderRoot.querySelector<HTMLElement>("button.store-open")?.focus();
    else input.focus();
  }

  private renderStore(target: number) {
    if (this.storing === null) return nothing;
    return html`<form
      class="store"
      @submit=${(e: Event) => void this.onStore(e)}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        void this.openStore();
      }}
    >
      <label for="store-name">Store level ${target} as</label>
      <input
        id="store-name"
        list="store-names"
        maxlength=${MAX_NAME_CHARS}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="A"
        aria-describedby="store-problem"
      />
      <datalist id="store-names">
        ${this.view.variables.map((v) => html`<option value=${v.name}></option>`)}
      </datalist>
      <button type="submit">Save</button>
      <span id="store-problem" class="err" role="alert">${this.storing}</span>
    </form>`;
  }

  private renderSolver() {
    const { packs, starting, panel } = this.view;
    const n = Math.max(1, this.level);
    const level = panel.levels[n - 1];
    return html`<forge-solver
      role="region"
      aria-label="Solver"
      .packs=${packs}
      .starting=${starting}
      .format=${this.view.format}
      .variables=${this.view.variables}
      .level=${level === undefined || level.text.length >= MAX_LEVEL_CHARS ? null : { n, text: level.text }}
    ></forge-solver>`;
  }

  private renderEntry(entry: ConsoleViewState["entries"][number]) {
    // One line: the entry keeps its white space, so a line break in this template would show.
    const prompt =
      entry.prompt === undefined ? nothing : html`<span class="prompt">${entry.prompt} </span>`;
    // prettier-ignore
    return html`<p class="entry ${entry.kind}">${prompt}${entry.text}</p>`;
  }

  private renderLog() {
    const v = this.view;
    return html`<div
      class="scrollback"
      role="log"
      aria-live="off"
      aria-label="Console output"
      tabindex="0"
    >
      ${v.starting && v.entries.length === 0 ? html`<p class="entry info">Starting the console...</p>` : nothing}
      ${repeat(
        v.entries,
        (e) => e.id,
        (e) => this.renderEntry(e),
      )}
    </div>`;
  }

  /** What the last line printed or why it failed, while the log is out of view. */
  private renderLast() {
    const last = this.view.entries.at(-1);
    if (
      (this.side === "log" && this.view.asking === null) ||
      (last?.kind !== "error" && last?.kind !== "output")
    )
      return nothing;
    return html`<div class="last">${this.renderEntry(last)}</div>`;
  }

  private actOnLevel(op: "pick" | "roll" | "drop"): void {
    void this.controller.act({ op, level: Math.max(1, this.level) });
  }

  private renderLevel(level: StackLevel, n: number) {
    const chosen = this.level === n;
    // the chosen level shows all the digits
    const text = chosen ? level.text : showNumbers(level.text, this.view.format);
    return html`<li>
      <button
        type="button"
        aria-pressed=${String(chosen)}
        aria-label=${`Level ${n}: ${text}`}
        @click=${() => (this.level = chosen ? 0 : n)}
      >
        <span class="n">${n}:</span>
        ${
          // a changed number would not fit the columns of the drawing
          level.layout === undefined || text !== level.text
            ? html`<span class="value">${text}</span>`
            : html`<span class="value layout">${level.layout.join("\n")}</span>`
        }
      </button>
    </li>`;
  }

  private renderFormat() {
    const { style, digits } = this.view.format;
    const choose = (format: NumberFormat): void => void this.controller.setFormat(format);
    return html`<span class="format">
      <label for="number-style">Numbers</label>
      <select
        id="number-style"
        title="How the stack and the solver show numbers. The values keep all their digits; choose a level to see them."
        @change=${(e: Event) => {
          const chosen = (e.target as HTMLSelectElement).value;
          const next = Object.values(FORMAT_COMMANDS).find((f) => f.style === chosen);
          if (next !== undefined) choose(next);
        }}
      >
        ${NUMBER_STYLES.map(
          (s) => html`<option value=${s} .selected=${s === style}>${STYLE_LABELS[s]}</option>`,
        )}
      </select>
      ${
        style === "standard"
          ? nothing
          : html`<label for="number-digits">Digits</label>
              <input
                id="number-digits"
                type="number"
                min="0"
                max=${MAX_NUMBER_DIGITS}
                .value=${String(digits)}
                @change=${(e: Event) => {
                  const input = e.target as HTMLInputElement;
                  const next = input.value === "" ? undefined : Number(input.value);
                  const format = asNumberFormat({ style, digits: next });
                  if (format === undefined) input.value = String(digits);
                  else choose(format);
                }}
              />`
      }
    </span>`;
  }

  private renderStack() {
    const v = this.view;
    const { levels, depth, undo, lastArgs } = v.panel;
    const off = v.busy || v.starting;
    const target = Math.max(1, this.level);
    const hidden = depth - levels.length;
    return html`<div class="stack" aria-label="Stack" role="group">
      <div class="stack-bar" tabindex=${off ? "0" : nothing}>
        <h3>${depth === 0 ? "Stack (empty)" : `Stack (${depth})`}</h3>
        <button
          title=${`Copy level ${target} to the top`}
          ?disabled=${off || depth === 0}
          @click=${() => this.actOnLevel("pick")}
        >
          Pick
        </button>
        <button
          title="Move the chosen level to the top"
          ?disabled=${off || depth === 0 || target === 1}
          @click=${() => this.actOnLevel("roll")}
        >
          Roll
        </button>
        <button
          title=${`Remove level ${target}`}
          ?disabled=${off || depth === 0}
          @click=${() => this.actOnLevel("drop")}
        >
          Drop
        </button>
        <button
          class="store-open"
          aria-expanded=${String(this.storing !== null)}
          title=${`Keep a copy of level ${target} as a variable of this browser`}
          ?disabled=${off || depth === 0}
          @click=${() => void this.openStore()}
        >
          Store
        </button>
        <button
          title="Put the stack back as it was before the last change"
          ?disabled=${off || undo === 0}
          @click=${() => void this.controller.act({ op: "undo" })}
        >
          Undo
        </button>
        <button
          title="Put back what the last line took off the stack"
          ?disabled=${off || lastArgs === 0}
          @click=${() => void this.controller.act({ op: "last-args" })}
        >
          Last args
        </button>
        <label title="Keep the stack in this browser between visits. Keys are never kept.">
          <input
            type="checkbox"
            .checked=${v.keepStack}
            ?disabled=${off}
            @change=${(e: Event) =>
              void this.controller.setKeepStack((e.target as HTMLInputElement).checked)}
          />
          Keep stack
        </label>
      </div>
      ${depth === 0 ? nothing : this.renderStore(target)}
      <ul class="levels" aria-label="Levels, the top last" ?hidden=${depth === 0}>
        ${
          hidden > 0
            ? html`<li class="more">${hidden} more ${hidden === 1 ? "level" : "levels"} above</li>`
            : nothing
        }
        ${levels.map((l, i) => this.renderLevel(l, i + 1)).reverse()}
      </ul>
    </div>`;
  }

  private renderInspector() {
    const i = this.view.inspector;
    return html`<details class="inspector">
      <summary>Word inspector</summary>
      <form class="inspect-form" @submit=${(e: Event) => this.onInspect(e)}>
        <label class="sr-only" for="inspect-word">Word name</label>
        <input
          id="inspect-word"
          class="word"
          list="forge-console-words"
          placeholder="word or vocab:word"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          .value=${i.qname}
        />
        <datalist id="forge-console-words">
          ${this.wordNames().map((n) => html`<option value=${n}></option>`)}
        </datalist>
        <button type="submit">Inspect</button>
      </form>
      <div class="inspect-out" aria-live="polite">
        ${i.status === "loading" ? html`<p class="muted">Looking up ${i.qname}...</p>` : nothing}
        ${i.status === "error" ? html`<p class="err">${i.error}</p>` : nothing}
        ${
          i.status === "done"
            ? html`<h3>Metadata</h3>
                <pre class="block">${i.meta}</pre>
                ${
                  i.help !== ""
                    ? html`<h3>Help</h3>
                        <pre class="block">${i.help}</pre>`
                    : nothing
                }
                <h3>Source</h3>
                <pre class="block">${i.source}</pre>`
            : nothing
        }
      </div>
    </details>`;
  }

  protected override render() {
    const v = this.view;
    const prompt = v.pending === "" ? `${v.vocab}>` : "...";
    return html`
      <header class="pane-head">
        <h2 tabindex="-1">Console</h2>
        <label class="sr-only" for="vocab-picker">Current vocabulary</label>
        <div class="tools">
          <select
            id="vocab-picker"
            title="Current vocabulary (VOCAB x)"
            ?disabled=${v.busy || v.starting || v.vocabs.length === 0}
            @change=${(e: Event) => void this.controller.setVocab((e.target as HTMLSelectElement).value)}
          >
            ${
              v.vocabs.length === 0
                ? html`<option>${v.vocab}</option>`
                : v.vocabs.map(
                    (n) => html`<option value=${n} ?selected=${n === v.vocab}>VOCAB ${n}</option>`,
                  )
            }
          </select>
          <button
            aria-pressed=${String(this.side === "functions")}
            ?disabled=${v.asking !== null}
            title="Find a function by subject and put it at the prompt"
            @click=${() => void this.toggle("functions")}
          >
            Functions
          </button>
          <button
            aria-pressed=${String(this.side === "solver")}
            ?disabled=${v.asking !== null}
            title="Fill in an equation and solve it for one variable"
            @click=${() => void this.toggle("solver")}
          >
            Solver
          </button>
          <button
            aria-pressed=${String(this.side === "variables")}
            ?disabled=${v.asking !== null}
            title="The values you have stored under a name in this browser"
            @click=${() => void this.toggle("variables")}
          >
            Variables
          </button>
          ${this.renderFormat()}
          <button ?hidden=${!v.busy} @click=${() => this.controller.stop()}>Stop</button>
          <button ?disabled=${v.busy} @click=${() => void this.controller.reset()}>
            Reset session
          </button>
          <button ?disabled=${v.entries.length === 0} @click=${() => this.controller.clear()}>
            Clear
          </button>
        </div>
      </header>
      <div class="pane-body">
        <div class="session">
          ${
            v.asking !== null
              ? keyed(
                  v.asking.seq,
                  html`<forge-ask
                    role="region"
                    aria-label="Values for the program"
                    .request=${v.asking}
                    @answer=${(e: CustomEvent<AskAnswers | null>) => this.controller.answer(e.detail)}
                  ></forge-ask>`,
                )
              : this.side === "functions"
                ? this.renderFunctions()
                : this.side === "solver"
                  ? this.renderSolver()
                  : this.side === "variables"
                    ? this.renderVariables()
                    : this.renderLog()
          }
          ${this.renderStack()}
        </div>
        ${this.renderLast()} ${this.renderHint()}
        <div class="line" ?hidden=${v.asking !== null}>
          <label for="cmd">${prompt}</label>
          <input
            id="cmd"
            class="cmd"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            aria-label=${v.pending === "" ? "FL input" : "FL input, definition continues"}
            placeholder=${v.pending === "" ? "Type FL, .help for help" : "continue the definition, ends with ;"}
            ?readonly=${v.busy}
            @keydown=${(e: KeyboardEvent) => this.onKeydown(e)}
          />
        </div>
        ${this.renderInspector()}
        <div class="sr-only" role="status" aria-live="polite">${v.status}</div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-console": ForgeConsole;
  }
}
