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
import { customElement, state } from "lit/decorators.js";
import { getPacksManager } from "../packs/service.js";
import { actions, store } from "../state/app.js";
import { FORGE_EVENTS } from "../state/events.js";
import type { FocusPaneDetail } from "../state/events.js";
import { StoreController } from "../state/store-controller.js";
import { baseStyles } from "../styles/shared.js";
import {
  CALCULATOR_HEIGHT,
  CALCULATOR_PACKS,
  CALCULATOR_TRY,
  WELCOME_LEAD,
  WELCOME_MORE,
  WELCOME_TOPICS,
  type WelcomeTopic,
} from "./content.js";

/**
 * The welcome (UI.md section 1.8): what Forge can do, with links to worked examples, and a button that turns on the maths
 * packs and opens the console as a calculator. The pipeline pane shows it while there are no steps and no input.
 */
@customElement("forge-welcome")
export class ForgeWelcome extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: block;
        margin-top: var(--space-4);
      }
      h3 {
        font-size: var(--text-lg);
      }
      p {
        margin: var(--space-1) 0 0;
      }
      section {
        margin-top: var(--space-4);
        padding-top: var(--space-3);
        border-top: var(--border-width) solid var(--border);
      }
      h4 {
        margin: 0;
        font-size: var(--text-md);
        line-height: var(--leading-tight);
      }
      .text {
        color: var(--text-muted);
        font-size: var(--text-sm);
      }
      ul {
        margin: var(--space-1) 0 0;
        padding: 0;
        list-style: none;
        font-size: var(--text-sm);
      }
      li a {
        display: inline-block;
        padding: var(--space-1) 0;
      }
      .more {
        display: flex;
        flex-wrap: wrap;
        gap: 0 var(--space-4);
        padding-top: var(--space-3);
        margin-top: var(--space-4);
        border-top: var(--border-width) solid var(--border);
      }
      .calc {
        margin-top: var(--space-2);
      }
      dl {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: var(--space-1) var(--space-3);
        margin: var(--space-2) 0 0;
        font-family: var(--font-mono);
        font-size: var(--text-sm);
      }
      dt,
      dd {
        margin: 0;
        overflow-wrap: anywhere;
      }
      dd {
        color: var(--text-muted);
      }
    `,
  ];

  private readonly packs = new StoreController(this, store, (s) => s.packs);
  @state() private opening = false;
  @state() private problem = "";

  /** The packs that the button would turn on, each with what it requires; null in a build without them. */
  private missing(): readonly string[] | null {
    const manager = getPacksManager();
    if (!this.packs.value.ready || manager === null) return null;
    const status = this.packs.value.status;
    if (CALCULATOR_PACKS.some((id) => status[id] === undefined)) return null;
    const all = new Set(CALCULATOR_PACKS.flatMap((id) => [id, ...manager.enableClosure(id)]));
    const on = this.packs.value.enabled;
    return [...all].filter((id) => !on.includes(id));
  }

  private async openCalculator(): Promise<void> {
    const manager = getPacksManager();
    if (manager === null || this.opening) return;
    this.opening = true;
    this.problem = "";
    try {
      // Before the console opens, so that it loads them all at once.
      for (const id of CALCULATOR_PACKS) {
        if (!store.get().packs.enabled.includes(id)) await manager.setPackEnabled(id, true);
      }
      const off = CALCULATOR_PACKS.filter((id) => !store.get().packs.enabled.includes(id));
      if (off.length > 0) {
        this.problem = `These packs could not be turned on: ${off.join(", ")}. The Packs dialog says why.`;
        return;
      }
      // The default height shows one level of the stack; a console that is already taller stays as it is.
      const height = Math.max(store.get().layout.consoleHeight, CALCULATOR_HEIGHT);
      actions.setLayout({ consoleHeight: height });
      actions.setConsoleOpen(true);
      this.dispatchEvent(
        new CustomEvent<FocusPaneDetail>(FORGE_EVENTS.focusPane, {
          detail: { pane: "console" },
          bubbles: true,
          composed: true,
        }),
      );
    } finally {
      this.opening = false;
    }
  }

  private renderCalculator() {
    const missing = this.missing();
    if (missing === null) return nothing;
    const n = missing.length;
    return html`<button
        class="primary calc"
        ?disabled=${this.opening}
        @click=${() => void this.openCalculator()}
      >
        ${this.opening ? "Opening..." : "Open the calculator"}
      </button>
      ${
        n > 0
          ? html`<p class="text">
              Opens the console and turns on ${n} ${n === 1 ? "pack" : "packs"}. You can turn them
              off under Packs.
            </p>`
          : nothing
      }
      ${this.problem === "" ? nothing : html`<p role="alert">${this.problem}</p>`}
      <dl aria-label="Lines to try in the console">
        ${CALCULATOR_TRY.map(
          (t) =>
            html`<dt>${t.line}</dt>
              <dd>${t.gives}</dd>`,
        )}
      </dl>`;
  }

  private renderTopic(topic: WelcomeTopic) {
    return html`<section aria-labelledby=${`w-${topic.id}`}>
      <h4 id=${`w-${topic.id}`}>${topic.title}</h4>
      <p class="text">${topic.text}</p>
      ${topic.id === "maths" ? this.renderCalculator() : nothing}
      <ul>
        ${topic.links.map((l) => html`<li><a href=${l.href}>${l.label}</a></li>`)}
      </ul>
    </section>`;
  }

  protected override render() {
    return html`<h3>What you can do here</h3>
      <p>${WELCOME_LEAD}</p>
      ${WELCOME_TOPICS.map((t) => this.renderTopic(t))}
      <nav class="more" aria-label="More to explore">
        ${WELCOME_MORE.map((l) => html`<a href=${l.href}>${l.label}</a>`)}
      </nav>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-welcome": ForgeWelcome;
  }
}
