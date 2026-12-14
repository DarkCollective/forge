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

/*
 * The enable offer dialog (PACKS.md section 7.4, UI-TOOLKIT.md section 6.5). Text only, from `wording.ts` and the build's
 * registry: no value of the link or the recipe is rendered, apart from a step count.
 */
import { css, html, nothing } from "lit";
import type { CSSResultGroup, TemplateResult } from "lit";
import { customElement } from "lit/decorators.js";
import { store } from "../../state/app.js";
import { StoreController } from "../../state/store-controller.js";
import type { DialogId } from "../../state/types.js";
import { ForgeDialog } from "../../shell/forge-dialog.js";
import { NO_CAPABILITIES } from "../capabilities.js";
import { getOfferController, offerUi } from "./service.js";
import type { OfferItem, OfferPlan } from "./plan.js";
import {
  CANCEL_LABEL,
  FIRST_PARTY_NOTICE,
  NOT_NOW_LABEL,
  alsoLine,
  blockedLine,
  failureLine,
  offerHeading,
  primaryLabel,
  reviewLine,
  unavailableLine,
  usesLine,
} from "./wording.js";

/** The offer for a recipe that names ops of packs that are off (UI-TOOLKIT.md section 6.5). */
@customElement("forge-pack-offer-dialog")
export class ForgePackOfferDialog extends ForgeDialog {
  static override styles: CSSResultGroup = [
    ForgeDialog.styles,
    css`
      ul {
        list-style: none;
        margin: 0 0 var(--space-3);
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
      li h3 {
        font-size: var(--text-md);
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
      .notice {
        margin: 0 0 var(--space-3);
        color: var(--text-muted);
      }
      .actions {
        display: flex;
        gap: var(--space-2);
        flex-wrap: wrap;
        align-items: center;
      }
      button[aria-disabled="true"] {
        opacity: 0.55;
        cursor: progress;
      }
    `,
  ];

  protected readonly dialogId: DialogId = "pack-offer";
  protected override readonly scrollableBody = true;

  private readonly offer = new StoreController(this, offerUi, (s) => s);
  private readonly packsState = new StoreController(this, store, (s) => s.packs);
  private wasOpen = false;

  protected get heading(): string {
    const plan = this.plan();
    return plan.items.length === 0 ? "This pipeline needs a pack" : offerHeading(plan.items);
  }

  private plan(): OfferPlan {
    const pending = this.offer.value.pending;
    if (pending === null) return { items: [], actionable: [] };
    return getOfferController().planFor(pending.recipe);
  }

  protected override updated(): void {
    super.updated();
    if (this.isOpen && !this.wasOpen) {
      // The primary button has the focus when the offer opens (UI-TOOLKIT.md section 6.5).
      void this.updateComplete.then(() => {
        this.renderRoot.querySelector<HTMLButtonElement>("button[data-primary]")?.focus();
      });
    }
    this.wasOpen = this.isOpen;
  }

  private renderItem(item: OfferItem, failed: boolean): TemplateResult {
    return html`<li data-pack=${item.id} data-kind=${item.kind}>
      <h3>${item.name}</h3>
      <p>${usesLine(item)}</p>
      <p>${item.description}</p>
      ${
        item.capabilities.length === 0
          ? html`<p class="detail">${NO_CAPABILITIES}</p>`
          : html`<p class="detail">This pack:</p>
              <ul class="caps detail">
                ${item.capabilities.map((c) => html`<li>${c}</li>`)}
              </ul>`
      }
      ${item.kind === "review" ? html`<p class="problem">${reviewLine(item)}</p>` : nothing}
      ${item.also.length > 0 ? html`<p class="detail">${alsoLine(item)}</p>` : nothing}
      ${item.kind === "blocked" ? html`<p class="problem">${blockedLine(item)}</p>` : nothing}
      ${
        item.kind === "retry" && failed
          ? html`<p class="problem" role="alert">${failureLine(item, item.failure)}</p>`
          : nothing
      }
      ${item.kind === "unavailable" ? html`<p class="problem">${unavailableLine(item)}</p>` : nothing}
    </li>`;
  }

  protected override renderBody(): TemplateResult {
    const { pending, busy, failed } = this.offer.value;
    void this.packsState.value; // re-render when a pack changes state
    const plan = this.plan();
    if (pending === null || plan.items.length === 0) {
      return html`<p>This pipeline does not need a pack that is off.</p>
        <div class="actions">
          <button type="button" @click=${() => getOfferController().cancel()}>Close</button>
        </div>`;
    }
    const controller = getOfferController();
    const canAct = plan.actionable.length > 0;
    // An offer for one operation picked from a search adds that operation; it has no pipeline to open.
    const adding = pending.skip !== undefined;
    return html`<ul role="list" aria-label="Packs this pipeline needs">
        ${plan.items.map((i) => this.renderItem(i, failed))}
      </ul>
      <p class="notice">${FIRST_PARTY_NOTICE}</p>
      <div role="status">${busy ? "Turning on..." : nothing}</div>
      <div class="actions">
        <button
          type="button"
          class="primary"
          data-primary
          aria-disabled=${busy || !canAct ? "true" : "false"}
          @click=${() => {
            if (!busy && canAct) void controller.accept();
          }}
        >
          ${adding ? primaryLabel(plan.items, true).replace(" and open", " and add") : primaryLabel(plan.items, true)}
        </button>
        <button type="button" @click=${() => controller.openWithout()}>
          ${adding ? "Do not add it" : NOT_NOW_LABEL}
        </button>
        <button type="button" @click=${() => controller.cancel()}>${CANCEL_LABEL}</button>
      </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-pack-offer-dialog": ForgePackOfferDialog;
  }
}
