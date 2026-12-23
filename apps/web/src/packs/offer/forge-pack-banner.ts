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
 * The notice at the top of the recipe pane for a recipe that uses packs that are not on (UI-TOOLKIT.md sections 6.5 and
 * 6.6): a saved recipe, an imported file, a recipe after a pack was turned off, or one opened with Open without the
 * pack. It renders nothing when the build has no packs or the recipe needs none. Its button asks and enables nothing:
 * the offer dialog does, on its own click.
 */
import { LitElement, css, html, nothing } from "lit";
import type { TemplateResult } from "lit";
import { customElement } from "lit/decorators.js";
import { actions, store } from "../../state/app.js";
import { StoreController } from "../../state/store-controller.js";
import { baseStyles } from "../../styles/shared.js";
import { PACKS } from "../registry.generated.js";
import { lostPackSteps, planOffer } from "./plan.js";
import { getOfferController } from "./service.js";
import { bannerButton, bannerLine, lostPackLine, removeOptionsButton } from "./wording.js";
import type { OfferItem } from "./plan.js";

@customElement("forge-pack-banner")
export class ForgePackBanner extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: block;
        flex: none;
      }
      .banner {
        margin: var(--space-2) var(--space-3) 0;
        padding: var(--space-2) var(--space-3);
        border: var(--border-width) solid var(--border-strong);
        border-inline-start-width: 0.4rem;
        border-radius: var(--radius-m);
        background: var(--surface-2);
        display: grid;
        gap: var(--space-2);
      }
      .line {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        flex-wrap: wrap;
      }
      .line p {
        margin: 0;
        flex: 1 1 16rem;
      }
    `,
  ];

  private readonly recipe = new StoreController(this, store, (s) => s.recipe);
  private readonly packsState = new StoreController(this, store, (s) => s.packs);
  private readonly issues = new StoreController(this, store, (s) => s.issues);

  private removeOptions(item: OfferItem): void {
    actions.resetOptions(item.options.map((o) => o.key));
    actions.announce(
      `Removed ${item.options.length === 1 ? "the option" : "the options"} of the ${item.name} pack.`,
    );
    this.dispatchEvent(new CustomEvent("forge-options-removed"));
  }

  protected override render(): TemplateResult | typeof nothing {
    const { index, status, message } = this.packsState.value;
    const plan = planOffer({ recipe: this.recipe.value, packs: PACKS, index, status, message });
    const lost = lostPackSteps(this.issues.value, status, PACKS);
    if (plan.items.length === 0 && lost === 0) return nothing;
    return html`<div class="banner" role="region" aria-label="Packs this pipeline needs">
      ${plan.items.map((item) => {
        const label = bannerButton(item);
        return html`<div class="line" data-pack=${item.id} data-kind=${item.kind}>
          <p>${bannerLine(item)}</p>
          ${
            label === null
              ? nothing
              : html`<button type="button" @click=${() => getOfferController().offerForCurrent()}>
                  ${label}
                </button>`
          }
          ${
            item.options.length === 0
              ? nothing
              : html`<button type="button" @click=${() => this.removeOptions(item)}>
                  ${removeOptionsButton(item)}
                </button>`
          }
        </div>`;
      })}
      ${lost > 0 ? html`<div class="line"><p>${lostPackLine(lost)}</p></div>` : nothing}
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-pack-banner": ForgePackBanner;
  }
}
