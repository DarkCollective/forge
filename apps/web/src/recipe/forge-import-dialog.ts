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
// "Import" (RELIX.md section 9.2, R7b): a pack that reads a text form into recipe steps (`PagePack.textImporters`) gets this
// dialog. The person pastes the text or opens a file; the pack's importer checks it in the bake Worker (the page holds no
// engine) and answers what is refused, with positions, and which names the text does not define. The person binds each name to
// an input tab or a saved relation, picks the query, and imports. A syntax error shows its position and imports nothing; a
// refused statement is listed and left out; a name that the text reads from a source the browser cannot open is never bound
// for the person.
import { css, html, nothing } from "lit";
import type { CSSResultGroup } from "lit";
import { customElement, state } from "lit/decorators.js";
import type { Recipe } from "@forge/recipe";
import { bakeController } from "../bake/service.js";
import { savedRelations } from "../ops/tables.js";
import { loadedImporters, probeImporters } from "../packs/importers.js";
import type { LoadedImporter } from "../packs/importers.js";
import type {
  ImportAnalysis,
  ImportBinding,
  ImportExtView,
  ImportName,
  ImportQuery,
} from "../packs/page-types.js";
import { ForgeDialog } from "../shell/forge-dialog.js";
import { actions, store } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import type { DialogId } from "../state/types.js";

/** The longest text the dialog reads: a file past it is refused before it is read into the page. */
const MAX_FILE_BYTES = 1_000_000;
const DEBOUNCE_MS = 450;

/** Opens the "Import" dialog. */
export function openImport(): void {
  actions.openDialog("import");
}

/** The channel to the bake Worker; a request waits its turn while a bake runs (it is answered `busy` until then). */
function workerChannel(): ImportExtView | undefined {
  const controller = bakeController();
  if (controller === null || controller === undefined) return undefined;
  return async (kind, payload, signal) => {
    let answer = await controller.extView({ kind, payload }, signal);
    for (let i = 0; i < 240 && !signal.aborted; i += 1) {
      if (answer.status !== "unavailable" || answer.reason !== "busy") break;
      await new Promise((r) => setTimeout(r, 500));
      if (signal.aborted) break;
      answer = await controller.extView({ kind, payload }, signal);
    }
    return answer;
  };
}

/** How the person chose to bind a name: `tab:<name>`, `new:<name>`, `saved:<op>`, or empty for no choice yet. */
type Choice = string;

@customElement("forge-import-dialog")
export class ForgeImportDialog extends ForgeDialog {
  static override styles: CSSResultGroup = [
    ForgeDialog.styles,
    css`
      textarea.script {
        width: 100%;
        box-sizing: border-box;
        min-height: 11rem;
        resize: vertical;
        font-family: var(--font-mono);
        font-size: var(--text-sm);
        white-space: pre;
        overflow: auto;
      }
      .row {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
        align-items: center;
        margin-block: var(--space-3);
      }
      .hint,
      .status {
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      .hint {
        margin: var(--space-1) 0 0;
      }
      h3 {
        margin: var(--space-4) 0 var(--space-1);
        font-size: var(--text-base);
      }
      ul.plain {
        margin: 0;
        padding-inline-start: var(--space-4);
      }
      .bad {
        color: var(--danger, var(--text));
        font-weight: 600;
      }
      fieldset {
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
        margin: var(--space-3) 0 0;
        padding: var(--space-2) var(--space-3) var(--space-3);
      }
      legend {
        padding-inline: var(--space-1);
        font-weight: 600;
      }
      .name {
        display: grid;
        grid-template-columns: minmax(6rem, 10rem) 1fr auto;
        gap: var(--space-2);
        align-items: center;
        margin-block-start: var(--space-2);
      }
      .name .why {
        grid-column: 1 / -1;
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      .name label {
        font-family: var(--font-mono);
        overflow-wrap: anywhere;
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        gap: var(--space-2);
        margin-block-start: var(--space-4);
      }
      label.inline {
        display: inline-flex;
        gap: var(--space-2);
        align-items: center;
      }
    `,
  ];

  protected readonly dialogId: DialogId = "import";
  protected get heading(): string {
    return this.importers[0]?.importer.title ?? "Import from text";
  }

  @state() private importers: readonly LoadedImporter[] = [];
  @state() private loading = true;
  @state() private text = "";
  @state() private analysis: ImportAnalysis | null = null;
  @state() private analysing = false;
  @state() private query: string | null = null;
  @state() private choices = new Map<string, Choice>();
  @state() private formats = new Map<string, string>();
  @state() private mode: "replace" | "append" = "replace";
  @state() private failure = "";
  @state() private busy = false;
  private wasOpen = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private run: AbortController | null = null;

