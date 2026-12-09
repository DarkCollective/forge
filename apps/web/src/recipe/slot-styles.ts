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
import { css } from "lit";

/**
 * Styles of the slot boxes of a binary step, the "data above" chip and the tables strip (RELIX-LANES.md sections 2.4
 * and 7). Tokens only; no inline style attributes anywhere (UI.md section 4). A recipe with no slot step uses none of
 * these classes.
 */
export const slotStyles = css`
  .slots {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .slot-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--space-2) var(--space-3);
  }
  .slot-bar .slot-op {
    flex: 0 1 14rem;
  }
  .order-note {
    font-size: var(--text-xs);
    color: var(--text-muted);
    align-self: center;
  }
  .slot-buttons {
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--space-1);
    margin-inline-start: auto;
  }
  .slot-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }
  .slot-btn svg,
  .pipe-chip svg,
  .table-chip svg {
    width: 1.1em;
    height: 1.1em;
  }
  .slot-btn[aria-disabled="true"] {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .slot-hint {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
  }

  /* A slot box: dashed while it waits for a lane, solid in the accent colour when it takes the data above. */
  .slot {
    border: var(--border-width) dashed var(--border-strong);
    border-radius: var(--radius-m);
    padding: var(--space-2);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    min-width: 0;
  }
  .slot.piped {
    border-style: solid;
    border-color: var(--accent);
    border-width: 2px;
  }
  .slot-title {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
  }
  .slot.piped .slot-name {
    background: var(--accent);
    color: var(--accent-fg);
    padding: 0 var(--space-2);
    border-radius: 999px;
  }
  .slot-pipe-note,
  .slot-sub {
    font-size: var(--text-xs);
    font-weight: var(--weight-normal);
    letter-spacing: 0;
    text-transform: none;
    color: var(--text-muted);
  }
  .slot .lane.nested {
    margin-inline-start: 0;
    margin-block-start: 0;
  }
  .slot.slot-over {
    outline: 3px solid var(--drop);
    outline-offset: 1px;
    border-style: solid;
  }
  :host([dragging]) .slot:not(.piped) {
    border-color: var(--drop);
  }
  @media (forced-colors: active) {
    .slot.slot-over {
      outline-color: Highlight;
    }
  }

  .pipe-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .pipe-chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: var(--hit-min);
    padding: 0 var(--space-3);
    border: 2px solid var(--accent);
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--text);
    font-size: var(--text-sm);
    font-weight: var(--weight-bold);
    cursor: grab;
    touch-action: none;
  }
  .pipe-chip.static {
    cursor: default;
    margin: 0;
    width: fit-content;
  }
  .chip-icon {
    display: inline-flex;
  }

  /* The traffic light on a slot: a mark of its own shape and words, so colour is never the only signal. */
  .slot-msg {
    margin: 0;
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    font-size: var(--text-sm);
    padding: var(--space-1) var(--space-2);
    border-radius: var(--radius-s);
    border-inline-start: 4px solid var(--danger);
    background: var(--danger-soft);
    overflow-wrap: anywhere;
  }
  .slot-msg.converts {
    border-inline-start-color: var(--warn);
    background: var(--warn-soft);
  }
  .slot-msg .mark {
    font-weight: var(--weight-bold);
  }

  .table-select forge-menu svg {
    width: 1.1em;
    height: 1.1em;
  }

  /* The tables strip: input tabs as chips that click or drag into the pipeline. */
  .tables {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1) var(--space-2);
    padding: var(--space-1) var(--space-3);
    border-block-end: var(--border-width) solid var(--border);
  }
  .tables-label {
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    color: var(--text-muted);
  }
  .table-chip {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    cursor: grab;
    touch-action: none;
    overflow-wrap: anywhere;
  }
`;
