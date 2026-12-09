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
// <forge-recipe-tree>: the Tree view of the recipe pane (RELIX-LANES.md section 5.2, UI-TOOLKIT.md section 4.6). It draws
// the recipe as a query plan from the pure layout in `layout.ts`. It is read-only in v1 (Q4): there is no drag. Its two
// operations on a slot step, Swap sides and Main line, and the L and R sockets (which swap too) call the same store
// actions as the Lanes cards, so undo and redo are shared. Enter or a click on a node selects the step and asks the
// recipe pane to go back to Lanes (`forge-tree-open`).
//
// For assistive technology it is a `role="tree"` of flat `treeitem`s with `aria-level`, the result at level 1. Roving
// tabindex: the active node is the one tab stop, and its buttons are tab stops only while it is active.
import { LitElement, html, nothing, svg } from "lit";
import type { TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import { repeat } from "lit/directives/repeat.js";
import type { SlotName, Step } from "@forge/recipe";
import { bakeController } from "../../bake/service.js";
import { countStateOf, rowsText as countText } from "../../params/ext-columns.js";
import type { CountState } from "../../params/ext-columns.js";
import { actions, store } from "../../state/app.js";
import { getStep } from "../../state/recipe-ops.js";
import type { StepPath } from "../../state/recipe-ops.js";
import { laneName, mainLineAvailability } from "../../state/slot-ops.js";
import type { SlotOf } from "../../state/slot-normal.js";
import { StoreController } from "../../state/store-controller.js";
import { baseStyles } from "../../styles/shared.js";
import { recipeIcons } from "../icons.js";
import { stepNumber } from "../paths.js";
import { nodeCountOffer } from "./count.js";
import type { NodeCountOffer } from "./count.js";
import { NODE_H, NODE_W, buildPlan, layoutPlan } from "./layout.js";
import { columnsView, knownRows, knownRowsText, nodeColumns } from "./schema-line.js";
import type { Plan, TreeLayout, TreeNode } from "./layout.js";
import { detailText, nodeName, placeholderText, socketLabel } from "./text.js";
import type { NodeFacts } from "./text.js";
import { treeStyles } from "./tree-styles.js";

/** The event that asks the recipe pane to show a step in Lanes. */
export const TREE_OPEN_EVENT = "forge-tree-open";
export interface TreeOpenDetail {
  readonly path: StepPath;
}

const NO_FACTS: NodeFacts = { title: "Step", badge: null };

@customElement("forge-recipe-tree")
export class ForgeRecipeTree extends LitElement {
  static override styles = [baseStyles, treeStyles];

  /** What the pane knows about a step (its name, type and schema). Supplied by the recipe pane, which owns the catalogue. */
  @property({ attribute: false }) facts: (step: Step, path: StepPath) => NodeFacts = () => NO_FACTS;
  /** The catalogue's slot parameter of an op, as the tree actions take it. */
  @property({ attribute: false }) slotOf: SlotOf = () => undefined;

  private readonly recipe = new StoreController(this, store, (s) => s.recipe);
  private readonly selected = new StoreController(this, store, (s) => s.ui.selectedPath);
  // The catalogue and the bake change what a node says (names, types, schemas), so a change re-renders the tree.
  private readonly cat = new StoreController(this, store, (s) => s.catalogue);
  private readonly bake = new StoreController(this, store, (s) => s.bake);

  /** The nodes whose inputs are hidden (the tree pattern's closed items). */
  @state() private closed: ReadonlySet<string> = new Set();
  @state() private active: string | null = null;
  /** The row counts that were asked for (R8, RELIX.md RQ2), by step path. They belong to one bake and go with it. */
  @state() private counts: ReadonlyMap<string, CountState> = new Map();
  private countsOf: unknown;
  private countAbort: AbortController | undefined;

  private planCache: { recipe: unknown; slotOf: SlotOf; cat: unknown; plan: Plan } | null = null;
  private layoutCache: { plan: Plan; closed: ReadonlySet<string>; layout: TreeLayout } | null =
    null;
  private lastSelected: string | null = null;

  // ------------------------------------------------------------------------------------ model

  private plan(): Plan {
    const recipe = this.recipe.value;
    const c = this.planCache;
    if (c !== null && c.recipe === recipe && c.slotOf === this.slotOf && c.cat === this.cat.value) {
      return c.plan;
    }
    const plan = buildPlan(recipe, this.slotOf);
    this.planCache = { recipe, slotOf: this.slotOf, cat: this.cat.value, plan };
    return plan;
  }

  /** The layout of the current plan and closed set. */
  layout(): TreeLayout {
    const plan = this.plan();
    // Forget closed ids that are no longer in the plan, so an edit cannot leave a stale one behind.
    let closed = this.closed;
    if ([...closed].some((id) => !plan.nodes.has(id))) {
      closed = new Set([...closed].filter((id) => plan.nodes.has(id)));
    }
    const c = this.layoutCache;
    if (c !== null && c.plan === plan && c.closed === closed) return c.layout;
    const layout = layoutPlan(plan, closed);
    this.layoutCache = { plan, closed, layout };
    return layout;
  }

  /** The id of the tab stop: the active node if it is still shown, else the selected step's node, else the root. */
  private activeId(layout: TreeLayout): string | null {
    const has = (id: string | null): id is string =>
      id !== null && layout.nodes.some((n) => n.id === id);
    if (has(this.active)) return this.active;
    const sel = this.selected.value;
    if (has(sel)) return sel;
    return layout.nodes[0]?.id ?? null;
  }

  // ------------------------------------------------------------------------------ lifecycle

  override disconnectedCallback(): void {
    this.dropCounts();
    super.disconnectedCallback();
  }

  protected override willUpdate(): void {
    if (this.countsOf !== this.bake.value.result) {
      this.countsOf = this.bake.value.result;
      this.dropCounts();
    }
    // A selection made elsewhere (Lanes, a bake error) moves the tab stop to that step.
    const sel = this.selected.value;
    if (sel !== this.lastSelected) {
      this.lastSelected = sel;
      if (sel !== null && this.plan().nodes.has(sel)) this.active = sel;
    }
  }

  protected override updated(): void {
    // Places are set through the CSSOM: the production CSP forbids style attributes (UI.md section 4).
    const layout = this.layout();
    const tree = this.renderRoot.querySelector<HTMLElement>(".tree");
    if (tree === null) return;
    tree.style.width = `${String(layout.width)}px`;
    tree.style.height = `${String(layout.height)}px`;
    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const el of tree.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
      const t = byId.get(el.dataset["id"] ?? "");
      if (t === undefined) continue;
      el.style.left = `${String(t.x)}px`;
      el.style.top = `${String(t.y)}px`;
      el.style.width = `${String(NODE_W)}px`;
      el.style.height = `${String(NODE_H)}px`;
    }
  }

  /** Move focus to the active node (the pane's "go to the recipe" shortcut). */
  focusPrimary(): void {
    this.renderRoot.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus();
  }

  // ---------------------------------------------------------------------------------- focus

  private itemEl(id: string): HTMLElement | null {
    for (const el of this.renderRoot.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
      if (el.dataset["id"] === id) return el;
    }
    return null;
  }

  private focusNode(id: string): void {
    this.active = id;
    void this.updateComplete.then(() => {
      const el = this.itemEl(id);
      el?.focus();
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  }

  private onFocusIn(t: TreeNode): void {
    if (this.active !== t.id) this.active = t.id;
    // Focus selects, as it does on a Lanes card, so the selected step carries across views.
    if (t.node.kind === "step" && store.get().ui.selectedPath !== t.node.path) {
      actions.selectStep(t.node.path);
    }
  }

  private setClosed(id: string, close: boolean): void {
    const next = new Set(this.closed);
    if (close) next.add(id);
    else next.delete(id);
    this.closed = next;
  }

  // ---------------------------------------------------------------------------------- events

  private open(t: TreeNode): void {
    // A placeholder opens the step that owns it, where the table menu is.
    this.dispatchEvent(
      new CustomEvent<TreeOpenDetail>(TREE_OPEN_EVENT, {
        detail: { path: t.node.path },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private onKey(e: KeyboardEvent, t: TreeNode): void {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const nodes = this.layout().nodes;
    const at = nodes.indexOf(t);
    let to: TreeNode | undefined;
    switch (e.key) {
      case "Enter":
        e.preventDefault();
        this.open(t);
        return;
      case "ArrowDown":
        to = nodes[at + 1];
        break;
      case "ArrowUp":
        to = nodes[at - 1];
        break;
      case "Home":
        to = nodes[0];
        break;
      case "End":
        to = nodes[nodes.length - 1];
        break;
      case "ArrowRight":
        if (t.expandable && !t.expanded) {
          e.preventDefault();
          this.setClosed(t.id, false);
          return;
        }
        to = nodes.find((n) => n.id === t.children[0]);
        break;
      case "ArrowLeft":
        if (t.expandable && t.expanded) {
          e.preventDefault();
          this.setClosed(t.id, true);
          return;
        }
        to = nodes.find((n) => n.id === t.parent);
        break;
      default:
        return;
    }
    e.preventDefault();
    if (to !== undefined) this.focusNode(to.id);
  }

  private onClick(e: Event, t: TreeNode): void {
    // A button inside the node does its own thing.
    if (e.composedPath().some((n) => n instanceof HTMLButtonElement)) return;
    this.open(t);
  }

  /** Stops the count in progress and forgets the counts: they were of a bake that is gone. */
  private dropCounts(): void {
    this.countAbort?.abort();
    this.countAbort = undefined;
    if (this.counts.size > 0) this.counts = new Map();
  }

  /** Asks for the rows of a step: on a click only, never on a bake, and it can be cancelled. */
  private async countRows(offer: NodeCountOffer): Promise<void> {
    this.countAbort?.abort();
    const abort = new AbortController();
    this.countAbort = abort;
    const set = (state: CountState): void => {
      this.counts = new Map(this.counts).set(offer.path, state);
    };
    set({ phase: "counting" });
    const controller = bakeController();
    const answer =
      controller === null || controller === undefined
        ? ({ status: "unavailable", reason: "no-baker" } as const)
        : await controller.extCount({ kind: offer.kind, path: offer.path }, abort.signal);
    if (this.countAbort !== abort) return;
    this.countAbort = undefined;
    set(abort.signal.aborted ? { phase: "idle" } : countStateOf(answer));
  }

  private cancelCount(offer: NodeCountOffer): void {
    this.countAbort?.abort();
    this.countAbort = undefined;
    this.counts = new Map(this.counts).set(offer.path, { phase: "idle" });
  }

  private swap(path: StepPath): void {
    // The node keeps its id, so the button that was pressed stays where it is and keeps the focus.
    actions.swapSides(path);
  }

  private mainLine(path: StepPath): void {
    const result = actions.makeMainLine(path);
    if (!result.ok || result.path === undefined) return;
    // The join moved to the end of the new main line: put the focus on its node.
    this.focusNode(result.path);
  }

  // ----------------------------------------------------------------------------------- render

  private factsOf(t: TreeNode): NodeFacts {
    const path = t.node.path;
    const step = getStep(this.recipe.value, path);
    if (step === undefined) return NO_FACTS;
    const bake = this.bake.value;
    const counted = this.counts.get(path);
    const known = bake.stale ? null : knownRows(bake.result, path, t.parent === null);
    return {
      ...this.facts(step, path),
      rows: counted?.phase === "done" ? counted.rows : known,
    };
  }

  /** The columns line of a node: none for a comment or a disabled step, which leave nothing. */
  private columnsOf(t: TreeNode) {
    const step = t.node.step;
    if (step === undefined || step.kind === "comment" || step.disabled === true) return null;
    const bake = this.bake.value;
    return columnsView(nodeColumns(bake.result, bake.stale, t.node.path));
  }

  /** The columns line: the names (cut, "+N more"), or why they are not known. The full text is its title. */
  private renderColumns(t: TreeNode) {
    const view = this.columnsOf(t);
    if (view === null) return nothing;
    return html`<p
      class=${classMap({ "node-columns": true, stale: view.stale })}
      data-line="columns"
      title=${view.full}
    >
      ${view.text}
    </p>`;
  }

  /** The Count rows button and what it says (R8). Only on a node whose step left a lazy query in the last bake. */
  private renderCount(t: TreeNode, active: boolean) {
    const bake = this.bake.value;
    const known = knownRows(bake.result, t.node.path, t.parent === null);
    if (known !== null) {
      const text = knownRowsText(known, bake.stale);
      return html`<div class="node-count">
        <span class="rows" data-line="rows" title=${text}>${text}</span>
      </div>`;
    }
    const offer = nodeCountOffer(bake.result, bake.stale, t.node.path);
    if (offer === null) return nothing;
    const state: CountState = this.counts.get(offer.path) ?? { phase: "idle" };
    return html`<div class="node-count">
      <button
        type="button"
        class="ghost"
        data-action=${state.phase === "counting" ? "cancel-count" : "count"}
        tabindex=${active ? "0" : "-1"}
        @click=${() =>
          state.phase === "counting" ? this.cancelCount(offer) : void this.countRows(offer)}
      >
        ${state.phase === "counting" ? "Cancel count" : "Count rows"}
      </button>
      <span class="rows" data-line="rows" role="status" aria-live="polite" title=${countText(state)}
        >${countText(state)}</span
      >
    </div>`;
  }

  private renderSockets(t: TreeNode, active: boolean, binary: boolean) {
    const step = t.node.step;
    if (step === undefined || step.kind !== "op") return nothing;
    const slots =
      t.node.family === "right" ? (["left", "right"] as const) : (["base", "step"] as const);
    return html`<div class="sockets">
      ${slots.map((slot: SlotName) => {
        const piped = t.node.pipe === slot;
        const text = slot === "left" ? "L" : slot === "right" ? "R" : slot === "base" ? "B" : "S";
        if (!binary) {
          return html`<span class="socket-label" aria-hidden="true">${text}</span>`;
        }
        const holds = `holds ${laneName(step[slot])}`;
        return html`<button
          type="button"
          class=${classMap({ socket: true, piped })}
          data-action="socket"
          data-slot=${slot}
          tabindex=${active ? "0" : "-1"}
          aria-label=${socketLabel(slot, piped, holds)}
          title=${socketLabel(slot, piped, holds)}
          @click=${() => this.swap(t.node.path)}
        >
          ${text}
        </button>`;
      })}
    </div>`;
  }

  private renderActions(t: TreeNode, active: boolean) {
    const path = t.node.path;
    const avail = mainLineAvailability(this.recipe.value, path, { slotOf: this.slotOf });
    return html`<div class="node-actions">
      <button
        type="button"
        class="ghost"
        data-action="swap"
        tabindex=${active ? "0" : "-1"}
        title="Swap sides: the left and right sides trade places"
        @click=${() => this.swap(path)}
      >
        ${recipeIcons.swap} Swap
      </button>
      <button
        type="button"
        class="ghost"
        data-action="main-line"
        tabindex=${active ? "0" : "-1"}
        aria-disabled=${avail.available ? nothing : "true"}
        title=${
          avail.available
            ? "Main line: draw the other side as the line down the middle. The result does not change."
            : `Main line: ${avail.reason}`
        }
        @click=${() => this.mainLine(path)}
      >
        ${recipeIcons.mainLine} Main line
      </button>
    </div>`;
  }

  private renderNode(t: TreeNode, activeId: string | null, selected: string | null) {
    const node = t.node;
    const active = t.id === activeId;
    const facts = this.factsOf(t);
    const placeholder = node.kind === "placeholder";
    const binary = node.family === "right";
    const slotStep = node.family !== undefined;
    const detail = detailText(facts);
    const classes = {
      node: true,
      main: node.main && !placeholder,
      selected: !placeholder && selected === node.path,
      placeholder,
      disabled: facts.disabled === true,
    };
    return html`<div
      class=${classMap(classes)}
      role="treeitem"
      data-id=${t.id}
      data-path=${node.path}
      data-kind=${node.kind}
      aria-level=${String(t.level)}
      aria-posinset=${String(t.posInSet)}
      aria-setsize=${String(t.setSize)}
      aria-expanded=${t.expandable ? String(t.expanded) : nothing}
      aria-selected=${placeholder ? nothing : String(selected === node.path)}
      aria-label=${nodeName(t, facts)}
      aria-description=${this.columnsOf(t)?.full ?? nothing}
      tabindex=${active ? "0" : "-1"}
      @keydown=${(e: KeyboardEvent) => this.onKey(e, t)}
      @focusin=${() => this.onFocusIn(t)}
      @click=${(e: Event) => this.onClick(e, t)}
    >
      ${slotStep ? this.renderSockets(t, active, binary) : nothing}
      ${
        placeholder
          ? html`<p class="node-note wrap">${placeholderText(node.slot as SlotName)}</p>`
          : html`<div class="node-head">
                <span class="node-num" aria-hidden="true">${stepNumber(node.path)}</span>
                <span class="node-title" title=${facts.title}>${facts.title}</span>
              </div>
              ${detail !== "" ? html`<p class="node-detail">${detail}</p>` : nothing}
              ${this.renderColumns(t)}
              ${
                node.inside > 0
                  ? html`<p class="node-note">
                      ${String(node.inside)} ${node.inside === 1 ? "step" : "steps"} inside, shown
                      in Lanes
                    </p>`
                  : nothing
              }
              ${
                t.expandable && !t.expanded
                  ? html`<p class="node-note">${String(t.hidden)} hidden</p>`
                  : nothing
              }
              ${binary ? this.renderActions(t, active) : nothing} ${this.renderCount(t, active)}`
      }
    </div>`;
  }

  protected override render(): TemplateResult {
    const layout = this.layout();
    if (layout.nodes.length === 0) {
      return html`<p class="empty-tree">
        <strong>This pipeline has no steps yet.</strong> The Tree shows the plan of the pipeline
        once it has steps.
      </p>`;
    }
    void this.bake.value; // a new bake changes the types and schemas the nodes show
    const activeId = this.activeId(layout);
    const selected = this.selected.value;
    return html`<div class="tree-scroll">
      <div class="tree" role="tree" aria-label="Pipeline plan">
        <svg
          class="edges"
          aria-hidden="true"
          focusable="false"
          width=${String(layout.width)}
          height=${String(layout.height)}
        >
          ${layout.edges.map(
            (e) =>
              svg`<path class=${e.main ? "main" : "thin"} d=${e.d} data-from=${e.from} data-to=${e.to}></path>`,
          )}
        </svg>
        ${repeat(
          layout.nodes,
          (t) => t.id,
          (t) => this.renderNode(t, activeId, selected),
        )}
      </div>
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-recipe-tree": ForgeRecipeTree;
  }
}
