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
// "View as FL" (UI.md WP 3.3): the canonical FL text of the recipe, as text only, with a Copy button.
// The lines of the selected step are highlighted. The text form is read-only here; UI.md does not
// specify editing it.
//
// "View as text" (RELIX-LANES section 5.3, R7a): when an enabled pack that the recipe uses prints a text form of its own
// (`PagePack.textViews`), the dialog gets one tab for each, beside "FL". Without such a pack the dialog is the FL dialog
// and nothing else. RL6 adds the recipe JSON as one more tab, always last (RELIX-LANES section 5.3: "a tab for each text
// form (FL, Relix and JSON)"), so the dialog always has tabs: FL and JSON at least.
import { css, html, nothing } from "lit";
import type { CSSResultGroup } from "lit";
import { canonicalRecipe, compileRecipe } from "@forge/recipe";
import type { CompileOutcome } from "@forge/recipe";
import { ForgeDialog } from "../shell/forge-dialog.js";
import { actions, store } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import type { DialogId } from "../state/types.js";
import { icons } from "../styles/icons.js";
import { customElement, state } from "lit/decorators.js";
import { bakeController } from "../bake/service.js";
import { openInConsole } from "./open-in-console.js";
import { describeIssue } from "../params/issues.js";
import { loadTextViews, textViewPacks } from "../packs/text-views.js";
import { recipeCatalogue } from "../packs/view.js";
import type { LoadedTextView } from "../packs/text-views.js";
import type { TextViewResult } from "../packs/page-types.js";

/** The tab that the next opening of the dialog starts on (set by `openTextView`, read once). */
let requestedTab: string | null = null;

/** Opens the "View as text" dialog on a tab: `"fl"`, `"json"`, the id of a pack's text view, or by default the first of the packs. */
export function openTextView(id = "*"): void {
  requestedTab = id;
  actions.openDialog("fl");
}

@customElement("forge-fl-dialog")
export class ForgeFlDialog extends ForgeDialog {
  static override styles: CSSResultGroup = [
    ForgeDialog.styles,
    css`
      .toolbar {
        display: flex;
        gap: var(--space-2);
        align-items: center;
        margin-block-end: var(--space-3);
      }
      .code {
        margin: 0;
        padding: var(--space-2) 0;
        max-height: 55vh;
        overflow: auto;
        font-family: var(--font-mono);
        font-size: var(--text-sm);
        line-height: 1.45;
        background: var(--surface-2);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
        counter-reset: ln;
      }
      .code:focus-visible {
        outline-offset: 0;
      }
      .line {
        display: block;
        padding-inline: var(--space-3) var(--space-3);
        white-space: pre;
        counter-increment: ln;
        min-height: 1.45em;
      }
      .line::before {
        content: counter(ln);
        display: inline-block;
        min-width: 2.5em;
        margin-inline-end: var(--space-3);
        text-align: end;
        color: var(--text-muted);
        user-select: none;
      }
      .line.hl {
        background: var(--selection);
      }
      .line.off {
        color: var(--text-muted);
      }
      .note {
        font-size: var(--text-sm);
        color: var(--text-muted);
        margin: var(--space-3) 0 0;
      }
      ul.problems {
        margin: 0;
        padding-inline-start: var(--space-4);
      }
      .status {
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      [role="tablist"] {
        display: flex;
        gap: var(--space-1);
        margin-block-end: var(--space-3);
        border-block-end: var(--border-width) solid var(--border);
      }
      [role="tab"] {
        border: 0;
        border-block-end: 2px solid transparent;
        border-radius: 0;
        background: none;
        color: var(--text-muted);
      }
      [role="tab"][aria-selected="true"] {
        color: var(--text);
        border-block-end-color: var(--accent);
      }
      .options {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-3);
        align-items: center;
        margin-block-end: var(--space-3);
      }
      .options label {
        display: inline-flex;
        gap: var(--space-2);
        align-items: center;
      }
      .hint {
        flex-basis: 100%;
        margin: 0;
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      .lost h3 {
        margin: var(--space-3) 0 var(--space-1);
        font-size: var(--text-base);
      }
      .lost ul {
        margin: 0;
        padding-inline-start: var(--space-4);
      }
      .lost code {
        font-family: var(--font-mono);
      }
    `,
  ];

