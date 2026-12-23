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
import { packsUsed } from "@forge/recipe";
import { store } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import type { DialogId, PackStatus } from "../state/types.js";
import { ForgeDialog } from "../shell/forge-dialog.js";
import { NO_CAPABILITIES, STATUS_WORDS, capabilitySentences } from "./capabilities.js";
import { orderPacks } from "./order.js";
import { PACKS } from "./registry.generated.js";
import type { PackInfo } from "./registry.generated.js";
import { getPacksManager } from "./service.js";

/** A change waiting for the person's yes: the closure is shown first (PACKS.md section 7.2). */
interface Pending {
  readonly id: string;
  readonly turnOn: boolean;
  /** The other packs the change takes with it. */
  readonly also: readonly string[];
  /** Steps of the current recipe that use the pack, for a turn-off. */
  readonly steps: number;
  /** How many pipeline options of the pack the recipe sets. */
  readonly options: number;
}

const FIRST_PARTY =
  "Packs are part of Forge. They load from this site and cannot reach any other site. Each one is off until you turn it on.";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The pack manager (UI-TOOLKIT.md section 6.2): one row per pack of the build, and a switch in each. */
@customElement("forge-packs-dialog")
export class ForgePacksDialog extends ForgeDialog {
  static override styles: CSSResultGroup = [
    ForgeDialog.styles,
    css`
      .intro {
        margin: 0 0 var(--space-3);
        color: var(--text-muted);
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        gap: var(--space-3);
      }
      li {
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-m);
        padding: var(--space-3);
        display: grid;
        gap: var(--space-2);
      }
      .head {
        display: flex;
        align-items: center;
        gap: var(--space-3);
      }
      .head h3 {
        font-size: var(--text-md);
        margin-inline-end: auto;
      }
      .logo {
        inline-size: 2rem;
        block-size: 2rem;
        flex: none;
        object-fit: contain;
      }
      a.site {
        color: var(--link);
      }
      .state {
        font-size: var(--text-sm);
        color: var(--text-muted);
        text-align: end;
      }
      li p,
      li ul.caps {
        margin: 0;
      }
      ul.caps {
        display: block;
        padding-inline-start: var(--space-4);
        list-style: disc;
      }
      .detail {
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      .problem {
        color: var(--text);
        font-weight: var(--weight-medium);
      }
      .confirm {
        display: grid;
        gap: var(--space-2);
        border-top: var(--border-width) solid var(--border);
        padding-top: var(--space-2);
      }
      .actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
      }
      /* A toggle switch: a pill track with a knob that slides. The state is the track colour and the knob's
         side, so it does not rely on colour alone; the words are in .state beside it. */
      button.switch {
        position: relative;
        flex: none;
        inline-size: 2.75rem;
        min-inline-size: 2.75rem;
        block-size: 1.5rem;
        min-block-size: 1.5rem;
        padding: 0;
        border: var(--border-width) solid var(--border-strong);
        border-radius: 999px;
        background: var(--surface-3);
        cursor: pointer;
      }
      button.switch:hover:not(:disabled) {
        background: var(--surface-3);
        border-color: var(--text-muted);
      }
      button.switch::before {
        content: "";
        position: absolute;
        inset-block-start: 50%;
        inset-inline-start: 0.1875rem;
        inline-size: 1.0625rem;
        block-size: 1.0625rem;
        margin-block-start: -0.53125rem;
        border-radius: 50%;
        background: var(--text-muted);
        transition: transform var(--motion) ease;
      }
      /* A larger touch target than the track. */
      button.switch::after {
        content: "";
        position: absolute;
        inset: -0.4rem -0.25rem;
      }
      button.switch[aria-checked="true"],
      button.switch[aria-checked="true"]:hover:not(:disabled) {
        background: var(--accent);
        border-color: var(--accent);
      }
      button.switch[aria-checked="true"]::before {
        background: var(--accent-fg);
        transform: translateX(1.25rem);
      }
      button.switch[aria-disabled="true"] {
        opacity: 0.55;
        cursor: progress;
      }
      @media (forced-colors: active) {
        button.switch,
        button.switch:hover:not(:disabled) {
          background: Canvas;
          border-color: CanvasText;
          forced-color-adjust: none;
        }
        button.switch::before {
          background: CanvasText;
        }
        button.switch[aria-checked="true"],
        button.switch[aria-checked="true"]:hover:not(:disabled) {
          background: Highlight;
          border-color: CanvasText;
        }
        button.switch[aria-checked="true"]::before {
          background: HighlightText;
        }
        button.switch[aria-disabled="true"] {
          opacity: 1;
          border-style: dashed;
        }
      }
      .empty {
        margin: 0;
      }
    `,
  ];

  protected readonly dialogId: DialogId = "packs";
  protected readonly heading = "Packs";
  protected override readonly scrollableBody = true;