  private readonly packsState = new StoreController(this, store, (s) => s.packs.index);
  private readonly inputs = new StoreController(this, store, (s) => s.inputs);
  private readonly recipe = new StoreController(this, store, (s) => s.recipe);
  private readonly cat = new StoreController(this, store, (s) => s.catalogue);

  protected override willUpdate(): void {
    const open = this.isOpen;
    if (open && !this.wasOpen) void this.begin();
    if (!open && this.wasOpen) this.reset();
    this.wasOpen = open;
  }

  private reset(): void {
    clearTimeout(this.timer);
    this.run?.abort();
    this.text = "";
    this.analysis = null;
    this.analysing = false;
    this.query = null;
    this.choices = new Map();
    this.formats = new Map();
    this.failure = "";
    this.busy = false;
    this.mode = "replace";
  }

  private async begin(): Promise<void> {
    this.loading = true;
    this.mode = "replace";
    await probeImporters(this.packsState.value);
    if (!this.isOpen) return;
    this.importers = loadedImporters(this.packsState.value);
    this.loading = false;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLTextAreaElement>("textarea.script")?.focus();
  }

  private get active(): LoadedImporter | undefined {
    return this.importers[0];
  }

  // ------------------------------------------------------------------------------ the text

  private setText(text: string): void {
    this.text = text;
    this.failure = "";
    clearTimeout(this.timer);
    this.run?.abort();
    if (text.trim() === "") {
      this.analysis = null;
      this.analysing = false;
      return;
    }
    this.analysing = true;
    this.timer = setTimeout(() => void this.analyse(), DEBOUNCE_MS);
  }

