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
import type { CSSResultGroup, TemplateResult } from "lit";
import { actions, store } from "../state/app.js";
import { StoreController } from "../state/store-controller.js";
import type { DialogId } from "../state/types.js";
import { baseStyles } from "../styles/shared.js";
import { icons } from "../styles/icons.js";

/**
 * Base class of every modal dialog (UI.md section 3.4). A subclass names its `dialogId` and
 * `heading` and renders its content in `renderBody()`. The dialog is open exactly while
 * `state.ui.dialog === dialogId`, so any component opens it with `actions.openDialog(id)`. It wraps
 * the native <dialog> (focus trap, Escape, inert background, focus return come from the browser);
 * the body is only rendered while open.
 */
export abstract class ForgeDialog extends LitElement {
  static override styles: CSSResultGroup = [
    baseStyles,
    css`
      dialog {
        width: min(42rem, calc(100vw - 2 * var(--space-4)));
        max-height: calc(100vh - 2 * var(--space-5));
        padding: 0;
        border: var(--border-width) solid var(--border-strong);
        border-radius: var(--radius-l);
        background: var(--surface);
        color: var(--text);
        box-shadow: var(--shadow-pop);
        overflow: hidden;
      }
      dialog[open] {
        display: flex;
        flex-direction: column;
      }
      dialog::backdrop {
        background: rgb(0 0 0 / 0.5);
      }
      header {
        display: flex;
        align-items: center;
        gap: var(--space-3);
        padding: var(--space-3) var(--space-4);
        border-bottom: var(--border-width) solid var(--border);
      }
      header h2 {
        font-size: var(--text-lg);
        margin-inline-end: auto;
      }
      .body {
        padding: var(--space-4);
        overflow: auto;
      }
    `,
  ];

  protected abstract readonly dialogId: DialogId;
  protected abstract readonly heading: string;
  protected abstract renderBody(): TemplateResult;

  /** True for a dialog with no focusable content that can scroll: the body then takes a tab stop. */
  protected readonly scrollableBody: boolean = false;

  /** Accessible name of the close button (default "Close"). */
  protected readonly closeLabel: string = "Close";

  /** True when the heading takes programmatic focus (tabindex -1), for a dialog that changes its content in place. */
  protected readonly headingFocusable: boolean = false;

  protected readonly current = new StoreController(this, store, (s) => s.ui.dialog);

  protected get isOpen(): boolean {
    return this.current.value === this.dialogId;
  }

  protected override updated(): void {
    const dialog = this.renderRoot.querySelector("dialog");
    if (dialog === null) return;
    if (this.isOpen && !dialog.open) dialog.showModal();
    else if (!this.isOpen && dialog.open) {
      // The browser fires the `close` event of this call later, as its own task. By then the state may name this dialog
      // again and it may be open again, and onClose must not close that new dialog. Counting the calls tells the
      // app's own close events from a close the browser made (a form with method=dialog). Counting rather than a flag
      // because the dialog can be closed, reopened and closed again before the first event is delivered.
      this.appCloses++;
      dialog.close();
    }
  }

  private appCloses = 0;

  /** False keeps the dialog open: it has something to ask first. Asked for Escape and the close button. */
  protected mayClose(): boolean {
    return true;
  }

  /** `close`: the dialog is closed. Ours (see updated) leave the state alone; any other means the state must follow. */
  private readonly onClose = (e: Event): void => {
    if (this.appCloses > 0) {
      this.appCloses--;
      return;
    }
    // Defensive: a close that arrives while the dialog is open again is stale whatever its origin.
    if ((e.currentTarget as HTMLDialogElement).open) return;
    if (store.get().ui.dialog === this.dialogId) actions.closeDialog();
  };

  /** `cancel` (Escape) fires while the dialog is still open, before the browser closes it, so it is never stale. */
  private readonly onCancel = (e: Event): void => {
    if (!this.mayClose()) {
      e.preventDefault();
      return;
    }
    if (store.get().ui.dialog === this.dialogId) actions.closeDialog();
  };

  protected override render() {
    const titleId = `${this.dialogId}-title`;
    return html`<dialog aria-labelledby=${titleId} @close=${this.onClose} @cancel=${this.onCancel}>
      <header>
        <h2 id=${titleId} tabindex=${this.headingFocusable ? "-1" : nothing}>${this.heading}</h2>
        <button
          type="button"
          class="ghost icon"
          aria-label=${this.closeLabel}
          @click=${() => {
            if (this.mayClose()) actions.closeDialog();
          }}
        >
          ${icons.close}
        </button>
      </header>
      <div
        class="body"
        tabindex=${this.scrollableBody ? "0" : nothing}
        role=${this.scrollableBody ? "region" : nothing}
        aria-label=${this.scrollableBody ? this.heading : nothing}
      >
        ${this.isOpen ? this.renderBody() : null}
      </div>
    </dialog>`;
  }
}
