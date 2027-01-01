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
import { getPacksManager } from "../packs/service.js";
import { turnOnPacks } from "../packs/turn-on.js";
import { baseStyles } from "../styles/shared.js";
import { findItems, type MenuItem, type Subject } from "./functions.js";

/** The most that a search lists; more words narrow it. */
const MAX_FOUND = 60;

/**
 * The menu of functions (UI.md section 5.8): subjects, then the functions of one, or what a search finds. Choosing one
 * sends `choose` with it, and the console puts it at the prompt. All of it is text.
 */
@customElement("forge-functions")
export class ForgeFunctions extends LitElement {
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
        gap: var(--space-1) var(--space-2);
      }
      h3 {
        margin-inline-end: auto;
        font-size: var(--text-sm);
      }
      .find {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        flex: 0 1 18rem;
        min-width: 0;
      }
      input {
        flex: 1;
        min-width: 0;
      }
      ul {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .subjects {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
        gap: var(--space-1);
      }
      .subjects button {
        width: 100%;
        height: 100%;
        justify-content: flex-start;
        text-align: start;
      }
      .items button {
        display: block;
        width: 100%;
        padding: var(--space-1) var(--space-2);
        border-color: transparent;
        background: transparent;
        font-weight: var(--weight-normal);
        text-align: start;
        white-space: normal;
      }
      .items button:hover {
        background: var(--accent-soft);
      }
      .items li + li {
        border-top: var(--border-width) solid var(--border);
      }
      .word {
        display: block;
        font-family: var(--font-mono);
        font-weight: var(--weight-bold);
        overflow-wrap: anywhere;
      }
      .says {
        display: -webkit-box;
        overflow: hidden;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        color: var(--text-muted);
      }
      .note {
        color: var(--text-muted);
      }
      .err {
        color: var(--danger);
      }
    `,
  ];

  @property({ attribute: false }) subjects: readonly Subject[] = [];
  /** The console is loading its words. */
  @property({ attribute: false }) starting = false;

  @state() private subject: string | null = null;
  @state() private search = "";
  @state() private turningOn = false;
  @state() private problem = "";

  override focus(): void {
    this.renderRoot.querySelector<HTMLElement>("h3")?.focus();
  }

  private async open(name: string): Promise<void> {
    this.subject = name;
    this.problem = "";
    await this.updateComplete;
    this.scrollTop = 0;
    this.focus();
  }

  /** Back to the subjects, on the one that was open. */
  private async back(): Promise<void> {
    const { subject } = this;
    this.subject = null;
    this.search = "";
    await this.updateComplete;
    const all = [...this.renderRoot.querySelectorAll<HTMLElement>(".subjects button")];
    (all.find((b) => b.dataset["name"] === subject) ?? all[0])?.focus();
  }

  private onKeydown(e: KeyboardEvent): void {
    if (e.key !== "Escape" || (this.subject === null && this.search === "")) return;
    e.preventDefault();
    e.stopPropagation();
    void this.back();
  }

  private choose(item: MenuItem): void {
    this.dispatchEvent(new CustomEvent<MenuItem>("choose", { detail: item }));
  }

  private async turnOn(id: string): Promise<void> {
    this.turningOn = true;
    this.problem = "";
    try {
      if ((await turnOnPacks([id])).length > 0)
        this.problem = "The pack could not be turned on. The Packs dialog says why.";
    } finally {
      this.turningOn = false;
    }
    await this.updateComplete;
    this.focus();
  }

  private renderItems(items: readonly MenuItem[], label: string) {
    return html`<ul class="items" aria-label=${label}>
      ${items.map(
        (item) =>
          html`<li>
            <button type="button" @click=${() => this.choose(item)}>
              <span class="word">${item.word}</span>
              <span class="says">${item.says}</span>
            </button>
          </li>`,
      )}
    </ul>`;
  }

  private renderOff({ off }: Subject) {
    if (off === undefined) return nothing;
    if (this.turningOn || this.starting)
      return html`<p class="note" role="status">Loading the pack...</p>`;
    if (getPacksManager() === null)
      return html`<p>
        These functions need the ${off.title} pack, which this version of Forge does not have.
      </p>`;
    return html`<p>
        These functions need the ${off.title} pack. Turning it on restarts the console, which clears
        the stack unless Keep stack is on.
      </p>
      <p>
        <button class="primary" @click=${() => void this.turnOn(off.id)}>
          Turn on ${off.title}
        </button>
      </p>
      ${this.problem === "" ? nothing : html`<p class="err" role="alert">${this.problem}</p>`}`;
  }

  private renderBody() {
    if (this.search.trim() !== "") {
      const found = findItems(this.subjects, this.search);
      const count =
        found.length === 0
          ? "Nothing found. Some functions need a pack that is off."
          : found.length > MAX_FOUND
            ? `The first ${MAX_FOUND} of ${found.length}`
            : `${found.length} found`;
      return html`<p class="note" role="status">${count}</p>
        ${found.length === 0 ? nothing : this.renderItems(found.slice(0, MAX_FOUND), "Functions found")}`;
    }
    const subject = this.subjects.find((s) => s.name === this.subject);
    if (subject !== undefined)
      return subject.off === undefined
        ? this.renderItems(subject.items, subject.name)
        : this.renderOff(subject);
    return html`<ul class="subjects" aria-label="Subjects">
      ${this.subjects.map(
        (s) =>
          html`<li>
            <button type="button" data-name=${s.name} @click=${() => void this.open(s.name)}>
              ${s.name}${s.off === undefined ? nothing : html` <span class="note">(off)</span>`}
            </button>
          </li>`,
      )}
    </ul>`;
  }

  protected override render() {
    const inside = this.subject !== null || this.search !== "";
    if (this.starting && !this.turningOn && this.subjects.length === 0)
      return html`<h3 tabindex="-1">Functions</h3>
        <p class="note" role="status">Starting the console...</p>`;
    return html`
      <div class="head" @keydown=${(e: KeyboardEvent) => this.onKeydown(e)}>
        ${inside ? html`<button type="button" @click=${() => void this.back()}>All subjects</button>` : nothing}
        <h3 tabindex="-1">${this.search === "" ? (this.subject ?? "Functions") : "Search"}</h3>
        <span class="find"
          ><label for="find">Find</label>
          <input
            id="find"
            type="search"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            .value=${this.search}
            @input=${(e: Event) => (this.search = (e.target as HTMLInputElement).value)}
        /></span>
      </div>
      <div @keydown=${(e: KeyboardEvent) => this.onKeydown(e)}>${this.renderBody()}</div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-functions": ForgeFunctions;
  }
}