  private async analyse(): Promise<void> {
    const cur = this.active;
    if (cur === undefined) return;
    this.run?.abort();
    const run = new AbortController();
    this.run = run;
    const text = this.text;
    let result: ImportAnalysis;
    try {
      result = await cur.importer.analyse(text, workerChannel(), run.signal);
    } catch (e) {
      result = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    if (run.signal.aborted || text !== this.text) return;
    this.analysing = false;
    this.analysis = result;
    if (result.ok) {
      const keep = result.queries.some((q) => q.id === this.query);
      this.query = keep ? this.query : result.defaultQuery;
      this.defaultChoices();
    }
    actions.announce(
      result.ok
        ? `${result.queries.length} ${result.queries.length === 1 ? "query" : "queries"} found, ${result.refused.length} refused`
        : "The script has an error",
    );
  }

  private async onFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file === undefined) return;
    if (file.size > MAX_FILE_BYTES) {
      this.failure = `The file is larger than ${MAX_FILE_BYTES.toLocaleString("en")} bytes.`;
      return;
    }
    try {
      this.setText(await file.text());
    } catch {
      this.failure = "The file could not be read.";
    }
  }

  // ----------------------------------------------------------------------------- binding

  private get queryInfo(): ImportQuery | undefined {
    const a = this.analysis;
    return a !== null && a.ok ? a.queries.find((q) => q.id === this.query) : undefined;
  }

  private tabNames(): string[] {
    return [...new Set(this.inputs.value.map((t) => t.name))];
  }

  private saved(): { op: string; name: string }[] {
    const c = this.cat.value;
    return c.status === "ready"
      ? savedRelations(c.catalogue.ops).map((o) => ({ op: o.qname, name: o.name }))
      : [];
  }

  /** The choice made for a name before the person makes one: its tab by name, then a saved relation, else a new tab. */
  private guess(n: ImportName): Choice {
    if (n.source) return this.choices.get(n.name) ?? "";
    const tabs = this.tabNames();
    if (tabs.includes(n.name)) return `tab:${n.name}`;
    const saved = this.saved().find((s) => s.name === n.name);
    return saved === undefined ? `new:${n.name}` : `saved:${saved.op}`;
  }

  private defaultChoices(): void {
    const q = this.queryInfo;
    if (q === undefined) return;
    const next = new Map(this.choices);
    for (const n of q.names) if (!next.has(n.name)) next.set(n.name, this.guess(n));
    this.choices = next;
  }

  private choiceOf(n: ImportName): Choice {
    return this.choices.get(n.name) ?? this.guess(n);
  }

  private bindingOf(n: ImportName): ImportBinding | null {
    const c = this.choiceOf(n);
    if (c.startsWith("saved:")) return { kind: "saved", op: c.slice(6) };
    if (c.startsWith("tab:") || c.startsWith("new:")) {
      const format = this.formats.get(n.name) ?? "csv";
      return {
        kind: "tab",
        tab: c.slice(c.indexOf(":") + 1),
        ...(format === "csv" ? {} : { format }),
      };
    }
    return null;
  }

  private get ready(): boolean {
    const q = this.queryInfo;
    return (
      q !== undefined &&
      !this.busy &&
      q.blocked.length === 0 &&
      q.names.every((n) => this.bindingOf(n) !== null)
    );
  }

  // ----------------------------------------------------------------------------- import

  private async doImport(): Promise<void> {
    const cur = this.active;
    const q = this.queryInfo;
    if (cur === undefined || q === undefined || !this.ready) return;
    this.busy = true;
    this.failure = "";
    const bindings: Record<string, ImportBinding> = {};
    for (const n of q.names) {
      const b = this.bindingOf(n);
      if (b !== null) bindings[n.name] = b;
    }
    const run = new AbortController();
    this.run?.abort();
    this.run = run;
    let result;
    try {
      result = await cur.importer.build(
        { text: this.text, query: q.id, bindings },
        workerChannel(),
        run.signal,
      );
    } catch (e) {
      result = { ok: false as const, message: e instanceof Error ? e.message : String(e) };
    }
    this.busy = false;
    if (run.signal.aborted) return;
    if (!result.ok) {
      this.failure = result.message;
      return;
    }
    // A name bound to a new tab makes the tab (empty: the person pastes the data), before the recipe reads it.
    const have = new Set(this.tabNames());
    for (const n of q.names) {
      const c = this.choiceOf(n);
      if (c.startsWith("new:") && !have.has(c.slice(4))) {
        actions.addInput(c.slice(4));
        have.add(c.slice(4));
      }
    }
    const recipe = this.recipe.value;
    const steps = result.steps as Recipe["steps"];
    actions.setRecipe({
      ...recipe,
      steps: this.mode === "append" ? [...recipe.steps, ...steps] : steps,
    } as Recipe);
    actions.announce(
      `Imported ${result.steps.length} ${result.steps.length === 1 ? "step" : "steps"} from ${cur.importer.title.replace(/^Import /, "")}${
        result.notes.length > 0 ? `. ${result.notes.length} to note` : ""
      }`,
    );
    actions.closeDialog();
  }

  // ----------------------------------------------------------------------------- render

  protected override renderBody() {
    const cur = this.active;
    if (this.loading) return html`<p class="muted" role="status">Loading.</p>`;
    if (cur === undefined) {
      return html`<p>No pack that is on can import text.</p>`;
    }
    return html`
      <label for="script">Paste the text, or open a file</label>
      <textarea
        id="script"
        class="script"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        aria-describedby="script-help"
        .value=${this.text}
        @input=${(e: Event) => this.setText((e.target as HTMLTextAreaElement).value)}
      ></textarea>
      <p id="script-help" class="hint">
        Nothing is run. The text is only read. At most ${MAX_FILE_BYTES.toLocaleString("en")}
        characters.
      </p>
      <div class="row">
        <button
          type="button"
          @click=${() => this.renderRoot.querySelector<HTMLInputElement>("#import-file")?.click()}
        >
          Open a file
        </button>
        <input
          id="import-file"
          hidden
          type="file"
          aria-label="Text file to import"
          accept=${cur.importer.accept}
          @change=${(e: Event) => void this.onFile(e)}
        />
        <span class="status" role="status"
          >${this.analysing ? "Checking the text. The first time loads the engine." : ""}</span
        >
      </div>
      ${this.failure === "" ? nothing : html`<p class="bad" role="alert">${this.failure}</p>`}
      ${this.renderAnalysis(cur)}
      <div class="actions">
        <button type="button" @click=${() => actions.closeDialog()}>Cancel</button>
        <button
          type="button"
          class="primary"
          data-action="import"
          ?disabled=${!this.ready}
          @click=${() => void this.doImport()}
        >
          ${this.busy ? "Importing" : this.refusedCount() > 0 ? `Import without ${this.refusedCount()} refused` : "Import"}
        </button>
      </div>
    `;
  }

  private refusedCount(): number {
    const a = this.analysis;
    return a !== null && a.ok ? a.refused.length : 0;
  }

  private renderAnalysis(cur: LoadedImporter) {
    const a = this.analysis;
    if (a === null) return nothing;
    if (!a.ok) {
      const at = a.line === undefined ? "" : `Line ${a.line}, column ${a.column ?? 1}: `;
      return html`<p class="bad" role="alert" data-part="syntax-error">
        <span>${at}</span>${a.message} Nothing is imported.
      </p>`;
    }
    const q = this.queryInfo;
    return html`
      ${
        a.refused.length === 0
          ? nothing
          : html`<div data-part="refused">
              <h3>Left out (${a.refused.length})</h3>
              <ul class="plain">
                ${a.refused.map(
                  (r) =>
                    html`<li>
                      Line ${r.line}, column ${r.column}: <code>${r.kind}</code>. ${r.message}.
                    </li>`,
                )}
              </ul>
            </div>`
      }
      ${
        a.queries.length === 0
          ? html`<p class="bad" role="alert">
              The text has no query, so there is nothing to import.
            </p>`
          : this.renderQuery(cur, a.queries, q)
      }
    `;
  }

  private renderQuery(
    cur: LoadedImporter,
    queries: readonly ImportQuery[],
    q: ImportQuery | undefined,
  ) {
    return html`
      ${
        queries.length > 1
          ? html`<div class="row">
              <label class="inline"
                >Query to import
                <select
                  data-field="query"
                  .value=${this.query ?? ""}
                  @change=${(e: Event) => {
                    this.query = (e.target as HTMLSelectElement).value;
                    this.defaultChoices();
                  }}
                >
                  ${queries.map(
                    (x) =>
                      html`<option value=${x.id} ?selected=${x.id === this.query}>
                        ${x.label}
                      </option>`,
                  )}
                </select></label
              >
            </div>`
          : nothing
      }
      ${
        q === undefined
          ? nothing
          : html`
              ${
                q.blocked.length === 0
                  ? nothing
                  : html`<div data-part="blocked">
                      <h3 class="bad">This query cannot be imported</h3>
                      <ul class="plain" role="alert">
                        ${q.blocked.map(
                          (r) => html`<li>Line ${r.line}, column ${r.column}: ${r.message}</li>`,
                        )}
                      </ul>
                    </div>`
              }
              ${this.renderNames(cur, q)}
              ${
                q.notes.length === 0
                  ? nothing
                  : html`<h3>Notes</h3>
                      <ul class="plain" data-part="notes">
                        ${q.notes.map((n) => html`<li>${n}</li>`)}
                      </ul>`
              }
              ${
                this.recipe.value.steps.length === 0
                  ? nothing
                  : html`<fieldset>
                      <legend>The pipeline has steps already</legend>
                      <label class="inline"
                        ><input
                          type="radio"
                          name="mode"
                          .checked=${this.mode === "replace"}
                          @change=${() => (this.mode = "replace")}
                        />
                        Replace them (Undo brings them back)</label
                      >
                      <br />
                      <label class="inline"
                        ><input
                          type="radio"
                          name="mode"
                          .checked=${this.mode === "append"}
                          @change=${() => (this.mode = "append")}
                        />
                        Add the imported steps after them</label
                      >
                    </fieldset>`
              }
            `
      }
    `;
  }

  private renderNames(cur: LoadedImporter, q: ImportQuery) {
    if (q.names.length === 0) return nothing;
    const tabs = this.tabNames();
    const saved = this.saved();
    return html`<fieldset data-part="names">
      <legend>Names the text does not define</legend>
      <p class="hint">Bind each to an input tab or a saved relation.</p>
      ${q.names.map((n, i) => {
        const choice = this.choiceOf(n);
        const id = `bind-${i}`;
        const isTab = choice.startsWith("tab:") || choice.startsWith("new:");
        return html`<div class="name" data-name=${n.name}>
          <label for=${id}>${n.name}</label>
          <select
            id=${id}
            .value=${choice}
            @change=${(e: Event) => {
              const next = new Map(this.choices);
              next.set(n.name, (e.target as HTMLSelectElement).value);
              this.choices = next;
            }}
          >
            ${n.source ? html`<option value="" ?selected=${choice === ""}>Choose a tab</option>` : nothing}
            ${tabs.map(
              (t) =>
                html`<option value="tab:${t}" ?selected=${choice === `tab:${t}`}>
                  Input tab: ${t}
                </option>`,
            )}
            ${
              tabs.includes(n.name)
                ? nothing
                : html`<option value="new:${n.name}" ?selected=${choice === `new:${n.name}`}>
                    New input tab named ${n.name}
                  </option>`
            }
            ${saved.map(
              (s) =>
                html`<option value="saved:${s.op}" ?selected=${choice === `saved:${s.op}`}>
                  Saved relation: ${s.name}
                </option>`,
            )}
          </select>
          ${
            isTab
              ? html`<select
                  aria-label="Format of the tab for ${n.name}"
                  .value=${this.formats.get(n.name) ?? "csv"}
                  @change=${(e: Event) => {
                    const next = new Map(this.formats);
                    next.set(n.name, (e.target as HTMLSelectElement).value);
                    this.formats = next;
                  }}
                >
                  ${cur.importer.formats.map(
                    (f) =>
                      html`<option
                        value=${f}
                        ?selected=${(this.formats.get(n.name) ?? "csv") === f}
                      >
                        ${f}
                      </option>`,
                  )}
                </select>`
              : html`<span></span>`
          }
          <span class="why">${n.detail}</span>
        </div>`;
      })}
    </fieldset>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-import-dialog": ForgeImportDialog;
  }
}
