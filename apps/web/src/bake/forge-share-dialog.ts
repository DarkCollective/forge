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
import {
  encodeShare,
  inputNames,
  recipeUsesV11,
  recipeUsesV12,
  registerInfo,
  variableUses,
} from "@forge/recipe";
import type { EncodeShareResult } from "@forge/recipe";
import { css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { usedPackNames } from "../packs/offer/plan.js";
import { shareNote } from "../packs/offer/wording.js";
import { PACKS } from "../packs/registry.generated.js";
import { packOptions, recipeCatalogue } from "../packs/view.js";
import { describeIssue } from "../params/issues.js";
import { ForgeDialog } from "../shell/forge-dialog.js";
import { actions, store } from "../state/app.js";
import type { DialogId } from "../state/types.js";
import { icons } from "../styles/icons.js";
import { getVariableStore } from "../variables/instance.js";
import { typeLabel } from "../variables/labels.js";
import { bakeUi } from "./ui-state.js";
import { StoreController } from "../state/store-controller.js";
import { readByLink } from "./variables.js";
import { describeEncodeError, secretWarnings, shareUrl } from "./url.js";

/** Share dialog (UI.md WP 3.6): builds a link, with or without the input, and warns about what it contains. */
@customElement("forge-share-dialog")
export class ForgeShareDialog extends ForgeDialog {
  static override styles = [
    ForgeDialog.styles,
    css`
      .warn {
        border: var(--border-width) solid var(--danger);
        border-inline-start-width: 0.4rem;
        border-radius: var(--radius-m);
        padding: var(--space-3);
        margin-block: 0 var(--space-3);
        background: var(--surface-2);
      }
      .warn strong {
        color: var(--danger);
      }
      .notice {
        border: var(--border-width) solid var(--border-strong);
        border-radius: var(--radius-m);
        padding: var(--space-3);
        margin-block-end: var(--space-3);
      }
      .notice.error {
        border-color: var(--danger);
      }
      .notice ul,
      .warn ul {
        margin: var(--space-2) 0 0;
        padding-inline-start: var(--space-4);
      }
      .field {
        margin-block: var(--space-3);
      }
      fieldset.tabs {
        border: var(--border-width) solid var(--border-strong);
        border-radius: var(--radius-m);
        margin: var(--space-3) 0;
        padding: var(--space-2) var(--space-3);
      }
      fieldset.tabs ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      fieldset.tabs li {
        margin-block: var(--space-1);
      }
      .mono {
        font-family: var(--font-mono);
      }
      label.check {
        display: flex;
        align-items: flex-start;
        gap: var(--space-2);
      }
      label.check input {
        min-height: 0;
        margin-block-start: 0.3rem;
      }
      textarea {
        width: 100%;
        min-height: 6rem;
        font-family: var(--font-mono);
        font-size: var(--text-xs);
        word-break: break-all;
        resize: vertical;
      }
      .actions {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        margin-block-start: var(--space-2);
      }
      .error {
        color: var(--danger);
      }
    `,
  ];

  protected readonly dialogId: DialogId = "share";
  protected readonly heading = "Share";

  @state() private includeInput = false;
  /** Names of the tabs the person left out of the link (RECIPES-1.2.md section 11.3, rule 4). */
  @state() private leftOut: ReadonlySet<string> = new Set();
  /** Names of the variables that the person ticked. A link carries no other. */
  @state() private carried: ReadonlySet<string> = new Set();
  @state() private confirmed = false;
  @state() private result: EncodeShareResult | null = null;

  private readonly ui = new StoreController(this, bakeUi, (s) => s.notice);
  private wasOpen = false;
  private generation = 0;

  protected override updated(): void {
    super.updated();
    if (this.isOpen && !this.wasOpen) {
      this.includeInput = false;
      this.leftOut = new Set();
      this.carried = new Set();
      this.confirmed = false;
      this.result = null;
      void this.compute();
    }
    this.wasOpen = this.isOpen;
  }

  private async compute(): Promise<void> {
    const mine = ++this.generation;
    const s = store.get();
    const tab = s.inputs.find((t) => t.id === s.activeInputId);
    const catalogue = recipeCatalogue(s);
    const result = await encodeShare(
      {
        recipe: s.recipe,
        ...(this.includeInput && tab !== undefined
          ? { input: tab.bytes, inputEncoding: tab.encoding, inputName: tab.name }
          : {}),
        // The encoder carries only the tabs that a step reads by name, and never the main tab twice.
        tabs: s.inputs
          .filter((t) => !this.leftOut.has(t.name))
          .map((t) => ({ name: t.name, bytes: t.bytes })),
        variables: getVariableStore()
          .list()
          .filter((v) => this.carried.has(v.name))
          .map(({ name, data }) => ({ name, data })),
      },
      { ...(catalogue === undefined ? {} : { catalogue }), ...packOptions(s) },
    );
    if (mine !== this.generation) return;
    this.result = result;
    this.confirmed = false;
  }

  private onIncludeInput(e: Event): void {
    this.includeInput = (e.target as HTMLInputElement).checked;
    this.result = null;
    void this.compute();
  }

  private onTab(name: string, e: Event): void {
    const next = new Set(this.leftOut);
    if ((e.target as HTMLInputElement).checked) next.delete(name);
    else next.add(name);
    this.leftOut = next;
    this.result = null;
    void this.compute();
  }

  /**
   * The tabs that the recipe reads by name (`inputNames`), each with its size and a check box, so the person sees what
   * the link would carry and can leave a tab out (RECIPES-1.2.md section 11.3, rule 4). The tabs are written in the
   * clear, like the input. A name with no tab is said so: the link then opens with a missing tab (section 7.4).
   */
  private renderTabs() {
    const s = store.get();
    const names = [...new Set(inputNames(s.recipe).map((n) => n.name))];
    if (names.length === 0) return nothing;
    const main = s.inputs.find((t) => t.id === s.activeInputId);
    return html`<fieldset class="tabs">
      <legend>Tabs this pipeline reads</legend>
      <ul>
        ${names.map((name) => {
          const tab = s.inputs.find((t) => t.name === name);
          if (tab === undefined) {
            return html`<li data-tab=${name}>
              <span class="mono">${name}</span>: there is no tab of this name, so the link opens
              with a missing tab.
            </li>`;
          }
          const size = `${tab.bytes.length} byte${tab.bytes.length === 1 ? "" : "s"}`;
          if (main !== undefined && this.includeInput && tab.id === main.id) {
            return html`<li data-tab=${name}>
              <span class="mono">${name}</span> (${size}): the input above, which is included.
            </li>`;
          }
          return html`<li data-tab=${name}>
            <label class="check">
              <input
                type="checkbox"
                .checked=${!this.leftOut.has(name)}
                @change=${(e: Event) => this.onTab(name, e)}
              />
              <span>Include <span class="mono">${name}</span> (${size}).</span>
            </label>
          </li>`;
        })}
      </ul>
      <p class="muted">
        A tab is written in clear text in the link, as the input is. A tab left out is missing when
        the link is opened.
      </p>
    </fieldset>`;
  }

  private onVariable(name: string, e: Event): void {
    const next = new Set(this.carried);
    if ((e.target as HTMLInputElement).checked) next.add(name);
    else next.delete(name);
    this.carried = next;
    this.result = null;
    void this.compute();
  }

  /** The kept variables that the pipeline reads, each with a check box that starts empty (RECIPES.md, Appendix F.7). */
  private renderVariables() {
    const s = store.get();
    const { names, any } = readByLink(s.recipe, s.user.source);
    const kept = getVariableStore();
    const listed = any ? [...new Set([...names, ...kept.list().map((v) => v.name)])] : names;
    if (listed.length === 0) return nothing;
    return html`<fieldset class="tabs variables">
      <legend>${any ? "Variables this pipeline can read" : "Variables this pipeline reads"}</legend>
      <ul>
        ${listed.map((name) => {
          const variable = kept.get(name);
          if (variable === undefined) {
            return html`<li data-variable=${name}>
              <span class="mono">${name}</span>: you have no variable of this name.
            </li>`;
          }
          const { text, type } = variable;
          const short = text.length > 60 ? `${text.slice(0, 57)}...` : text;
          return html`<li data-variable=${name}>
            <label class="check">
              <input
                type="checkbox"
                .checked=${this.carried.has(name)}
                @change=${(e: Event) => this.onVariable(name, e)}
              />
              <span
                >Include <span class="mono">${name}</span> (${typeLabel(type)}:
                <span class="mono">${short}</span>).</span
              >
            </label>
          </li>`;
        })}
      </ul>
      <p class="muted">
        ${any ? "Which ones it reads depends on the data, such as the letters of a formula. " : nothing}A
        variable is written in clear text in the link. Whoever opens the link is asked before it is
        stored. One left out must be there already under that name.
      </p>
    </fieldset>`;
  }

  private async copy(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      actions.announce("Link copied to the clipboard.");
    } catch {
      const area = this.renderRoot.querySelector<HTMLTextAreaElement>("textarea.link");
      area?.focus();
      area?.select();
      actions.announce(
        "Could not copy automatically. The link is selected; press Control or Command C.",
      );
    }
  }

  private renderNotice() {
    const notice = this.ui.value;
    if (notice === null) return nothing;
    return html`<div class="notice ${notice.severity}" role="note">
      <strong
        >${notice.severity === "error" ? "A link could not be opened" : "Link warnings"}</strong
      >
      <p>${notice.summary}</p>
      ${
        notice.details.length > 0
          ? html`<ul>
              ${notice.details.map((d) => html`<li>${d}</li>`)}
            </ul>`
          : nothing
      }
      <button type="button" @click=${() => bakeUi.set({ notice: null })}>Dismiss</button>
    </div>`;
  }

  private renderLink() {
    const result = this.result;
    if (result === null) return html`<p class="muted" role="status">Creating the link…</p>`;
    if (!result.ok) {
      return html`<p class="error" role="alert">${describeEncodeError(result.error)}</p>
        ${
          result.error.issues !== undefined && result.error.issues.length > 0
            ? html`<ul>
                ${result.error.issues.slice(0, 10).map((i) => html`<li>${i.path} ${describeIssue(i)}</li>`)}
              </ul>`
            : nothing
        }`;
    }
    const secrets = secretWarnings(result.warnings);
    if (secrets.length > 0 && !this.confirmed) {
      return html`<div class="warn" role="alert">
        <p>
          <strong>Key values would be written in the link.</strong> These parameters hold key
          material, and it would be stored in clear text in the link:
        </p>
        <ul>
          ${secrets.map((w) => html`<li class="mono">${w.path}</li>`)}
        </ul>
        <div class="actions">
          <button type="button" @click=${() => (this.confirmed = true)}>
            I understand, show the link
          </button>
        </div>
      </div>`;
    }
    const url = shareUrl(window.location, result.fragment);
    return html`<div class="field">
      <label for="share-link">Link (${url.length} characters)</label>
      <textarea
        id="share-link"
        class="link"
        readonly
        rows="4"
        spellcheck="false"
        .value=${url}
      ></textarea>
      <div class="actions">
        <button type="button" class="primary" @click=${() => void this.copy(url)}>
          ${icons.copy}<span>Copy link</span>
        </button>
      </div>
    </div>`;
  }

  /**
   * One line each, plain text (RECIPES-1.1.md sections 1.3 and 4.9, Q18; RECIPES-1.2.md section 11.5). The v1.2 sentence
   * replaces the v1.1 one, v1.2 containing v1.1's features. The pack note names the packs from the build's registry
   * (UI-TOOLKIT.md section 5.6, item 2); the dialog does not mention the catalogue.
   */
  private renderV11Notes() {
    const s = store.get();
    const index = s.packs.index;
    const catalogue = recipeCatalogue(s);
    const v12 = recipeUsesV12(s.recipe, {
      ...(catalogue === undefined ? {} : { catalogue }),
      ...(index === null ? {} : { packs: index }),
    });
    const packNames = usedPackNames(s.recipe, index, PACKS);
    const packNote =
      packNames.length === 0
        ? nothing
        : html`<p class="notice packs" role="note">${shareNote(packNames)}</p>`;
    const uses = variableUses(s.recipe);
    if (uses.length === 0 && !v12 && !recipeUsesV11(s.recipe)) return packNote;
    const secret =
      s.catalogue.status === "ready" &&
      registerInfo(s.recipe, s.catalogue.catalogue).some((r) => r.secret);
    return html`<p class="notice v11" role="note">
        ${
          uses.length > 0
            ? "This pipeline needs a version of Forge with variables; older versions show an error."
            : v12
              ? "This pipeline needs Forge 1.2 or later; older versions show an error."
              : "This pipeline needs Forge 1.1 or later; older versions show an error."
        }${
          secret
            ? " A variable takes its key from the input, so a link that includes the input includes the key."
            : ""
        }
      </p>
      ${packNote}`;
  }

  protected override renderBody() {
    const s = store.get();
    const tab = s.inputs.find((t) => t.id === s.activeInputId);
    return html`${this.renderNotice()}
      <p class="warn" role="note">
        <strong>Anyone who has this link can read what is in it.</strong> The pipeline, the input
        and the variables (if you include them), toggle values and any key parameters are written in
        clear text in the link (compressed, not encrypted). Do not share secrets this way.
      </p>
      ${this.renderV11Notes()}
      <label class="check">
        <input type="checkbox" .checked=${this.includeInput} @change=${this.onIncludeInput} />
        <span>
          Include the
          input${tab === undefined ? "" : ` (${tab.bytes.length} bytes, "${tab.name}")`}. Off by
          default: a link without the input is shorter and reveals less.
        </span>
      </label>
      ${this.renderTabs()} ${this.renderVariables()} ${this.renderLink()}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-share-dialog": ForgeShareDialog;
  }
}
