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
import { customElement, property } from "lit/decorators.js";
import type { AskRequest } from "../fl/console-client.js";
import type { AskAnswers, AskField } from "../fl/protocol.js";
import {
  constraintHint,
  defaultEncoding,
  defaultText,
  encodingChoices,
  isNumeric,
} from "../params/convert.js";
import { baseStyles } from "../styles/shared.js";
import { typeLabel } from "../variables/labels.js";

/** The label of a field: `interest-rate` is "Interest rate". */
export const fieldLabel = (name: string): string => {
  const words = name.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The form of a program that asks for values (UI.md section 5.7), in the place of the log while the line waits. Submit
 * fires `answer` with the texts, Cancel and Escape fire it with null. Everything shown is text.
 */
@customElement("forge-ask")
export class ForgeAsk extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        container-type: inline-size;
        overflow: hidden;
        padding: var(--space-2) var(--space-3);
        background: var(--bg);
        border: var(--border-width) solid var(--accent);
        border-radius: var(--radius-s);
      }
      /* The fields scroll; the heading and the buttons stay. */
      form {
        display: grid;
        grid-template: "heading" auto "fields" minmax(0, 1fr) "buttons" auto / minmax(0, 1fr);
        gap: var(--space-2);
        min-height: 0;
      }
      /* A wide console is usually a low one: the buttons stand beside the heading. */
      @container (min-width: 30rem) {
        form {
          grid-template:
            "heading buttons" auto "fields fields" minmax(0, 1fr) / minmax(0, 1fr)
            auto;
        }
      }
      h3 {
        grid-area: heading;
        max-height: 9rem;
        margin: 0;
        overflow: auto;
        font-size: var(--text-md);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      .fields {
        grid-area: fields;
        display: grid;
        align-content: start;
        overflow: auto;
        /* room for the focus ring */
        margin: calc(-1 * var(--space-1));
        padding: var(--space-1);
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
        gap: var(--space-2) var(--space-3);
      }
      label {
        font-size: var(--text-sm);
        font-weight: var(--weight-bold);
        overflow-wrap: anywhere;
      }
      .control {
        display: flex;
        gap: var(--space-2);
        align-items: center;
        min-height: var(--hit-min);
      }
      .control > :is(input:not([type="checkbox"]), textarea, select:first-child) {
        flex: 1 1 0;
        min-width: 0;
        font-family: var(--font-mono);
      }
      input[type="checkbox"] {
        min-height: 0;
        accent-color: var(--accent);
      }
      .hint {
        margin: 0;
        color: var(--text-muted);
        font-size: var(--text-sm);
      }
      .problem {
        margin-inline-start: var(--space-2);
        font-size: var(--text-sm);
        color: var(--danger);
      }
      .buttons {
        grid-area: buttons;
        display: flex;
        gap: var(--space-2);
        align-items: start;
      }
    `,
  ];

  @property({ attribute: false }) request!: AskRequest;

  protected override firstUpdated(): void {
    this.focus();
  }

  protected override updated(): void {
    // the first answer that was refused
    this.renderRoot.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }

  override focus(): void {
    const first = this.renderRoot.querySelector<HTMLElement>(".field :is(input, select, textarea)");
    (first ?? this.renderRoot.querySelector<HTMLElement>("button"))?.focus();
  }

  private send(answers: AskAnswers | null): void {
    this.dispatchEvent(new CustomEvent("answer", { detail: answers }));
  }

  private onSubmit(e: Event): void {
    e.preventDefault();
    const answers = this.request.fields.map((f) => {
      const input = this.renderRoot.querySelector<HTMLInputElement>(`#f-${f.name}`);
      const enc = this.renderRoot.querySelector<HTMLSelectElement>(`#e-${f.name}`)?.value;
      const text = input?.type === "checkbox" ? String(input.checked) : (input?.value ?? "");
      return [f.name, { text, ...(enc === undefined ? {} : { enc }) }] as const;
    });
    this.send(Object.fromEntries(answers));
  }

  private onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.send(null);
    }
  }

  private renderControl(f: AskField, id: string, problem: string | undefined) {
    const invalid = problem === undefined ? nothing : "true";
    const text = defaultText(f);
    if (f.type === "bool") {
      return html`<input
        id=${id}
        type="checkbox"
        aria-describedby=${`p-${f.name} h-${f.name}`}
        ?checked=${f.default === true}
      />`;
    }
    if (f.type === "choice") {
      return html`<select
        id=${id}
        aria-invalid=${invalid}
        aria-describedby=${`p-${f.name} h-${f.name}`}
      >
        ${f.optional === true ? html`<option value=""></option>` : nothing}
        ${(f.options ?? []).map((o) => html`<option ?selected=${o === f.default}>${o}</option>`)}
      </select>`;
    }
    if (f.type === "ext") {
      return html`<textarea
        id=${id}
        rows="2"
        spellcheck="false"
        aria-invalid=${invalid}
        aria-describedby=${`p-${f.name} h-${f.name}`}
        @keydown=${(e: KeyboardEvent) => {
          // Enter sends the form, as it does from the other fields; Shift+Enter starts a line.
          if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          (e.target as HTMLTextAreaElement).form?.requestSubmit();
        }}
        .value=${text}
      ></textarea>`;
    }
    return html`<input
      id=${id}
      type=${f.type === "key" ? "password" : "text"}
      inputmode=${isNumeric(f.type) && (f.constraint?.min ?? -1) >= 0 ? "decimal" : nothing}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      aria-invalid=${invalid}
      aria-describedby=${`p-${f.name} h-${f.name}`}
      value=${text}
    />`;
  }

  private renderField(f: AskField) {
    const id = `f-${f.name}`;
    const problem = this.request.problems[f.name];
    const type =
      f.type === "bool" || f.type === "choice"
        ? ""
        : f.type === "toggle" || f.type === "regex" || f.type === "charset"
          ? "Text"
          : f.type === "key"
            ? "Key"
            : f.type === "number"
              ? "Number"
              : typeLabel(f.kind ?? f.type);
    const hint = [
      type,
      f.type === "bytes" ? "In hex" : "",
      constraintHint(f),
      f.optional === true ? "Can be left blank" : "",
    ]
      .filter((t) => t !== "")
      .join(". ");
    return html`<div class="field">
      <label for=${id}>${fieldLabel(f.name)}</label>
      ${
        problem === undefined
          ? nothing
          : html`<span class="problem" id=${`p-${f.name}`} role="alert">${problem}</span>`
      }
      <div class="control">
        ${this.renderControl(f, id, problem)}${
          f.type === "toggle" || f.type === "key"
            ? html`<select id=${`e-${f.name}`} aria-label=${`Encoding of ${fieldLabel(f.name)}`}>
                ${encodingChoices(f).map(
                  (e) => html`<option ?selected=${e === defaultEncoding(f)}>${e}</option>`,
                )}
              </select>`
            : nothing
        }
      </div>
      <p class="hint" id=${`h-${f.name}`}>${hint}</p>
    </div>`;
  }

  protected override render() {
    const { heading, fields } = this.request;
    // One line: the heading keeps its white space. A long one scrolls, so it can have the focus.
    // prettier-ignore
    const title = html`<h3 id="heading" tabindex=${heading.length > 200 ? "0" : nothing}>${heading === "" ? "The program asks" : heading}</h3>`;
    return html`<form
      aria-labelledby="heading"
      @submit=${(e: Event) => this.onSubmit(e)}
      @keydown=${(e: KeyboardEvent) => this.onKeydown(e)}
    >
      ${title}
      ${
        fields.length === 0
          ? nothing
          : html`<div class="fields">${fields.map((f) => this.renderField(f))}</div>`
      }
      <div class="buttons">
        <button type="submit" class="primary">${fields.length === 0 ? "Continue" : "OK"}</button>
        <button type="button" @click=${() => this.send(null)}>Cancel</button>
      </div>
    </form>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-ask": ForgeAsk;
  }
}