  protected readonly dialogId: DialogId = "fl";
  protected get heading(): string {
    return "View pipeline as text";
  }

  @state() private views: readonly LoadedTextView[] = [];
  @state() private tab = "fl";
  @state() private shown: { readonly key: string; readonly result: TextViewResult | null } | null =
    null;
  private options = new Map<string, Record<string, string | boolean>>();
  private wasOpen = false;
  private run: AbortController | null = null;
  private readonly packsState = new StoreController(this, store, (s) => s.packs.index);
  private readonly inputs = new StoreController(this, store, (s) => s.inputs);
  private readonly activeInput = new StoreController(this, store, (s) => s.activeInputId);

  private readonly recipe = new StoreController(this, store, (s) => s.recipe);
  private readonly cat = new StoreController(this, store, (s) => s.catalogue);
  private readonly selected = new StoreController(this, store, (s) => s.ui.selectedPath);
  private copied = "";

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied = "Copied to the clipboard.";
      actions.announce("Copied the pipeline text to the clipboard");
    } catch {
      this.copied = "Copying was not allowed. Select the text and copy it by hand.";
      actions.announce(this.copied);
    }
    this.requestUpdate();
  }

  protected override willUpdate(): void {
    const open = this.isOpen;
    if (open && !this.wasOpen) void this.begin();
    if (!open && this.wasOpen) {
      this.run?.abort();
      this.views = [];
      this.tab = "fl";
      this.shown = null;
    }
    this.wasOpen = open;
  }

  /** On opening: the text forms of the packs the recipe uses, then the tab that was asked for. */
  private async begin(): Promise<void> {
    const wanted = requestedTab;
    requestedTab = null;
    this.tab = "fl";
    this.shown = null;
    const packs = textViewPacks(this.recipe.value, this.packsState.value);
    const views = (await loadTextViews(packs)).filter((v) => v.view.applies(this.recipe.value));
    if (!this.isOpen) return;
    this.views = views;
    const first = views[0]?.view.id;
    if (wanted === "*" && first !== undefined) this.tab = first;
    else if (wanted === "json") this.tab = "json";
    else if (wanted !== null && views.some((v) => v.view.id === wanted)) this.tab = wanted;
    void this.refresh();
  }

  private current_view(): LoadedTextView | undefined {
    return this.views.find((v) => v.view.id === this.tab);
  }

  private optionsOf(v: LoadedTextView): Record<string, string | boolean> {
    let o = this.options.get(v.view.id);
    if (o === undefined) {
      o = Object.fromEntries(v.view.options.map((x) => [x.id, x.default]));
      this.options.set(v.view.id, o);
    }
    return o;
  }

  /** Asks the shown text form for its text, with the options as they stand. */
  private async refresh(): Promise<void> {
    this.run?.abort();
    const v = this.current_view();
    if (v === undefined) return;
    const run = new AbortController();
    this.run = run;
    const options = { ...this.optionsOf(v) };
    const key = `${v.view.id}:${JSON.stringify(options)}`;
    this.shown = { key, result: null };
    const active = this.inputs.value.find((t) => t.id === this.activeInput.value);
    let result: TextViewResult;
    try {
      result = await v.view.render(
        {
          recipe: this.recipe.value,
          tabs: this.inputs.value.map((t) => ({ name: t.name, bytes: t.bytes })),
          ...(active === undefined ? {} : { activeTab: active.name }),
          options,
          extView: async (kind, payload, signal) => {
            const controller = bakeController();
            if (controller === null || controller === undefined) {
              return { status: "unavailable", reason: "no-baker" };
            }
            // A text never competes with a bake: while one runs it is answered `busy`, so it waits its turn here.
            let answer = await controller.extView({ kind, payload }, signal);
            for (let i = 0; i < 240 && !signal.aborted; i += 1) {
              if (answer.status !== "unavailable" || answer.reason !== "busy") break;
              await new Promise((r) => setTimeout(r, 500));
              if (signal.aborted) break;
              answer = await controller.extView({ kind, payload }, signal);
            }
            return answer;
          },
        },
        run.signal,
      );
    } catch (e) {
      result = {
        ok: false,
        message: e instanceof Error ? e.message : String(e),
        notes: [],
      };
    }
    if (run.signal.aborted) return;
    this.shown = { key, result };
    actions.announce(result.ok ? `${v.view.label} text is ready` : `${v.view.label} text failed`);
  }

  private pickTab(id: string): void {
    if (id === this.tab) return;
    this.tab = id;
    this.copied = "";
    void this.refresh();
  }

  private onTabKey(e: KeyboardEvent): void {
    const ids = ["fl", ...this.views.map((v) => v.view.id), "json"];
    const at = ids.indexOf(this.tab);
    let next = at;
    if (e.key === "ArrowRight") next = (at + 1) % ids.length;
    else if (e.key === "ArrowLeft") next = (at - 1 + ids.length) % ids.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = ids.length - 1;
    else return;
    e.preventDefault();
    this.pickTab(ids[next] as string);
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>(`#tab-${ids[next]}`)?.focus(),
    );
  }

  protected override renderBody() {
    const tabs = [
      { id: "fl", label: "FL" },
      ...this.views.map((v) => ({ id: v.view.id, label: v.view.label })),
      { id: "json", label: "JSON" },
    ];
    return html`<div role="tablist" aria-label="Text form" @keydown=${this.onTabKey}>
        ${tabs.map(
          (t) =>
            html`<button
              type="button"
              role="tab"
              class="ghost"
              id="tab-${t.id}"
              aria-selected=${t.id === this.tab ? "true" : "false"}
              aria-controls="panel-${t.id}"
              tabindex=${t.id === this.tab ? "0" : "-1"}
              @click=${() => this.pickTab(t.id)}
            >
              ${t.label}
            </button>`,
        )}
      </div>
      <div role="tabpanel" id="panel-${this.tab}" aria-labelledby="tab-${this.tab}">
        ${this.tab === "fl" ? this.renderFl() : this.tab === "json" ? this.renderJson() : this.renderView()}
      </div>`;
  }

  private renderView() {
    const v = this.current_view();
    if (v === undefined) return nothing;
    const opts = this.optionsOf(v);
    const result = this.shown?.result ?? null;
    return html`<div class="options">
        ${v.view.options.map((o) =>
          o.kind === "choice"
            ? html`<label
                >${o.label}
                <select
                  .value=${String(opts[o.id])}
                  @change=${(e: Event) => {
                    opts[o.id] = (e.target as HTMLSelectElement).value;
                    void this.refresh();
                  }}
                >
                  ${(o.choices ?? []).map(
                    (c) =>
                      html`<option value=${c.value} ?selected=${opts[o.id] === c.value}>
                        ${c.label}
                      </option>`,
                  )}
                </select></label
              >`
            : html`<label
                ><input
                  type="checkbox"
                  .checked=${opts[o.id] === true}
                  @change=${(e: Event) => {
                    opts[o.id] = (e.target as HTMLInputElement).checked;
                    void this.refresh();
                  }}
                />
                ${o.label}</label
              >`,
        )}
        ${v.view.options.map((o) => (o.hint === undefined ? nothing : html`<p class="hint">${o.hint}</p>`))}
      </div>
      ${
        result === null
          ? html`<p class="muted" role="status">
              Printing the text. The first time loads the engine.
            </p>`
          : result.ok
            ? this.renderText(v, result.text)
            : html`<p role="alert">${result.message}</p>`
      }
      ${
        result !== null && result.notes.length > 0
          ? html`<div class="lost">
              <h3>${v.view.notesHeading}</h3>
              <ul>
                ${result.notes.map(
                  (n) =>
                    html`<li>
                      ${n.message}
                      ${
                        n.paths.length > 0 && n.paths.length <= 6
                          ? html`<span class="muted">
                              (${n.paths.map((p, i) => html`${i > 0 ? ", " : ""}<code>${p}</code>`)})</span
                            >`
                          : nothing
                      }
                    </li>`,
                )}
              </ul>
            </div>`
          : nothing
      }`;
  }

  private renderText(v: LoadedTextView, text: string) {
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    return html`<div class="toolbar">
        <button type="button" class="primary" @click=${() => void this.copy(text)}>
          ${icons.copy} Copy
        </button>
        <span class="status" role="status">${this.copied}</span>
      </div>
      <pre class="code" tabindex="0" aria-label="${v.view.label} text of the pipeline">
${lines.map((t) => html`<span class="line">${t}</span>`)}</pre>`;
  }

  /** The recipe's canonical JSON (every parameter explicit, RECIPES R7), read-only, with Copy. */
  private renderJson() {
    const c = this.cat.value;
    if (c.status !== "ready") {
      return html`<p class="muted">The operation catalogue is not loaded yet.</p>`;
    }
    const text = `${JSON.stringify(canonicalRecipe(this.recipe.value, recipeCatalogue(store.get()) ?? c.catalogue), null, 2)}\n`;
    const lines = text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    return html`<div class="toolbar">
        <button type="button" class="primary" @click=${() => void this.copy(text)}>
          ${icons.copy} Copy
        </button>
        <span class="status" role="status">${this.copied}</span>
      </div>
      <pre class="code" tabindex="0" aria-label="JSON of the pipeline">
${lines.map((t) => html`<span class="line">${t}</span>`)}</pre>
      <p class="note">
        This is the pipeline as Forge stores and shares it, with every parameter value, including
        keys, in the clear. Do not paste it anywhere you would not paste a secret.
      </p>`;
  }

  private renderFl() {
    const c = this.cat.value;
    if (c.status !== "ready") {
      return html`<p class="muted">The operation catalogue is not loaded yet.</p>`;
    }
    const outcome: CompileOutcome = compileRecipe(
      this.recipe.value,
      recipeCatalogue(store.get()) ?? c.catalogue,
    );
    if (!outcome.ok) {
      return html`<p>The pipeline cannot be shown as FL until these problems are fixed.</p>
        <ul class="problems">
          ${outcome.issues.map((i) => html`<li><code>${i.path || "/"}</code>: ${describeIssue(i)}</li>`)}
        </ul>`;
    }
    const sel = this.selected.value;
    const range = sel === null ? undefined : outcome.lines.find((l) => l.path === sel);
    const lines = outcome.text.split("\n");
    if (lines.at(-1) === "") lines.pop();
    const off = new Set<number>();
    for (const l of outcome.lines) {
      if (l.disabled) for (let n = l.startLine; n <= l.endLine; n += 1) off.add(n);
    }
    return html`<div class="toolbar">
        <button type="button" class="primary" @click=${() => void this.copy(outcome.text)}>
          ${icons.copy} Copy
        </button>
        <button type="button" @click=${() => openInConsole(this)}>Open in console</button>
        <span class="status" role="status">${this.copied}</span>
      </div>
      <pre class="code" tabindex="0" aria-label="FL text of the pipeline">
${lines.map((text, i) => {
          const n = i + 1;
          const hl = range !== undefined && n >= range.startLine && n <= range.endLine;
          return html`<span class="line ${hl ? "hl" : ""} ${off.has(n) ? "off" : ""}"
            >${text}</span
          >`;
        })}</pre>
      ${
        outcome.issues.length > 0
          ? html`<ul class="problems">
              ${outcome.issues.map((i) => html`<li>${describeIssue(i)}</li>`)}
            </ul>`
          : nothing
      }
      <p class="note">
        This text contains every parameter value, including keys, in the clear. Do not paste it
        anywhere you would not paste a secret. The selected step's lines are highlighted.
      </p>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-fl-dialog": ForgeFlDialog;
  }
}
