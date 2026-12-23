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
// The options of one pack, as a non-modal strip under the pipeline pane's header (UI.md section 1.7), so the output
// stays in view while they change. Generic: the controls come from the options that the pack's manifest declares.
// Keys: Escape inside the strip closes it (the pane gives the focus back to the button); Ctrl/Cmd+Z undoes.
import { LitElement, css, html, nothing } from "lit";
import type { TemplateResult } from "lit";
import { customElement, property } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import type { OptionValue } from "@forge/recipe";
import { changedKeys, optionValue, valueText } from "../packs/option-view.js";
import type { OptionDecl } from "../packs/option-view.js";
import { PACKS } from "../packs/registry.generated.js";
import { actions, store } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import { baseStyles } from "../styles/shared.js";

@customElement("forge-pipeline-options")
export class ForgePipelineOptions extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: block;
        flex: none;
        max-height: 40%;
        overflow: auto;
        padding: var(--space-2) var(--space-3);
        border-bottom: var(--border-width) solid var(--border-strong);
        background: var(--surface-2);
        font-size: var(--text-sm);
      }
      :host([hidden]) {
        display: none;
      }
      .strip {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2) var(--space-4);
      }
      label {
        display: inline-flex;
        align-items: center;
        gap: var(--space-2);
        min-height: var(--hit-min);
        max-width: 100%;
      }
      input[type="checkbox"] {
        width: 1.25rem;
        height: 1.25rem;
        min-height: 0;
      }
    `,
  ];

  /** The id of the pack whose options are shown. */
  @property({ attribute: "data-pack" }) pack = "";

  private readonly recipe = new StoreController(this, store, (s) => s.recipe);

  private get info() {
    return PACKS.find((p) => p.id === this.pack);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.addEventListener("keydown", this.onKey);
  }

  override disconnectedCallback(): void {
    this.removeEventListener("keydown", this.onKey);
    super.disconnectedCallback();
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    // The pane owns whether the strip is open.
    this.dispatchEvent(new CustomEvent("forge-options-close"));
  };

  /** Move the focus to the first control. */
  focusFirst(): void {
    this.renderRoot.querySelector<HTMLElement>("select, input")?.focus();
  }

  private set(decl: OptionDecl, value: OptionValue): void {
    actions.setOption(decl.key, value);
    actions.announce(`${decl.label}: ${valueText(value)}`);
  }

  private reset(keys: readonly string[]): void {
    actions.resetOptions(keys);
    actions.announce(`${this.info?.name ?? this.pack} options reset to their defaults.`);
    // The Reset button goes away with the change: keep the focus in the strip.
    void this.updateComplete.then(() => this.focusFirst());
  }

  private control(decl: OptionDecl): TemplateResult {
    const value = optionValue(this.recipe.value, decl);
    const id = `option-${decl.key.replace(/\./g, "-")}`;
    if (decl.type === "toggle") {
      return html`<label
        ><input
          id=${id}
          type="checkbox"
          .checked=${live(value === true)}
          @change=${(e: Event) => this.set(decl, (e.target as HTMLInputElement).checked)}
        />
        <span>${decl.label}</span></label
      >`;
    }
    const choices = decl.choices ?? [];
    // A value outside the choices (the pipeline is then invalid) is shown as it is, never as the first choice.
    const all = choices.includes(String(value)) ? choices : [...choices, String(value)];
    return html`<label
      ><span>${decl.label}</span>
      <select
        id=${id}
        @change=${(e: Event) => this.set(decl, (e.target as HTMLSelectElement).value)}
      >
        ${all.map(
          (c) => html`<option value=${c} .selected=${live(c === String(value))}>${c}</option>`,
        )}
      </select></label
    >`;
  }

  protected override render(): TemplateResult | typeof nothing {
    const pack = this.info;
    if (pack === undefined) return nothing;
    const changed = changedKeys(this.recipe.value, pack);
    return html`<div class="strip" role="group" aria-label="${pack.name} options">
      ${pack.options.map((d) => this.control(d))}
      ${
        changed.length > 0
          ? html`<button
              type="button"
              data-action="reset-options"
              @click=${() => this.reset(changed)}
            >
              Reset
            </button>`
          : nothing
      }
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-pipeline-options": ForgePipelineOptions;
  }
}
