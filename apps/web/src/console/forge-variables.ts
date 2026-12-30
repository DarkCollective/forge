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
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { PACKS } from "../packs/registry.generated.js";
import { baseStyles } from "../styles/shared.js";
import { MAX_NAME_CHARS, editText, type Variable } from "../variables/variable.js";
import type { ConsoleController } from "./controller.js";
import { STANDARD_FORMAT, showNumbers } from "./format-setting.js";
import type { NumberFormat } from "./number-format.js";

/** The pack of a kind of value, and what it calls the kind. */
const KINDS = new Map(
  PACKS.flatMap((p) =>
    p.kinds.map((k) => [k.name, { label: k.label, id: p.id, pack: p.name }] as const),
  ),
);

const TYPES: Readonly<Record<string, string>> = {
  int: "Whole number",
  num: "Number",
  str: "Text",
  bool: "True or false",
  bytes: "Bytes",
  list: "List",
  record: "Record",
};

interface Editing {
  readonly name: string;
  readonly what: "value" | "name";
  readonly problem: string;
}

/** The variables of this browser (UI.md section 5.6): recall, edit, rename and delete them. All of it is text. */
@customElement("forge-variables")
export class ForgeVariables extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        gap: var(--space-2);
        overflow: auto;
        padding: var(--space-2);
        background: var(--bg);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
        font-size: var(--text-sm);
      }
      .head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
      }
      h3 {
        margin-inline-end: auto;
        font-size: var(--text-sm);
      }
      ul {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      li {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1) var(--space-2);
        padding: var(--space-1) 0;
        border-top: var(--border-width) solid var(--border);
      }
      .name {
        font-family: var(--font-mono);
        font-weight: var(--weight-bold);
        overflow-wrap: anywhere;
      }
      .type,
      .note {
        color: var(--text-muted);
      }
      .value {
        flex: 1 1 10rem;
        min-width: 0;
        max-height: 6em;
        overflow: auto;
        font-family: var(--font-mono);
        overflow-wrap: anywhere;
        white-space: pre-wrap;
      }
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1);
      }
      form {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-1) var(--space-2);
        flex-basis: 100%;
      }
      textarea,
      input {
        flex: 1 1 12rem;
        min-width: 0;
        font-family: var(--font-mono);
      }
      .err {
        color: var(--danger);
      }
    `,
  ];

  @property({ attribute: false }) variables: readonly Variable[] = [];
  /** The packs of the console's session. */
  @property({ attribute: false }) packs: readonly string[] = [];
  @property({ attribute: false }) unreadable: readonly string[] = [];
  /** What the last change was, for the button that takes it back. */
  @property({ attribute: false }) undoable: string | null = null;
  @property({ attribute: false }) format: NumberFormat = STANDARD_FORMAT;
  /** The console is starting or runs a line. */
  @property({ attribute: false }) off = false;
  @property({ attribute: false }) controller?: ConsoleController;

  @state() private editing: Editing | null = null;

  override focus(): void {
    this.renderRoot.querySelector<HTMLElement>("h3")?.focus();
  }

  private async edit(name: string, what: Editing["what"]): Promise<void> {
    this.editing = { name, what, problem: "" };
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLTextAreaElement | HTMLInputElement>("#new-text")?.select();
  }

  /** Close the form, and leave the focus on the variable it was for. */
  private async close(name: string): Promise<void> {
    this.editing = null;
    await this.updateComplete;
    const row = [...this.renderRoot.querySelectorAll<HTMLElement>("li")].find(
      (li) => li.dataset["name"] === name,
    );
    row?.querySelector<HTMLElement>("button:not([disabled])")?.focus();
  }

  private async save(e: Event): Promise<void> {
    e.preventDefault();
    const { editing, controller } = this;
    const field = this.renderRoot.querySelector<HTMLTextAreaElement | HTMLInputElement>(
      "#new-text",
    );
    if (editing === null || controller === undefined || field === null) return;
    const { name, what } = editing;
    const text = what === "name" ? field.value.trim() : field.value;
    const problem =
      what === "name"
        ? await controller.renameVariable(name, text)
        : await controller.act({ op: "edit", name, text });
    if (problem === null) return this.close(what === "name" ? text : name);
    this.editing = { ...editing, problem };
    field.focus();
  }

  private async discard(name: string): Promise<void> {
    await this.controller?.removeVariable(name);
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>("button.undo")?.focus();
  }

  private renderForm(v: Variable, { what, problem }: Editing) {
    const text = what === "name" ? v.name : (editText(v) ?? "");
    const long = text.length > 60 || text.includes("\n");
    const label = what === "name" ? `New name for ${v.name}` : `New value for ${v.name}`;
    return html`<form
      @submit=${(e: Event) => void this.save(e)}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        void this.close(v.name);
      }}
    >
      <label for="new-text">${label}</label>
      ${
        long
          ? html`<textarea id="new-text" rows="4" spellcheck="false" .value=${text}></textarea>`
          : html`<input
              id="new-text"
              maxlength=${what === "name" ? MAX_NAME_CHARS : nothing}
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              .value=${text}
            />`
      }
      <button type="submit" ?disabled=${this.off}>Save</button>
      <button type="button" @click=${() => void this.close(v.name)}>Cancel</button>
      <span class="err" role="alert">${problem}</span>
    </form>`;
  }

  private renderVariable(v: Variable) {
    const kind = KINDS.get(v.type);
    const lost =
      this.unreadable.includes(v.name) || (kind !== undefined && !this.packs.includes(kind.id));
    const editable = editText(v) !== null;
    const { editing } = this;
    return html`<li data-name=${v.name}>
      <span class="name">${v.name}</span>
      <span class="type">${kind?.label ?? TYPES[v.type] ?? v.type}</span>
      <span class="value">${showNumbers(v.text, this.format)}</span>
      ${lost ? html`<span class="note">Needs the ${kind?.pack ?? "pack it came from"}${kind ? " pack" : ""}, which is off</span>` : nothing}
      <span class="actions">
        <button
          title=${`Put a copy of ${v.name} on the stack`}
          aria-label=${`Recall ${v.name}`}
          ?disabled=${this.off || lost}
          @click=${() => void this.controller?.act({ op: "recall", name: v.name })}
        >
          Recall
        </button>
        <button
          title=${editable ? `Change the value of ${v.name}` : "Recall this value, change it on the stack and store it again"}
          aria-label=${`Edit ${v.name}`}
          ?disabled=${this.off || lost || !editable}
          @click=${() => void this.edit(v.name, "value")}
        >
          Edit
        </button>
        <button aria-label=${`Rename ${v.name}`} @click=${() => void this.edit(v.name, "name")}>
          Rename
        </button>
        <button aria-label=${`Delete ${v.name}`} @click=${() => void this.discard(v.name)}>
          Delete
        </button>
      </span>
      ${editing?.name === v.name ? this.renderForm(v, editing) : nothing}
    </li>`;
  }

  protected override render() {
    const n = this.variables.length;
    return html`
      <div class="head">
        <h3 tabindex="-1">${n === 0 ? "No variables yet" : `Variables (${n})`}</h3>
        ${
          this.undoable === null
            ? nothing
            : html`<button class="undo" @click=${() => void this.controller?.undoVariable()}>
                Undo ${this.undoable.length > 60 ? "the last change" : this.undoable}
              </button>`
        }
      </div>
      ${
        n === 0
          ? html`<p class="note">
              Choose Store beside the stack, or type "A" sto, to keep the top of the stack as A. A
              variable stays in this browser until you delete it.
            </p>`
          : html`<ul aria-label="Variables">
              ${repeat(
                this.variables,
                (v) => v.name,
                (v) => this.renderVariable(v),
              )}
            </ul>`
      }
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-variables": ForgeVariables;
  }
}
