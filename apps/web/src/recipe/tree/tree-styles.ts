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
 * Styles of the Tree view (RELIX-LANES.md section 5.2). Tokens only. There are no inline style attributes anywhere
 * (UI.md section 4): the component sets each node's place through the CSSOM, from the layout function.
 */
export const treeStyles = css`
  :host {
    display: block;
  }
  .tree-scroll {
    overflow: auto;
    max-width: 100%;
    padding-block-end: var(--space-2);
  }
  .tree {
    position: relative;
  }
  svg.edges {
    position: absolute;
    inset: 0;
    pointer-events: none;
    overflow: visible;
  }
  svg.edges path {
    fill: none;
    stroke: var(--border-strong);
    stroke-width: 2;
    stroke-linejoin: round;
  }
  svg.edges path.main {
    stroke: var(--accent);
    stroke-width: 5;
  }
  @media (forced-colors: active) {
    svg.edges path {
      stroke: CanvasText;
    }
    svg.edges path.main {
      stroke: Highlight;
    }
  }

  .node {
    position: absolute;
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2);
    background: var(--surface);
    border: var(--border-width) solid var(--border-strong);
    border-radius: var(--radius-m);
    overflow: hidden;
    cursor: pointer;
  }
  .node.main {
    border-inline-start: 4px solid var(--accent);
  }
  .node.selected {
    background: var(--accent-soft);
  }
  .node.disabled .node-head,
  .node.disabled .node-detail {
    opacity: 0.6;
  }
  .node.placeholder {
    border-style: dashed;
    justify-content: center;
    background: var(--surface-2);
  }
  .node-head {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
    min-width: 0;
  }
  .node-num {
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    color: var(--text-muted);
    flex: none;
  }
  .node-title {
    font-weight: var(--weight-bold);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .node-detail,
  .node-note {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .node-columns {
    margin: 0;
    font-size: var(--text-xs);
    color: var(--text-muted);
    overflow: hidden;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }
  .node-columns.stale {
    font-style: italic;
  }
  .node-note.wrap {
    white-space: normal;
  }
  .sockets {
    display: grid;
    grid-template-columns: 1fr 1fr;
    justify-items: center;
  }
  .node button {
    min-height: 1.75rem;
    min-width: 1.75rem;
    padding: 0 var(--space-2);
    font-size: var(--text-xs);
  }
  .node button svg {
    width: 1em;
    height: 1em;
  }
  .socket {
    border-radius: 999px;
    font-weight: var(--weight-bold);
    border: var(--border-width) solid var(--border-strong);
    background: var(--surface);
    color: var(--text);
  }
  .socket.piped {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-fg);
  }
  .socket-label {
    min-height: 1.75rem;
    min-width: 1.75rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: var(--text-xs);
    font-weight: var(--weight-bold);
    color: var(--text-muted);
  }
  .node-actions {
    display: flex;
    gap: var(--space-1);
    flex-wrap: nowrap;
  }
  .node-actions button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    white-space: nowrap;
  }
  .node-actions button[aria-disabled="true"] {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .node-count {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    min-width: 0;
  }
  .node-count .rows {
    font-size: var(--text-xs);
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .empty-tree {
    margin: 0;
    color: var(--text-muted);
  }
`;

/** The Lanes and Tree tabs in the recipe pane's header area (UI-TOOLKIT.md section 4.5). */
export const viewTabStyles = css`
  .view-tabs {
    display: flex;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-3);
    border-bottom: var(--border-width) solid var(--border);
    background: var(--surface-2);
    flex: none;
  }
  .view-tab {
    border: var(--border-width) solid var(--border-strong);
    border-radius: var(--radius-m);
    background: var(--surface);
    color: var(--text);
  }
  .view-tab[aria-selected="true"] {
    background: var(--accent-soft);
    border-color: var(--accent);
    font-weight: var(--weight-bold);
  }
`;