  private readonly packsState = new StoreController(this, store, (s) => s.packs);
  private readonly recipe = new StoreController(this, store, (s) => s.recipe);

  @state() private pending: Pending | null = null;
  /** The logo URLs loaded so far, by pack id. They load the first time the dialog opens (a few hundred bytes each). */
  @state() private logos: Readonly<Record<string, string>> = {};
  private logosRequested = false;

  protected override updated(): void {
    super.updated();
    if (!this.isOpen && this.pending !== null) this.pending = null;
    if (this.isOpen && !this.logosRequested) this.loadLogos();
  }

  private loadLogos(): void {
    this.logosRequested = true;
    for (const p of PACKS) {
      const load = p.logo;
      if (load === undefined) continue;
      load().then(
        (url) => {
          this.logos = { ...this.logos, [p.id]: url };
        },
        () => {
          // A logo that does not load is only decoration: the card stays as it is.
        },
      );
    }
  }

  /** The steps of the pipeline that use the pack, and the options of the pack that it sets. */
  private usesOf(id: string): { readonly steps: number; readonly options: number } {
    const index = store.get().packs.index;
    const paths =
      index === null
        ? []
        : (packsUsed(this.recipe.value, index).find((u) => u.pack === id)?.paths ?? []);
    const options = paths.filter((p) => p.startsWith("/options/")).length;
    return { steps: paths.length - options, options };
  }

  private nameOf(id: string): string {
    return PACKS.find((p) => p.id === id)?.name ?? id;
  }

