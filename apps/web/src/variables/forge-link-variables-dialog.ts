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
import type { CSSResultGroup, TemplateResult } from "lit";
import { customElement, state } from "lit/decorators.js";
import { ForgeDialog } from "../shell/forge-dialog.js";
import { actions } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import type { DialogId } from "../state/types.js";
import { getVariableStore } from "./instance.js";
import { typeLabel } from "./labels.js";
import { linkUi, type Brought } from "./link.js";

/** Asks which variables of a shared link to store (UI.md section 5.6). Everything shown is text. */
@customElement("forge-link-variables-dialog")
export class ForgeLinkVariablesDialog extends ForgeDialog {
  static override styles: CSSResultGroup = [
    ForgeDialog.styles,
    css`
      ul {
        list-style: none;
        margin: var(--space-3) 0;
        padding: 0;
      }
      li {
        padding: var(--space-2) 0;
        border-top: var(--border-width) solid var(--border);
      }
      label {
        display: flex;
        align-items: flex-start;
        gap: var(--space-2);
      }
      label input {
        min-height: 0;
        margin-block-start: 0.3rem;
      }
      label > span {
        min-width: 0;
      }
      code {
        display: block;
        max-height: 6em;
        overflow: auto;
        font-family: var(--font-mono);
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }
      .note {
        color: var(--text-muted);
        font-size: var(--text-sm);
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-2);
      }
      .error {
        color: var(--danger);
      }
    `,
  ];

  protected readonly dialogId: DialogId = "link-variables";
  protected readonly heading = "Variables in this link";

  private readonly ui = new StoreController(this, linkUi, (s) => s.pending);
  /** The names whose tick the user changed: a new variable starts ticked, one that replaces another does not. */
  @state() private changed: ReadonlySet<string> = new Set();
  @state() private problem = "";
  private shownFor: readonly Brought[] | null = null;

  protected override willUpdate(): void {
    const pending = this.ui.value;
    if (pending === this.shownFor) return;
    this.shownFor = pending;
    this.changed = new Set();
    this.problem = "";
  }

  private ticked({ variable, mine }: Brought): boolean {
    return (mine === undefined) !== this.changed.has(variable.name);
  }

  private toggle(name: string): void {
    const next = new Set(this.changed);
    if (!next.delete(name)) next.add(name);
    this.changed = next;
    this.problem = "";
  }

  private async add(chosen: readonly Brought[]): Promise<void> {
    const store = getVariableStore();
    const changes = { set: chosen.map((b) => b.variable), removed: [] };
    const names = chosen.map((b) => b.variable.name).join(", ");
    const problem = store.roomFor(changes);
    if (problem !== null) {
      this.problem = problem;
      return;
    }
    actions.closeDialog();
    try {
      await store.apply(changes, "page", "what the link brought");
      actions.announce(`Stored ${names}.`);
    } catch {
      actions.announce(`${names} could not be saved, and will be gone when this page closes.`);
    }
  }

  private renderRow(b: Brought): TemplateResult {
    const { variable, mine } = b;
    const { name } = variable;
    return html`<li data-name=${name}>
      <label>
        <input type="checkbox" .checked=${this.ticked(b)} @change=${() => this.toggle(name)} />
        <span>
          ${mine === undefined ? "Add" : "Replace my"} <strong>${name}</strong>
          <span class="note">(${typeLabel(variable.type)})</span>
          <code>${variable.text}</code>
          ${mine === undefined ? nothing : html`<span class="note">Yours is now</span><code>${mine.text}</code>`}
        </span>
      </label>
    </li>`;
  }

  protected override renderBody(): TemplateResult {
    const pending = this.ui.value;
    const chosen = pending.filter((b) => this.ticked(b));
    return html`<p>
        The pipeline of this link reads variables, and the link brings values for them. Only the
        ones you tick are stored in this browser. You can take that back in the Variables list of
        the console.
      </p>
      <ul role="list" aria-label="Variables in this link">
        ${pending.map((b) => this.renderRow(b))}
      </ul>
      ${this.problem === "" ? nothing : html`<p class="error" role="alert">${this.problem}</p>`}
      <div class="actions">
        <button
          type="button"
          class="primary"
          ?disabled=${chosen.length === 0}
          @click=${() => void this.add(chosen)}
        >
          Store ${chosen.length === 1 ? "it" : "them"}
        </button>
        <button type="button" @click=${() => actions.closeDialog()}>Store nothing</button>
      </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-link-variables-dialog": ForgeLinkVariablesDialog;
  }
}