  private request(id: string, turnOn: boolean): void {
    const manager = getPacksManager();
    // The switch stays focusable while a load is on its way (aria-disabled), so focus is not lost: it does nothing then.
    if (manager === null || this.packsState.value.status[id] === "loading") return;
    const closure = turnOn ? manager.enableClosure(id) : manager.disableClosure(id);
    const also = closure.filter((x) => x !== id);
    const { steps, options } = turnOn ? { steps: 0, options: 0 } : this.usesOf(id);
    if (also.length === 0 && steps === 0 && options === 0) {
      void manager.setPackEnabled(id, turnOn);
      return;
    }
    this.pending = { id, turnOn, also, steps, options };
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLButtonElement>("button[data-confirm]")?.focus();
    });
  }

  private confirm(): void {
    const p = this.pending;
    this.pending = null;
    if (p === null) return;
    void getPacksManager()?.setPackEnabled(p.id, p.turnOn);
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLButtonElement>(`button[data-switch="${p.id}"]`)?.focus();
    });
  }

  private cancel(): void {
    const id = this.pending?.id;
    this.pending = null;
    void this.updateComplete.then(() => {
      this.renderRoot
        .querySelector<HTMLButtonElement>(`button[data-switch="${id ?? ""}"]`)
        ?.focus();
    });
  }

  private renderConfirm(p: Pending): TemplateResult {
    const names = p.also.map((x) => this.nameOf(x)).join(", ");
    const lines: string[] = [];
    if (p.turnOn && p.also.length > 0) {
      lines.push(`Turning on ${this.nameOf(p.id)} also turns on ${names}, which it needs.`);
    }
    if (!p.turnOn && p.also.length > 0) {
      lines.push(
        `${names} need${p.also.length === 1 ? "s" : ""} ${this.nameOf(p.id)}, so ${p.also.length === 1 ? "it" : "they"} turn off too.`,
      );
    }
    if (!p.turnOn && p.steps > 0) {
      lines.push(
        `${plural(p.steps, "step uses", "steps use")} this pack. They stay in the pipeline and show an error until you turn it on again.`,
      );
    }
    if (!p.turnOn && p.options > 0) {
      lines.push(
        `The pipeline sets ${plural(p.options, "option", "options")} of this pack. It does not run until you turn the pack on again or remove ${p.options === 1 ? "it" : "them"}.`,
      );
    }
    return html`<div class="confirm" role="group" aria-label="Confirm">
      ${lines.map((l) => html`<p>${l}</p>`)}
      <div class="actions">
        <button type="button" class="primary" data-confirm @click=${() => this.confirm()}>
          ${p.turnOn ? "Turn on" : "Turn off"}
        </button>
        <button type="button" @click=${() => this.cancel()}>
          ${p.turnOn ? "Cancel" : "Keep on"}
        </button>
      </div>
    </div>`;
  }

  private renderRow(
    pack: PackInfo,
    status: PackStatus,
    message: string | undefined,
  ): TemplateResult {
    const id = pack.id;
    const descId = `pack-${id}-desc`;
    const on = status === "on" || status === "loading";
    const loading = status === "loading";
    const sentences = capabilitySentences(pack.capabilities);
    const vocabs = pack.vocabularies.filter((v) => !v.internal).length;
    const kinds = pack.kinds.map((k) => k.label);
    const blockedBy = pack.requires.filter((r) => this.packsState.value.status[r] !== "on");
    const used = status === "on" ? this.usesOf(id).steps : 0;
    const pending = this.pending?.id === id ? this.pending : null;
    const logo = this.logos[id];
    return html`<li data-pack=${id} data-status=${status}>
      <div class="head">
        ${logo === undefined ? nothing : html`<img class="logo" src=${logo} alt="" />`}
        <h3>${pack.name}</h3>
        <span class="state">${STATUS_WORDS[status]}</span>
        <button
          type="button"
          class="switch"
          role="switch"
          data-switch=${id}
          aria-checked=${on ? "true" : "false"}
          aria-label=${pack.name}
          aria-describedby=${descId}
          aria-disabled=${loading ? "true" : "false"}
          @click=${() => this.request(id, !on)}
        ></button>
      </div>
      <div id=${descId}>
        <p>${pack.summary}</p>
        <p class="detail">
          ${pack.description} Version ${pack.version}. Adds
          ${plural(vocabs, "vocabulary", "vocabularies")}${
            kinds.length > 0
              ? html` and the ${kinds.length === 1 ? "kind" : "kinds"} ${kinds.join(", ")}`
              : nothing
          }.
        </p>
        ${
          sentences.length === 0
            ? html`<p class="detail">${NO_CAPABILITIES}</p>`
            : html`<p class="detail">This pack:</p>
                <ul class="caps detail">
                  ${sentences.map((t) => html`<li>${t}</li>`)}
                </ul>`
        }
        ${
          pack.requires.length > 0
            ? html`<p class="detail">
                Needs the ${pack.requires.map((r) => this.nameOf(r)).join(", ")} pack.
              </p>`
            : nothing
        }
        ${
          pack.homepage === undefined
            ? nothing
            : html`<p class="detail">
                <a
                  class="site"
                  href=${pack.homepage}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-homepage
                  >${pack.name} website</a
                >
              </p>`
        }
        ${used > 0 ? html`<p class="detail">${plural(used, "step", "steps")} of this pipeline use it.</p>` : nothing}
      </div>
      <p class="detail">
        <a class="site" href=${`/packs/${id}/`} target="_blank" rel="noopener" data-about
          >About this pack and its guides</a
        >
        <span class="muted">(opens in a new tab)</span>
      </p>
      <div role="status">${loading ? "Turning on..." : nothing}</div>
      ${
        status === "failed"
          ? html`<p class="problem">
                The ${pack.name} pack did not
                load${message === undefined ? "" : html`: ${message}`}.
              </p>
              <div class="actions">
                <button type="button" @click=${() => this.request(id, true)}>Try again</button>
              </div>`
          : nothing
      }
      ${
        status === "needs-review"
          ? html`<p class="problem">
              This version asks for more than you allowed before. Read what it does above, then turn
              it on.
            </p>`
          : nothing
      }
      ${
        status === "blocked"
          ? html`<p class="problem">
                It needs the ${blockedBy.map((r) => this.nameOf(r)).join(", ")} pack, which is not
                on.
              </p>
              <div class="actions">
                <button type="button" @click=${() => this.request(id, true)}>
                  Turn on ${blockedBy.map((r) => this.nameOf(r)).join(", ")}
                </button>
              </div>`
          : nothing
      }
      ${pending !== null ? this.renderConfirm(pending) : nothing}
    </li>`;
  }

  private renderUnavailable(id: string): TemplateResult {
    return html`<li data-pack=${id} data-status="unavailable">
      <div class="head">
        <h3>${id}</h3>
        <span class="state">${STATUS_WORDS.unavailable}</span>
      </div>
      <p class="detail">This pack is not part of this version of Forge.</p>
    </li>`;
  }

  protected override renderBody(): TemplateResult {
    const { status, message, persistent } = this.packsState.value;
    const known = new Set(PACKS.map((p) => p.id));
    const ghosts = Object.keys(status)
      .filter((id) => !known.has(id) && status[id] === "unavailable")
      .sort();
    return html`<p class="intro">${FIRST_PARTY}</p>
      ${
        persistent
          ? nothing
          : html`<p class="intro">
              Browser storage is not available, so what you turn on lasts until you close this tab.
            </p>`
      }
      ${
        PACKS.length === 0 && ghosts.length === 0
          ? html`<p class="empty">This version of Forge has no packs.</p>`
          : html`<ul role="list" aria-label="Packs">
              ${orderPacks(PACKS).map((p) => this.renderRow(p, status[p.id] ?? "off", message[p.id]))}
              ${ghosts.map((id) => this.renderUnavailable(id))}
            </ul>`
      }`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-packs-dialog": ForgePacksDialog;
  }
}
