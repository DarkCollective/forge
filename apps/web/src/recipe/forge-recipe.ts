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
// The recipe pane (UI.md WP 3.3): the recipe as a vertical pipeline of step cards with nested blocks.
//
// Keyboard (also listed in the pane's tooltips and announced when a step is lifted):
//   Up / Down, Home / End   on a card: move focus to the previous / next / first / last card
//   Left / Right            on a card: collapse / expand a block
//   Alt+Up / Alt+Down       on a card or its buttons: move the step among its siblings
//   Left / Right, Home/End  in a card's button row: move between its buttons (one Tab stop per card)
//   Space or Enter          on the "Move" button: lift the step; then Up / Down move it among its
//                           siblings (and between the Then and Else lanes), Right moves it into the
//                           block above, Left out of its block, Space or Enter drops, Escape cancels
//   Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z (or Ctrl+Y)   undo / redo, when focus is not in a text field
import { LitElement, html, nothing } from "lit";
import type { TemplateResult } from "lit";
import { customElement, state } from "lit/decorators.js";
import { classMap } from "lit/directives/class-map.js";
import type { Catalogue } from "@forge/ops";
import type { BakeResult, StepReport } from "@forge/worker";
import type {
  Encoded,
  IfStep,
  OpStep,
  Recipe,
  RecipeIssue,
  RegisterStep,
  SlotName,
  Step,
} from "@forge/recipe";
import { describeIssue } from "../params/issues.js";
import { bakeErrorText } from "../bake/format.js";
import { actions, store } from "../state/app.js";
import "../welcome/forge-welcome.js";
import {
  beginPointerDrag,
  canDropOn,
  canDropOnSlot,
  onDragChange,
  registerDropTarget,
} from "../state/dnd.js";
import type { DragPayload } from "../state/dnd.js";
import type { RecipeView } from "../state/types.js";
import { familyOf } from "../state/slot-normal.js";
import type { SlotFamilyKey } from "../state/slot-normal.js";
import {
  describeSlotOp,
  mainLineAvailability,
  moveAnnouncement,
  operatorChangeText,
  slotOfList,
} from "../state/slot-ops.js";
import {
  BAD_POSITION_TEXT,
  childLists,
  childPath,
  getList,
  getStep,
  isWithin,
  splitStepPath,
} from "../state/recipe-ops.js";
import type { ListPath, StepPath } from "../state/recipe-ops.js";
import { StoreController } from "../state/store-controller.js";
import { baseStyles, paneStyles } from "../styles/shared.js";
import { icons } from "../styles/icons.js";
import "../shell/forge-menu.js";
import type { MenuItem } from "../shell/forge-menu.js";
import { BLOCK_KINDS, BLOCK_LABELS, defaultBlock } from "./defaults.js";
import type { BlockKind } from "./defaults.js";
import { escapeText, toggleFlag, unescapeText, usesEscapes } from "./fields.js";
import { recipeIcons } from "./icons.js";
import { fieldIssues, issueCounts, stepLevelIssues } from "./issues.js";
import { extShape } from "../io/viewers.js";
import { extKindOf, inputMark, lastActive, needOf, opOutputType, outputBadge } from "../ops/fit.js";
import { textViewPacks } from "../packs/text-views.js";
import { importerPacks } from "../packs/importers.js";
import { changedKeys, optionPacks, optionsButtonName } from "../packs/option-view.js";
import { PACKS } from "../packs/registry.generated.js";
import "./forge-pipeline-options.js";
import { openTextView } from "./forge-fl-dialog.js";
import { openImport } from "./forge-import-dialog.js";
import { blockedByPosition, moveTarget } from "./move.js";
import type { MoveKey } from "./move.js";
import { ownerOfList, pathAfterMove, stepNumber } from "./paths.js";
import { recipeStyles } from "./recipe-styles.js";
import {
  blockPlacement,
  referenceCount,
  registerNameProblem,
  renameRegister,
  setKeep,
} from "./registers.js";
import {
  conversionsOf,
  dataAboveAt,
  laneEndMessage,
  laneEndType,
  orderNote,
  pipedSlotMessage,
  recipeUsesSlots,
  slotFamilyOfOp,
  slotNeed,
  slotRegionLabel,
  slotTitle,
  slotViews,
  tableStep,
  typeBadge,
} from "./slots.js";
import type { SlotMessage } from "./slots.js";
import { slotStyles } from "./slot-styles.js";
import "./tree/forge-recipe-tree.js";
import type { ForgeRecipeTree, TreeOpenDetail } from "./tree/forge-recipe-tree.js";
import { openText } from "./tree/text.js";
import type { NodeFacts } from "./tree/text.js";
import { viewTabStyles } from "./tree/tree-styles.js";

type CatalogueOp = Catalogue["ops"][number];

const ENCODINGS: readonly (readonly [string, string])[] = [
  ["utf8", "Text (UTF-8)"],
  ["hex", "Hex"],
  ["latin1", "Latin-1"],
  ["base64", "Base64"],
];

const KIND_TITLES: Readonly<Record<string, string>> = {
  fork: "Fork",
  subsection: "Subsection",
  if: "If",
  repeat: "Repeat",
  register: "Variable",
  return: "Return",
  comment: "Comment",
};

const DEBOUNCE_MS = 300;

interface Chip {
  readonly text: string;
  readonly tone: string;
}

interface Lift {
  readonly origin: StepPath;
  path: StepPath;
  moves: number;
}

function isTextField(e: Event): boolean {
  const first = e.composedPath()[0];
  if (!(first instanceof HTMLElement)) return false;
  const tag = first.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || first.isContentEditable;
}

const idOf = (path: string, field: string): string => `f${path.replace(/\//g, "-")}-${field}`;

@customElement("forge-recipe")
export class ForgeRecipe extends LitElement {
  static override styles = [baseStyles, paneStyles, recipeStyles, slotStyles, viewTabStyles];

  private readonly recipe = new StoreController(this, store, (s) => s.recipe);
  private readonly issues = new StoreController(this, store, (s) => s.issues);
  private readonly cat = new StoreController(this, store, (s) => s.catalogue);
  private readonly bake = new StoreController(this, store, (s) => s.bake);
  private readonly selected = new StoreController(this, store, (s) => s.ui.selectedPath);
  private readonly view = new StoreController(this, store, (s) => s.ui.recipeView);
  /** Nothing has been typed or opened: with no steps either, the pane shows the welcome. */
  private readonly noInput = new StoreController(this, store, (s) =>
    s.inputs.every((t) => t.bytes.length === 0),
  );
  private readonly compact = new StoreController(this, store, (s) => s.ui.compact);
  private readonly packIndex = new StoreController(this, store, (s) => s.packs.index);
  private readonly enabledPacks = new StoreController(this, store, (s) => s.packs.enabled);
  /** The pack whose options strip is open. View state only: it is not part of the pipeline. */
  @state() private openOptions: string | null = null;
  private readonly canUndo = new StoreController(this, store, (s) => s.history.past.length > 0);
  private readonly canRedo = new StoreController(this, store, (s) => s.history.future.length > 0);

  @state() private collapsed: ReadonlySet<string> = new Set();
  @state() private noteOpen: ReadonlySet<string> = new Set();
  @state() private lifted: Lift | null = null;
  @state() private drop: { listPath: ListPath; gap: number } | null = null;
  @state() private dragging: DragPayload | null = null;
  /** The slot box under a drag, "<step path>|<slot>". */
  @state() private slotOver: string | null = null;

  private readonly targets = new Map<Element, () => void>();
  private readonly drafts = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private offDrag: (() => void) | undefined;
  private refocusing = false;
  private lastSelected: string | null = null;
  private timingCache: { result: BakeResult | null; map: Map<string, StepReport> } = {
    result: null,
    map: new Map(),
  };
  private opCache: { catalogue: Catalogue | null; map: Map<string, CatalogueOp> } = {
    catalogue: null,
    map: new Map(),
  };

  // --------------------------------------------------------------------------------- lifecycle

  override connectedCallback(): void {
    super.connectedCallback();
    this.offDrag = onDragChange((payload) => {
      this.dragging = payload;
      if (payload === null) this.drop = null;
    });
    if (this.hasUpdated) this.syncTargets();
  }

  override disconnectedCallback(): void {
    this.offDrag?.();
    for (const off of this.targets.values()) off();
    this.targets.clear();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    super.disconnectedCallback();
  }

  /** Move focus to the selected card (or the first one), or the pane title when the recipe is empty. */
  focusPrimary(): void {
    if (this.showsTree()) {
      this.renderRoot.querySelector<ForgeRecipeTree>("forge-recipe-tree")?.focusPrimary();
      return;
    }
    const sel = this.selected.value;
    const card =
      (sel !== null ? this.cardEl(sel) : null) ??
      this.renderRoot.querySelector<HTMLElement>(".card");
    if (card !== null) card.focus();
    else this.renderRoot.querySelector<HTMLElement>("h2")?.focus();
  }

  protected override willUpdate(): void {
    // A selection made elsewhere (a bake error, a breakpoint) must be visible: open its ancestors.
    const sel = this.selected.value;
    if (sel !== null && sel !== this.lastSelected && this.collapsed.size > 0) {
      const keep = [...this.collapsed].filter((c) => c === sel || !isWithin(sel, c));
      if (keep.length !== this.collapsed.size) this.collapsed = new Set(keep);
    }
  }

  protected override updated(): void {
    this.syncTargets();
    const sel = this.selected.value;
    if (sel !== this.lastSelected) {
      this.lastSelected = sel;
      const card = sel === null ? null : this.cardEl(sel);
      // A selection made by working inside the card (a click on one of its buttons) must not move the page under the
      // pointer: the mouse would go up over something else, and the click would be lost. Only a selection made
      // elsewhere (a bake error, a breakpoint, the Tree) scrolls to the card.
      const active = (this.renderRoot as ShadowRoot).activeElement;
      if (card !== null && !(active !== null && card.contains(active))) {
        card.scrollIntoView({ block: "nearest" });
      }
    }
  }

  // ------------------------------------------------------------------------------------ views

  /** The Tree is shown when it is chosen and the layout is not compact: the compact layout is Lanes only (RELIX-LANES.md section 5.1). */
  private showsTree(): boolean {
    return this.view.value === "tree" && !this.compact.value;
  }

  private setView(view: RecipeView, focus = false): void {
    actions.setRecipeView(view);
    if (focus) {
      void this.updateComplete.then(() =>
        this.renderRoot.querySelector<HTMLElement>(`#view-tab-${view}`)?.focus(),
      );
    }
  }

  private onViewKey(e: KeyboardEvent): void {
    const views: RecipeView[] = ["lanes", "tree"];
    const i = views.indexOf(this.view.value);
    const next =
      e.key === "ArrowRight"
        ? (i + 1) % views.length
        : e.key === "ArrowLeft"
          ? (i - 1 + views.length) % views.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? views.length - 1
              : -1;
    if (next < 0) return;
    e.preventDefault();
    this.setView(views[next] as RecipeView, true);
  }

  /**
   * What the Tree shows of a step: its name, the type it leaves and, from the last bake, the schema (`StepReport.out`).
   * R8 adds a row count per step: it goes in `rows` here, and the Tree shows it on the detail line (it shows nothing while
   * `rows` is null).
   */
  private readonly treeFacts = (step: Step, path: StepPath): NodeFacts => {
    const out = this.bake.value.stale ? undefined : this.timings().get(path)?.out;
    const info = step.kind === "op" ? this.opInfo(step.op) : undefined;
    return {
      title: this.titleOf(step).name,
      badge: info === undefined ? null : typeBadge(opOutputType(info), out),
      columns: out?.schema?.length,
      columnsCut: out?.schemaTruncated === true,
      rows: null,
      disabled: step.kind !== "comment" && step.disabled === true,
    };
  };

  /** Enter or a click on a Tree node: select the step, go back to Lanes, and put the focus on its card. */
  private readonly onTreeOpen = (e: CustomEvent<TreeOpenDetail>): void => {
    const path = e.detail.path;
    const step = getStep(store.get().recipe, path);
    actions.selectStep(path);
    actions.setRecipeView("lanes");
    if (step !== undefined) actions.announce(openText(path, this.titleOf(step).name));
    void this.focusCard(path);
  };

  private renderViewTabs() {
    const view = this.view.value;
    return html`<div
      class="view-tabs"
      role="tablist"
      aria-label="Pipeline view"
      @keydown=${this.onViewKey}
    >
      ${(["lanes", "tree"] as const).map(
        (v) =>
          html`<button
            type="button"
            role="tab"
            id=${`view-tab-${v}`}
            class="view-tab"
            aria-selected=${String(view === v)}
            aria-controls="recipe-view"
            tabindex=${view === v ? "0" : "-1"}
            @click=${() => this.setView(v)}
          >
            ${v === "lanes" ? "Lanes" : "Tree"}
          </button>`,
      )}
    </div>`;
  }

  // ------------------------------------------------------------------------------- data helpers

  private catalogue(): Catalogue | null {
    const c = this.cat.value;
    return c.status === "ready" ? c.catalogue : null;
  }

  private opInfo(qname: string): CatalogueOp | undefined {
    const catalogue = this.catalogue();
    if (catalogue === null) return undefined;
    if (this.opCache.catalogue !== catalogue) {
      const map = new Map<string, CatalogueOp>();
      for (const op of catalogue.ops) for (const a of op.aliases) map.set(a, op);
      for (const op of catalogue.ops) map.set(op.qname, op);
      this.opCache = { catalogue, map };
    }
    return this.opCache.map.get(qname);
  }

  private timings(): Map<string, StepReport> {
    const result = this.bake.value.result;
    if (this.timingCache.result !== result) {
      const map = new Map<string, StepReport>();
      for (const s of result?.steps ?? []) map.set(s.path, s);
      this.timingCache = { result, map };
    }
    return this.timingCache.map;
  }

  private titleOf(step: Step): { name: string; vocab: string | null } {
    if (step.kind === "op") {
      const info = this.opInfo(step.op);
      return { name: info?.name ?? step.op, vocab: info?.vocab ?? null };
    }
    if (step.kind === "register") {
      const word = KIND_TITLES["register"] as string;
      return {
        name: typeof step.name === "string" && step.name !== "" ? `${word} ${step.name}` : word,
        vocab: null,
      };
    }
    if (step.kind === "return") return { name: "Return", vocab: "stop here and output" };
    return { name: KIND_TITLES[step.kind] ?? step.kind, vocab: null };
  }

  private cardEl(path: StepPath): HTMLElement | null {
    for (const el of this.renderRoot.querySelectorAll<HTMLElement>(".card")) {
      if (el.dataset["path"] === path) return el;
    }
    return null;
  }

  /** The slot family of an op step: from the catalogue when it knows the op, else from the slot keys it carries. */
  private readonly slotOf = (op: string): SlotFamilyKey | undefined =>
    slotFamilyOfOp(this.opInfo(op));

  private familyOfStep(step: Step): SlotFamilyKey | undefined {
    return step.kind === "op" ? familyOf(step, this.slotOf) : undefined;
  }

  /** Human description of where a step sits, for announcements. */
  private locate(path: StepPath): string {
    const recipe = store.get().recipe;
    const { listPath, index } = splitStepPath(path);
    // A slot lane names the slot: "Step 1 of 2 in the right side of Join" (RELIX-LANES.md section 7).
    if (slotOfList(listPath) !== null) return moveAnnouncement(recipe, path);
    const count = getList(recipe, listPath).length;
    const owner = ownerOfList(listPath);
    let where = `Step ${index + 1} of ${count}`;
    if (owner !== null) {
      const parent = getStep(recipe, owner);
      const lane = listPath.endsWith("/then") ? " then" : listPath.endsWith("/else") ? " else" : "";
      if (parent !== undefined) {
        where += ` in ${this.titleOf(parent).name} ${stepNumber(owner)}${lane}`;
      }
    }
    return where;
  }

  private label(path: StepPath): string {
    const step = getStep(store.get().recipe, path);
    return step === undefined ? "step" : `step ${stepNumber(path)}, ${this.titleOf(step).name}`;
  }

  // ---------------------------------------------------------------------------------- focusing

  private async focusCard(path: StepPath, action?: string): Promise<void> {
    this.refocusing = true;
    try {
      await this.updateComplete;
      const card = this.cardEl(path);
      const button =
        action === undefined
          ? null
          : card?.querySelector<HTMLElement>(`:scope > .toolbar [data-action="${action}"]`);
      (button ?? card)?.focus();
    } finally {
      this.refocusing = false;
    }
  }

  /** After a deletion: the step now at the same place, else the one before, else its owner, else the pane. */
  private async focusAfterRemoval(listPath: ListPath, index: number): Promise<void> {
    await this.updateComplete;
    const owner = ownerOfList(listPath);
    const candidates = [
      childPath(listPath, index),
      index > 0 ? childPath(listPath, index - 1) : "",
    ];
    if (owner !== null) candidates.push(owner);
    for (const c of candidates) {
      const el = c === "" ? null : this.cardEl(c);
      if (el !== null) {
        el.focus();
        return;
      }
    }
    this.renderRoot.querySelector<HTMLElement>(".pane-head button, h2")?.focus();
  }

  // ----------------------------------------------------------------------------------- actions

  private select(path: StepPath): void {
    if (store.get().ui.selectedPath !== path) actions.selectStep(path);
  }

  private toggleIn(set: ReadonlySet<string>, key: string): Set<string> {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  }

  private toggleFlagOf(path: StepPath, key: "disabled" | "breakpoint", label: string): void {
    const step = getStep(store.get().recipe, path);
    if (step === undefined || step.kind === "comment") return;
    const on = step[key] !== true;
    actions.patchStep(path, { [key]: on ? true : undefined });
    actions.announce(`${label} ${on ? "on" : "off"} for ${this.label(path)}`);
  }

  private duplicate(path: StepPath): void {
    actions.duplicateStep(path);
    const { listPath, index } = splitStepPath(path);
    const copy = childPath(listPath, index + 1);
    actions.announce(`Duplicated ${this.label(path)}. ${this.locate(copy)}`);
    this.select(copy);
    void this.focusCard(copy, "duplicate");
  }

  private deleteStep(path: StepPath): void {
    const what = this.label(path);
    const { listPath, index } = splitStepPath(path);
    actions.removeStep(path);
    const sel = store.get().ui.selectedPath;
    if (sel !== null && isWithin(sel, path)) actions.selectStep(null);
    actions.announce(`Deleted ${what}`);
    void this.focusAfterRemoval(listPath, index);
  }

  /** Move by key; returns the new path, or null when nothing moved. */
  private move(path: StepPath, key: MoveKey): StepPath | null {
    const target = moveTarget(store.get().recipe, path, key);
    if (target === null) return null;
    const next = pathAfterMove(path, target.listPath, target.gap);
    actions.moveStep(path, target.listPath, target.gap);
    return next;
  }

  private moveButton(path: StepPath, key: MoveKey): void {
    const next = this.move(path, key);
    if (next === null) {
      actions.announce(
        blockedByPosition(store.get().recipe, path, key)
          ? `${this.label(path)} cannot move there. ${BAD_POSITION_TEXT}`
          : `${this.label(path)} cannot move ${key === "in" ? "into a block" : key}`,
      );
      return;
    }
    this.select(next);
    actions.announce(`Moved ${this.label(next)}. ${this.locate(next)}`);
    void this.focusCard(next, key);
  }

  private addBlock(kind: BlockKind): void {
    const recipe = store.get().recipe;
    const sel = store.get().ui.selectedPath;
    const step = defaultBlock(kind, recipe);
    // A Return is only valid at the top or in If branches: when the selection sits elsewhere, it goes after
    // the block that holds the selection (and the announcement says where it landed).
    const { listPath, index } = blockPlacement(recipe, sel, step);
    const path = actions.insertStep(listPath, index, step);
    actions.selectStep(path);
    actions.announce(`Added ${BLOCK_LABELS[kind]}. ${this.locate(path)}`);
    void this.focusCard(path);
  }

  private closeOptions(pack: string): void {
    this.openOptions = null;
    this.renderRoot.querySelector<HTMLButtonElement>(`button[data-options="${pack}"]`)?.focus();
  }

  private clear(): void {
    const recipe = store.get().recipe;
    if (recipe.steps.length === 0) return;
    actions.setRecipe({ ...recipe, steps: [] } as Recipe);
    actions.selectStep(null);
    actions.announce("Pipeline cleared. Undo with Control Z.");
  }

  private undo(): void {
    actions.undo();
    actions.announce("Undone");
  }

  private redo(): void {
    actions.redo();
    actions.announce("Redone");
  }

  // ------------------------------------------------------------------ keyboard lift and move

  private lift(path: StepPath): void {
    this.lifted = { origin: path, path, moves: 0 };
    this.select(path);
    actions.announce(
      `Lifted ${this.label(path)}. ${this.locate(path)}. Use Up and Down to move, Right to move into the block above, Left to move out, Enter to drop, Escape to cancel.`,
    );
  }

  private endLift(cancel: boolean, announce = true): void {
    const lift = this.lifted;
    if (lift === null) return;
    this.lifted = null;
    if (cancel) {
      for (let i = 0; i < lift.moves; i += 1) actions.undo();
      this.select(lift.origin);
      if (announce) actions.announce(`Move cancelled. ${this.locate(lift.origin)}`);
      void this.focusCard(lift.origin, "handle");
    } else if (announce) {
      actions.announce(`Dropped ${this.label(lift.path)}. ${this.locate(lift.path)}`);
    }
  }

  private onHandleKey(e: KeyboardEvent, path: StepPath): void {
    const lift = this.lifted;
    if (lift === null) {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        this.lift(path);
      }
      return;
    }
    const keys: Record<string, MoveKey> = {
      ArrowUp: "up",
      ArrowDown: "down",
      ArrowRight: "in",
      ArrowLeft: "out",
    };
    const key = keys[e.key];
    if (key !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      const next = this.move(lift.path, key);
      if (next === null) {
        const why = blockedByPosition(store.get().recipe, lift.path, key)
          ? `${BAD_POSITION_TEXT} `
          : "";
        actions.announce(
          `Cannot move ${key === "in" ? "into a block" : key === "out" ? "out of this block" : key} here. ${why}${this.locate(lift.path)}`,
        );
        return;
      }
      lift.path = next;
      lift.moves += 1;
      this.requestUpdate();
      this.select(next);
      actions.announce(this.locate(next));
      void this.focusCard(next, "handle");
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      this.endLift(false);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.endLift(true);
    }
  }

  private onHandleBlur(): void {
    if (this.lifted !== null && !this.refocusing) this.endLift(false);
  }

  // --------------------------------------------------------------------- generic key handling

  private onPaneKey(e: KeyboardEvent): void {
    if (!isTextField(e)) this.onHistoryKey(e);
  }

  /** Undo and redo keys. The options strip has no text field, so its selects and check boxes use this directly. */
  private onHistoryKey(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        if (e.shiftKey) this.redo();
        else this.undo();
      } else if (k === "y") {
        e.preventDefault();
        this.redo();
      }
    }
  }

  private cardOf(e: Event): HTMLElement | null {
    for (const n of e.composedPath()) {
      if (n instanceof HTMLElement && n.classList.contains("card")) return n;
    }
    return null;
  }

  private onCardKey(e: KeyboardEvent): void {
    if (this.cardOf(e) !== e.currentTarget || isTextField(e)) return;
    const card = e.currentTarget as HTMLElement;
    const path = card.dataset["path"] as string;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (this.lifted !== null) return;
      e.preventDefault();
      this.moveButton(path, e.key === "ArrowUp" ? "up" : "down");
      return;
    }
    if (e.target !== card || e.altKey || e.ctrlKey || e.metaKey) return;
    const cards = [...this.renderRoot.querySelectorAll<HTMLElement>(".card")];
    const i = cards.indexOf(card);
    let to: HTMLElement | undefined;
    switch (e.key) {
      case "ArrowDown":
        to = cards[i + 1];
        break;
      case "ArrowUp":
        to = cards[i - 1];
        break;
      case "Home":
        to = cards[0];
        break;
      case "End":
        to = cards.at(-1);
        break;
      case "ArrowLeft":
      case "ArrowRight": {
        const step = getStep(store.get().recipe, path);
        if (step === undefined || childLists(step, path).length === 0) return;
        e.preventDefault();
        const wantCollapsed = e.key === "ArrowLeft";
        if (this.collapsed.has(path) !== wantCollapsed)
          this.collapsed = this.toggleIn(this.collapsed, path);
        return;
      }
      default:
        return;
    }
    e.preventDefault();
    to?.focus();
  }

  private onToolbarKey(e: KeyboardEvent): void {
    if (this.lifted !== null) return;
    const bar = e.currentTarget as HTMLElement;
    const buttons = [...bar.querySelectorAll<HTMLElement>("button")];
    const i = buttons.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    let to: HTMLElement | undefined;
    if (e.key === "ArrowRight") to = buttons[(i + 1) % buttons.length];
    else if (e.key === "ArrowLeft") to = buttons[(i - 1 + buttons.length) % buttons.length];
    else if (e.key === "Home") to = buttons[0];
    else if (e.key === "End") to = buttons.at(-1);
    else return;
    e.preventDefault();
    e.stopPropagation();
    to?.focus();
  }

  private onToolbarFocus(e: FocusEvent): void {
    const bar = e.currentTarget as HTMLElement;
    const target = e.target as HTMLElement;
    if (target.tagName !== "BUTTON") return;
    for (const b of bar.querySelectorAll("button")) b.tabIndex = b === target ? 0 : -1;
  }

  // ---------------------------------------------------------------------- pointer drag and drop

  private syncTargets(): void {
    const lanes = new Set(this.renderRoot.querySelectorAll<HTMLElement>(".lane, .slot"));
    for (const [el, off] of this.targets) {
      if (!lanes.has(el as HTMLElement)) {
        off();
        this.targets.delete(el);
      }
    }
    for (const lane of lanes) {
      if (this.targets.has(lane)) continue;
      this.targets.set(
        lane,
        lane.classList.contains("slot") ? this.slotTarget(lane) : this.laneTarget(lane),
      );
    }
  }

  private laneTarget(lane: HTMLElement): () => void {
    const listPath = (): string => lane.dataset["list"] as string;
    return registerDropTarget({
      element: lane,
      accepts: (p) => canDropOn(store.get().recipe, p, listPath()),
      onOver: (_p, at) => {
        const gap = this.gapAt(lane, at.y);
        const cur = this.drop;
        if (cur === null || cur.listPath !== listPath() || cur.gap !== gap) {
          this.drop = { listPath: listPath(), gap };
        }
      },
      onLeave: () => {
        this.drop = null;
      },
      onDrop: (p, at) => this.dropOn(listPath(), this.gapAt(lane, at.y), p),
    });
  }

  /** A whole slot box: where the pointer is over the slot but not over a gap of its lane (RELIX-LANES.md section 4.2). */
  private slotTarget(box: HTMLElement): () => void {
    const stepPath = (): string => box.dataset["step"] as string;
    const slot = (): SlotName => box.dataset["slot"] as SlotName;
    const key = (): string => `${stepPath()}|${slot()}`;
    return registerDropTarget({
      element: box,
      accepts: (p) => canDropOnSlot(store.get().recipe, p, stepPath(), slot()),
      onOver: () => {
        if (this.slotOver !== key()) this.slotOver = key();
      },
      onLeave: () => {
        this.slotOver = null;
      },
      onDrop: (p) => this.dropOnSlot(stepPath(), slot(), p),
    });
  }

  /** The gap index in a lane for a pointer at height `y`. */
  private gapAt(lane: HTMLElement, y: number): number {
    const items = lane.querySelectorAll<HTMLElement>(":scope > ol > li.step");
    let gap = 0;
    for (const li of items) {
      const head = li.querySelector<HTMLElement>(":scope > .card > .card-head") ?? li;
      const r = head.getBoundingClientRect();
      if (y < r.top + r.height / 2) return gap;
      gap += 1;
    }
    return gap;
  }

  private dropOn(listPath: ListPath, gap: number, payload: DragPayload): void {
    if (payload.type === "op") {
      const path = actions.addOp(payload.op, { listPath, index: gap });
      actions.selectStep(path);
      actions.announce(`Added ${this.label(path)}. ${this.locate(path)}`);
      void this.focusCard(path);
      return;
    }
    if (payload.type === "table") {
      this.finishSlotEdit(actions.dropTable(listPath, gap, payload.step));
      return;
    }
    if (payload.type === "pipe") return;
    if (!canDropOn(store.get().recipe, payload, listPath)) {
      if (!isWithin(listPath, payload.path)) actions.announce(BAD_POSITION_TEXT);
      return;
    }
    const next = pathAfterMove(payload.path, listPath, gap);
    const result = actions.moveStepChecked(payload.path, listPath, gap);
    if (!result.ok) return;
    actions.selectStep(next);
    actions.announce(`Moved ${this.label(next)}. ${this.locate(next)}`);
    void this.focusCard(next);
  }

  /** What a slot box takes (section 4.2). The actions announce a refusal themselves; a success is announced here. */
  private dropOnSlot(stepPath: StepPath, slot: SlotName, payload: DragPayload): void {
    switch (payload.type) {
      case "op":
        this.finishSlotEdit(actions.dropOpOnSlot(stepPath, slot, { kind: "op", op: payload.op }));
        return;
      case "table":
        this.finishSlotEdit(actions.dropTableOnSlot(stepPath, slot, payload.step));
        return;
      case "pipe":
        this.finishSlotEdit(actions.dropPipe(stepPath, slot));
        return;
      case "step": {
        const lane = `${stepPath}/${slot}/steps`;
        const end = getList(store.get().recipe, lane).length;
        const next = pathAfterMove(payload.path, lane, end);
        const result = actions.moveStepChecked(payload.path, lane, end);
        if (!result.ok) return;
        actions.selectStep(next);
        actions.announce(`Moved ${this.label(next)}. ${this.locate(next)}`);
        void this.focusCard(next);
        return;
      }
    }
  }

  /** After a slot action that succeeded: put the focus on the step it names. A refusal keeps its own announcement. */
  private finishSlotEdit(result: { ok: boolean; path?: StepPath }): void {
    if (!result.ok || result.path === undefined) return;
    void this.focusCard(result.path);
  }

  // --------------------------------------------------------------------------- field editing

  private draft(key: string, committed: string): string {
    return this.drafts.get(key) ?? committed;
  }

  /** Text-like input: commits after a pause while typing and at once on change. */
  private onTyping(key: string, text: string, commit: (text: string) => void): void {
    this.drafts.set(key, text);
    const old = this.timers.get(key);
    if (old !== undefined) clearTimeout(old);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        commit(text);
      }, DEBOUNCE_MS),
    );
  }

  private onCommitted(key: string, text: string, commit: (text: string) => void): void {
    const old = this.timers.get(key);
    if (old !== undefined) clearTimeout(old);
    this.timers.delete(key);
    commit(text);
    this.drafts.delete(key);
    this.requestUpdate();
  }

  private patch(path: StepPath, patch: Record<string, unknown>): void {
    actions.patchStep(path, patch);
  }

  private issueList(id: string, issues: readonly RecipeIssue[]) {
    if (issues.length === 0) return nothing;
    return html`<ul class="issues" id=${id}>
      ${issues.map(
        (i) =>
          html`<li class=${i.severity}>
            <span class="sev">${i.severity === "error" ? "Error" : "Warning"}:</span>
            ${describeIssue(i)}
          </li>`,
      )}
    </ul>`;
  }

  private errorsOf(issues: readonly RecipeIssue[]): boolean {
    return issues.some((i) => i.severity === "error");
  }

  /** A labelled single-line text field with inline issues. */
  private textField(o: {
    path: StepPath;
    field: string;
    label: string;
    value: string;
    mono?: boolean;
    hint?: string;
    number?: { min: number; max: number };
    placeholder?: string;
    issues: readonly RecipeIssue[];
    commit: (text: string) => void;
  }) {
    const id = idOf(o.path, o.field);
    const key = `${o.path}|${o.field}`;
    const described = [o.issues.length > 0 ? `${id}-err` : "", o.hint ? `${id}-hint` : ""]
      .filter((x) => x !== "")
      .join(" ");
    return html`<div class="field">
      <label for=${id}>${o.label}</label>
      <input
        id=${id}
        class=${o.mono ? "mono" : ""}
        type=${o.number ? "number" : "text"}
        min=${o.number ? String(o.number.min) : nothing}
        max=${o.number ? String(o.number.max) : nothing}
        step=${o.number ? "1" : nothing}
        placeholder=${o.placeholder ?? nothing}
        autocomplete="off"
        spellcheck="false"
        aria-invalid=${this.errorsOf(o.issues) ? "true" : nothing}
        aria-describedby=${described === "" ? nothing : described}
        .value=${this.draft(key, o.value)}
        @input=${(e: Event) => this.onTyping(key, (e.target as HTMLInputElement).value, o.commit)}
        @change=${(e: Event) =>
          this.onCommitted(key, (e.target as HTMLInputElement).value, o.commit)}
      />
      ${o.hint ? html`<span class="hint" id="${id}-hint">${o.hint}</span>` : nothing}
      ${this.issueList(`${id}-err`, o.issues)}
    </div>`;
  }

  private selectField(o: {
    path: StepPath;
    field: string;
    label: string;
    value: string;
    options: readonly (readonly [string, string])[];
    issues?: readonly RecipeIssue[];
    commit: (value: string) => void;
  }) {
    const id = idOf(o.path, o.field);
    const issues = o.issues ?? [];
    return html`<div class="field">
      <label for=${id}>${o.label}</label>
      <select
        id=${id}
        aria-invalid=${this.errorsOf(issues) ? "true" : nothing}
        aria-describedby=${issues.length > 0 ? `${id}-err` : nothing}
        @change=${(e: Event) => o.commit((e.target as HTMLSelectElement).value)}
      >
        ${o.options.map(
          ([v, text]) => html`<option value=${v} ?selected=${v === o.value}>${text}</option>`,
        )}
      </select>
      ${this.issueList(`${id}-err`, issues)}
    </div>`;
  }

  /** An `{ value, enc }` field (fork split and join). `write` receives the new Encoded. */
  private encodedField(path: StepPath, field: "split" | "join", label: string, value: Encoded) {
    const id = idOf(path, field);
    const issues = fieldIssues(this.issues.value, path, field);
    const escapes = usesEscapes(value.enc);
    const shown = escapes ? escapeText(value.value) : value.value;
    const key = `${path}|${field}`;
    const write = (next: Encoded): void => this.patch(path, { [field]: next });
    return html`<div class="row">
      <div class="field">
        <label for=${id}>${label}</label>
        <input
          id=${id}
          class="mono"
          type="text"
          autocomplete="off"
          spellcheck="false"
          aria-invalid=${this.errorsOf(issues) ? "true" : nothing}
          aria-describedby=${[`${id}-hint`, issues.length > 0 ? `${id}-err` : ""]
            .filter((x) => x !== "")
            .join(" ")}
          .value=${this.draft(key, shown)}
          @input=${(e: Event) =>
            this.onTyping(key, (e.target as HTMLInputElement).value, (t) =>
              write({ value: escapes ? unescapeText(t) : t, enc: value.enc }),
            )}
          @change=${(e: Event) =>
            this.onCommitted(key, (e.target as HTMLInputElement).value, (t) =>
              write({ value: escapes ? unescapeText(t) : t, enc: value.enc }),
            )}
        />
        <span class="hint" id="${id}-hint"
          >${escapes ? "Escapes: \\n newline, \\t tab, \\\\ backslash." : "Digits of the chosen encoding."}</span
        >
        ${this.issueList(`${id}-err`, issues)}
      </div>
      ${this.selectField({
        path,
        field: `${field}-enc`,
        label: `${label} encoding`,
        value: value.enc,
        options: ENCODINGS,
        commit: (enc) => {
          // Keep the bytes: re-expressing a value in another encoding is the user's job, so the
          // text is kept and revalidation shows whether it still fits.
          write({ value: value.value, enc: enc as Encoded["enc"] });
        },
      })}
    </div>`;
  }

  private flagsField(
    path: StepPath,
    flags: string | undefined,
    issues: readonly RecipeIssue[],
    write: (flags: string | undefined) => void,
  ) {
    const id = idOf(path, "flags");
    return html`<fieldset aria-describedby=${issues.length > 0 ? `${id}-err` : nothing}>
      <legend>Regex flags</legend>
      <div class="inline-checks">
        ${(
          [
            ["i", "Ignore case"],
            ["m", "Multiline"],
            ["s", "Dot matches newline"],
          ] as const
        ).map(
          ([f, text]) =>
            html`<label
              ><input
                type="checkbox"
                .checked=${(flags ?? "").includes(f)}
                @change=${(e: Event) =>
                  write(toggleFlag(flags, f, (e.target as HTMLInputElement).checked))}
              />${text}</label
            >`,
        )}
      </div>
      ${this.issueList(`${id}-err`, issues)}
    </fieldset>`;
  }

  // ------------------------------------------------------------------------------- body parts

  private bodyFields(step: Step, path: StepPath) {
    const issues = this.issues.value;
    switch (step.kind) {
      case "op":
        return html`<forge-param-form path=${path}></forge-param-form>`;
      case "fork":
        return html`${this.encodedField(path, "split", "Split on", step.split)}
        ${this.encodedField(path, "join", "Join with", step.join)}`;
      case "subsection":
        return html`${this.textField({
            path,
            field: "pattern",
            label: "Regex pattern",
            value: step.pattern,
            mono: true,
            issues: fieldIssues(issues, path, "pattern"),
            commit: (t) => this.patch(path, { pattern: t }),
          })}
          <div class="row">
            ${this.flagsField(path, step.flags, fieldIssues(issues, path, "flags"), (f) =>
              this.patch(path, { flags: f }),
            )}
            ${this.selectField({
              path,
              field: "encoding",
              label: "Match against",
              value: step.encoding ?? "utf8",
              options: [
                ["utf8", "UTF-8 text"],
                ["latin1", "Latin-1 bytes"],
              ],
              issues: fieldIssues(issues, path, "encoding"),
              commit: (v) => this.patch(path, { encoding: v === "utf8" ? undefined : v }),
            })}
          </div>`;
      case "if":
        return this.ifFields(step, path);
      case "repeat":
        return this.repeatFields(step, path);
      case "register":
        return this.registerFields(step, path);
      case "return":
        return nothing;
      case "comment": {
        const id = idOf(path, "text");
        const key = `${path}|text`;
        const errs = fieldIssues(issues, path, "text");
        return html`<div class="field">
          <label for=${id}>Comment</label>
          <textarea
            id=${id}
            maxlength="2000"
            aria-invalid=${this.errorsOf(errs) ? "true" : nothing}
            aria-describedby=${errs.length > 0 ? `${id}-err` : nothing}
            .value=${this.draft(key, step.text)}
            @input=${(e: Event) =>
              this.onTyping(key, (e.target as HTMLTextAreaElement).value, (t) =>
                this.patch(path, { text: t }),
              )}
            @change=${(e: Event) =>
              this.onCommitted(key, (e.target as HTMLTextAreaElement).value, (t) =>
                this.patch(path, { text: t }),
              )}
          ></textarea>
          ${this.issueList(`${id}-err`, errs)}
        </div>`;
      }
    }
  }

  /**
   * The name of a register. It is committed on change (Enter or leaving the field), not while typing, because
   * a rename also re-points the references to it and every keystroke would be one. A name that does not
   * fit the pattern is not committed: the field says why and the recipe keeps the old name.
   */
  private registerFields(step: RegisterStep, path: StepPath) {
    const id = idOf(path, "name");
    const key = `${path}|name`;
    const issues = fieldIssues(this.issues.value, path, "name");
    const draft = this.drafts.get(key);
    const problem = draft === undefined ? "" : registerNameProblem(draft, step.keep);
    const used = referenceCount(store.get().recipe, path);
    const described = [
      `${id}-hint`,
      problem !== "" ? `${id}-problem` : "",
      issues.length > 0 ? `${id}-err` : "",
    ]
      .filter((x) => x !== "")
      .join(" ");
    const commit = (text: string): void => {
      const fault = registerNameProblem(text, step.keep);
      if (fault !== "") {
        actions.announce(`Name not changed. ${fault}`);
        return;
      }
      this.drafts.delete(key);
      const result = renameRegister(store.get().recipe, path, text);
      if (result.recipe !== store.get().recipe) actions.setRecipe(result.recipe);
      if (text === step.name) {
        this.requestUpdate();
        return;
      }
      const refs =
        result.updated > 0
          ? ` Updated ${result.updated} ${result.updated === 1 ? "reference" : "references"} to it.`
          : "";
      const clash = result.clash
        ? " That name is already in use here, so references were not changed."
        : "";
      actions.announce(`Variable renamed to ${text}.${refs}${clash}`);
    };
    const keepId = idOf(path, "keep");
    return html`<div class="field">
        <label for=${id}>Variable name</label>
        <input
          id=${id}
          class="mono"
          type="text"
          maxlength="64"
          autocomplete="off"
          spellcheck="false"
          aria-invalid=${problem !== "" || this.errorsOf(issues) ? "true" : nothing}
          aria-describedby=${described}
          .value=${draft ?? step.name}
          @input=${(e: Event) => {
            this.drafts.set(key, (e.target as HTMLInputElement).value);
            this.requestUpdate();
          }}
          @change=${(e: Event) => commit((e.target as HTMLInputElement).value)}
          @blur=${() => {
            if (this.drafts.delete(key)) this.requestUpdate();
          }}
        />
        <span class="hint" id="${id}-hint"
          >${
            step.keep === true
              ? "Stored when you press Run and the run succeeds. An auto-run only says what it would store."
              : "Later steps use this name to read the value."
          }${
            used > 0
              ? ` Used by ${used} ${used === 1 ? "parameter" : "parameters"}; renaming updates them.`
              : ""
          }</span
        >
        ${
          problem !== ""
            ? html`<ul class="issues" id="${id}-problem">
                <li class="error"><span class="sev">Error:</span> ${problem}</li>
              </ul>`
            : nothing
        }
        ${this.issueList(`${id}-err`, issues)}
      </div>
      <div class="field">
        <label for=${keepId}>Keep the value</label>
        <select
          id=${keepId}
          @change=${(e: Event) => {
            const keep = (e.target as HTMLSelectElement).value === "browser";
            actions.setRecipe(setKeep(store.get().recipe, path, keep));
            actions.announce(
              keep
                ? `${step.name} is kept in this browser`
                : `${step.name} lasts for this run only`,
            );
          }}
        >
          <option value="run" ?selected=${step.keep !== true}>For this run only</option>
          <option value="browser" ?selected=${step.keep === true}>In this browser</option>
        </select>
      </div>`;
  }

  private ifFields(step: IfStep, path: StepPath) {
    const issues = this.issues.value;
    const test = step.test;
    const testIssues = fieldIssues(issues, path, "test");
    const setTest = (next: Record<string, unknown>): void => this.patch(path, { test: next });
    const kindSelect = this.selectField({
      path,
      field: "test-kind",
      label: "Condition",
      value: test.kind,
      options: [
        ["regex", "Data matches a regex"],
        ["op", "An operation returns true"],
      ],
      commit: (kind) => {
        if (kind === test.kind) return;
        if (kind === "regex") setTest({ kind: "regex", pattern: "." });
        else setTest({ kind: "op", op: this.predicateOps()[0]?.qname ?? "" });
      },
    });
    if (test.kind === "regex") {
      const rest = (patch: Record<string, unknown>): void => {
        const next: Record<string, unknown> = { ...test, ...patch };
        for (const k of Object.keys(patch)) if (patch[k] === undefined) delete next[k];
        setTest(next);
      };
      return html`${kindSelect}
        ${this.textField({
          path,
          field: "test-pattern",
          label: "Regex pattern",
          value: test.pattern,
          mono: true,
          issues: testIssues.filter((i) => i.path.endsWith("/pattern") || i.path.endsWith("/test")),
          commit: (t) => rest({ pattern: t }),
        })}
        <div class="row">
          ${this.flagsField(
            idOf(path, "test"),
            test.flags,
            testIssues.filter((i) => i.path.endsWith("/flags")),
            (f) => rest({ flags: f }),
          )}
          ${this.selectField({
            path,
            field: "test-encoding",
            label: "Match against",
            value: test.encoding ?? "utf8",
            options: [
              ["utf8", "UTF-8 text"],
              ["latin1", "Latin-1 bytes"],
            ],
            commit: (v) => rest({ encoding: v === "utf8" ? undefined : v }),
          })}
        </div>`;
    }
    const ops = this.predicateOps();
    const options: [string, string][] = ops.map((o) => [o.qname, `${o.name} (${o.vocab})`]);
    if (!ops.some((o) => o.qname === test.op))
      options.unshift([test.op, test.op || "Choose an operation"]);
    return html`${kindSelect}
      ${this.selectField({
        path,
        field: "test-op",
        label: "Test operation",
        value: test.op,
        options,
        issues: testIssues.filter((i) => !i.path.includes("/params")),
        commit: (op) => setTest({ kind: "op", op }),
      })} <forge-param-form path=${`${path}/test`}></forge-param-form>`;
  }

  private predicateOps(): CatalogueOp[] {
    return (this.catalogue()?.ops ?? []).filter((o) => o.output === "bool");
  }

  private repeatFields(step: Step & { kind: "repeat" }, path: StepPath) {
    const issues = this.issues.value;
    const until = step.until === "stable";
    return html`<div class="row">
      ${this.selectField({
        path,
        field: "mode",
        label: "Repeat",
        value: until ? "until" : "times",
        options: [
          ["times", "A fixed number of times"],
          ["until", "Until the data stops changing"],
        ],
        issues: fieldIssues(issues, path, "until"),
        commit: (mode) => {
          if (mode === "until" && !until) {
            this.patch(path, { times: undefined, until: "stable" });
          } else if (mode === "times" && until) {
            this.patch(path, { until: undefined, max: undefined, times: 2 });
          }
        },
      })}
      ${
        until
          ? this.textField({
              path,
              field: "max",
              label: "At most (rounds)",
              value: step.max === undefined ? "" : String(step.max),
              number: { min: 1, max: 1000 },
              placeholder: "100",
              issues: fieldIssues(issues, path, "max"),
              commit: (t) => {
                const n = Number(t);
                this.patch(path, { max: t.trim() === "" || !Number.isInteger(n) ? undefined : n });
              },
            })
          : this.textField({
              path,
              field: "times",
              label: "Times",
              value: step.times === undefined ? "" : String(step.times),
              number: { min: 1, max: 1000 },
              issues: fieldIssues(issues, path, "times"),
              commit: (t) => {
                const n = Number(t);
                if (t.trim() !== "" && Number.isInteger(n)) this.patch(path, { times: n });
              },
            })
      }
    </div>`;
  }

  private noteEditor(step: Step, path: StepPath) {
    if (step.kind === "comment") return nothing;
    if (step.note === undefined && !this.noteOpen.has(path)) return nothing;
    const id = idOf(path, "note");
    const key = `${path}|note`;
    const errs = fieldIssues(this.issues.value, path, "note");
    const write = (t: string): void => this.patch(path, { note: t === "" ? undefined : t });
    return html`<div class="field">
      <label for=${id}>Note</label>
      <textarea
        id=${id}
        maxlength="500"
        aria-invalid=${this.errorsOf(errs) ? "true" : nothing}
        aria-describedby=${errs.length > 0 ? `${id}-err` : nothing}
        .value=${this.draft(key, step.note ?? "")}
        @input=${(e: Event) => this.onTyping(key, (e.target as HTMLTextAreaElement).value, write)}
        @change=${(e: Event) =>
          this.onCommitted(key, (e.target as HTMLTextAreaElement).value, write)}
      ></textarea>
      ${this.issueList(`${id}-err`, errs)}
    </div>`;
  }

  // ------------------------------------------------------------------------------- rendering

  /**
   * The badges for extension kinds (UI-TOOLKIT.md section 2.4): what an op step leaves when that is an extension
   * value, and an input mark when the data above does not fit its kind. Both stay out of the way of a recipe
   * with no extension value. The data above is worked out from the declared outputs of the steps before, for
   * the steps of the main line.
   */
  private kindChips(path: StepPath, step: Step): Chip[] {
    if (step.kind !== "op") return [];
    const info = this.opInfo(step.op);
    if (info === undefined) return [];
    const chips: Chip[] = [];
    const recipe = this.recipe.value;
    const slots = recipeUsesSlots(recipe);
    const match = /^\/steps\/(\d+)$/.exec(path);
    const result = this.bake.value.result;
    let reported: { kind: string; shape: string | null } | undefined;
    if (match !== null && result !== null && result.ok && !this.bake.value.stale) {
      const last = lastActive(recipe.steps);
      if (last === step && result.output.kind === "ext") {
        reported = { kind: result.output.extKind, shape: extShape(result.output) };
      }
    }
    const declared = opOutputType(info);
    // A recipe with no slot step keeps the badges it always had; with slots every card says what it leaves
    // (bytes, str, table, relation lazy) and what the bake reported (RELIX-LANES.md section 6).
    if (slots) {
      const out = this.bake.value.stale ? undefined : this.timings().get(path)?.out;
      const badge = typeBadge(declared, out);
      if (badge !== null) chips.push({ text: `Output: ${badge}`, tone: "type" });
    } else {
      const badge = outputBadge(declared, reported);
      if (badge !== null) chips.push({ text: `Output: ${badge}`, tone: "type" });
    }
    // In the main line, and in a slot lane when the recipe uses slots (a lane runs on a copy of the data that
    // enters its slot step); the other lists are not followed, as before.
    const above =
      match !== null
        ? dataAboveAt(recipe, path, this.catalogue()?.ops ?? null)
        : slots
          ? dataAboveAt(recipe, path, this.catalogue()?.ops ?? null)
          : null;
    // A slot step that is not piped takes no data from above (both sides are lanes), so the data above is not checked.
    const unpiped = this.familyOfStep(step) !== undefined && step.pipe === undefined;
    if (above !== null && !unpiped) {
      const conversions = slots ? conversionsOf(this.catalogue()?.conversions) : [];
      const mark = inputMark(needOf(info), above, "unknown", conversions);
      if (mark !== null) {
        chips.push({
          text: `Input: ${mark.text}`,
          tone: mark.level === "no" ? "error" : "warning",
        });
      }
      const need = needOf(info);
      const from = extKindOf(above);
      if (slots && from !== undefined && need.kind !== undefined && from !== need.kind) {
        if (conversions.some((c) => c.from === from && c.to === need.kind)) {
          chips.push({ text: `${from} \u2192 ${need.kind}`, tone: "type" });
        }
      }
    }
    return chips;
  }

  private chipsFor(path: StepPath, step: Step): Chip[] {
    const chips: Chip[] = [];
    if (step.kind !== "comment") {
      if (step.disabled === true) chips.push({ text: "Disabled", tone: "off" });
      if (step.breakpoint === true) chips.push({ text: "Breakpoint", tone: "pause" });
    }
    const bake = this.bake.value;
    if (bake.status === "baking" && bake.runningPath === path) {
      chips.push({ text: "Running", tone: "run" });
    }
    if (bake.status === "paused" && bake.paused?.path === path) {
      const why = bake.paused.reason === "breakpoint" ? "breakpoint" : bake.paused.reason;
      chips.push({ text: `Paused (${why})`, tone: "pause" });
    }
    const result = bake.result;
    if (result !== null && !result.ok && result.error.path === path) {
      chips.push({ text: `Failed: ${result.error.code}`, tone: "fail" });
    }
    const report = this.timings().get(path);
    if (report !== undefined) {
      const ms = report.ms < 10 ? report.ms.toFixed(1) : String(Math.round(report.ms));
      const runs = report.runs > 1 ? ` x${report.runs}` : "";
      chips.push({ text: `${ms} ms${runs}`, tone: bake.stale ? "time stale" : "time" });
    }
    chips.push(...this.kindChips(path, step));
    const counts = issueCounts(this.issues.value, path);
    if (counts.errors > 0) {
      chips.push({
        text: `${counts.errors} ${counts.errors === 1 ? "error" : "errors"}`,
        tone: "error",
      });
    }
    if (counts.warnings > 0) {
      chips.push({
        text: `${counts.warnings} ${counts.warnings === 1 ? "warning" : "warnings"}`,
        tone: "warning",
      });
    }
    return chips;
  }

  private button(o: {
    action: string;
    label: string;
    icon: unknown;
    onClick: () => void;
    pressed?: boolean;
    disabled?: boolean;
    first?: boolean;
  }) {
    return html`<button
      type="button"
      class="ghost icon"
      data-action=${o.action}
      aria-label=${o.label}
      title=${o.label}
      aria-pressed=${o.pressed === undefined ? nothing : String(o.pressed)}
      aria-disabled=${o.disabled === true ? "true" : nothing}
      tabindex=${o.first === true ? "0" : "-1"}
      @click=${() => {
        if (o.disabled !== true) o.onClick();
      }}
    >
      ${o.icon}
    </button>`;
  }

  private renderToolbar(step: Step, path: StepPath, index: number, count: number) {
    const recipe = store.get().recipe;
    const num = stepNumber(path);
    const lifted = this.lifted?.path === path;
    const can = (k: MoveKey): boolean => moveTarget(recipe, path, k) !== null;
    const collapsed = this.collapsed.has(path);
    const real = step.kind !== "comment";
    const label = this.label(path);
    return html`<div
      class="toolbar"
      role="toolbar"
      aria-label=${`Actions for step ${num}`}
      @keydown=${this.onToolbarKey}
      @focusin=${this.onToolbarFocus}
    >
      <button
        type="button"
        class="ghost icon handle"
        data-action="handle"
        tabindex="0"
        aria-pressed=${String(lifted)}
        aria-label=${lifted ? `Move ${label}: lifted` : `Move ${label}`}
        title="Move: drag, or press Space to lift then use the arrow keys (Alt+Up and Alt+Down also work)"
        @keydown=${(e: KeyboardEvent) => this.onHandleKey(e, path)}
        @blur=${() => this.onHandleBlur()}
        @pointerdown=${(e: PointerEvent) =>
          beginPointerDrag(e, { type: "step", path }, `Step ${num}: ${this.titleOf(step).name}`)}
      >
        ${recipeIcons.grip}
      </button>
      ${this.button({
        action: "collapse",
        label: collapsed ? `Expand step ${num}` : `Collapse step ${num}`,
        icon: collapsed ? icons.chevronRight : icons.chevronDown,
        pressed: undefined,
        onClick: () => (this.collapsed = this.toggleIn(this.collapsed, path)),
      })}
      ${
        real
          ? this.button({
              action: "disable",
              label: step.disabled === true ? `Enable step ${num}` : `Disable step ${num}`,
              icon: step.disabled === true ? recipeIcons.eyeOff : recipeIcons.eye,
              pressed: step.disabled === true,
              onClick: () => this.toggleFlagOf(path, "disabled", "Disabled"),
            })
          : nothing
      }
      ${
        real
          ? this.button({
              action: "breakpoint",
              label: `Breakpoint on step ${num}`,
              icon: recipeIcons.breakpoint,
              pressed: step.breakpoint === true,
              onClick: () => this.toggleFlagOf(path, "breakpoint", "Breakpoint"),
            })
          : nothing
      }
      ${
        real
          ? this.button({
              action: "note",
              label: `Note for step ${num}`,
              icon: recipeIcons.note,
              pressed: step.note !== undefined || this.noteOpen.has(path),
              onClick: () => this.openNote(path, step),
            })
          : nothing
      }
      ${this.button({
        action: "duplicate",
        label: `Duplicate step ${num}`,
        icon: icons.copy,
        onClick: () => this.duplicate(path),
      })}
      ${this.button({
        action: "up",
        label: `Move step ${num} up`,
        icon: icons.chevronUp,
        disabled: !can("up"),
        onClick: () => this.moveButton(path, "up"),
      })}
      ${this.button({
        action: "down",
        label: `Move step ${num} down`,
        icon: icons.chevronDown,
        disabled: !can("down"),
        onClick: () => this.moveButton(path, "down"),
      })}
      ${this.button({
        action: "in",
        label: `Move step ${num} into the block above`,
        icon: recipeIcons.indent,
        disabled: !can("in"),
        onClick: () => this.moveButton(path, "in"),
      })}
      ${this.button({
        action: "out",
        label: `Move step ${num} out of its block`,
        icon: recipeIcons.outdent,
        disabled: !can("out"),
        onClick: () => this.moveButton(path, "out"),
      })}
      ${this.button({
        action: "delete",
        label: `Delete step ${num}`,
        icon: icons.trash,
        onClick: () => this.deleteStep(path),
      })}
      <span class="sr-only">${index + 1} of ${count}</span>
    </div>`;
  }

  private openNote(path: StepPath, step: Step): void {
    if (step.kind === "comment") return;
    if (step.note === undefined && this.noteOpen.has(path)) {
      this.noteOpen = this.toggleIn(this.noteOpen, path);
      return;
    }
    if (!this.noteOpen.has(path)) this.noteOpen = this.toggleIn(this.noteOpen, path);
    void this.updateComplete.then(() =>
      this.renderRoot.querySelector<HTMLElement>(`#${CSS.escape(idOf(path, "note"))}`)?.focus(),
    );
  }

  private renderStep(
    step: Step,
    path: StepPath,
    index: number,
    count: number,
    activePath: string,
  ): TemplateResult {
    const bake = this.bake.value;
    const result = bake.result;
    const failed =
      result !== null && !result.ok && result.error.path === path ? result.error : null;
    const current =
      failed !== null ||
      (bake.status === "baking" && bake.runningPath === path) ||
      (bake.status === "paused" && bake.paused?.path === path);
    const { name, vocab } = this.titleOf(step);
    const collapsed = this.collapsed.has(path);
    const lists = childLists(step, path);
    const slotFamily = this.familyOfStep(step);
    const isDisabled = step.kind !== "comment" && step.disabled === true;
    const classes = {
      card: true,
      [step.kind]: true,
      selected: this.selected.value === path,
      disabled: isDisabled,
      failed: failed !== null,
      running: bake.status === "baking" && bake.runningPath === path,
      paused: bake.status === "paused" && bake.paused?.path === path,
      lifted: this.lifted?.path === path,
      "drag-source": this.dragging?.type === "step" && this.dragging.path === path,
    };
    const errId = idOf(path, "bake-error");
    const stepIssues = stepLevelIssues(this.issues.value, path);
    const inner = lists.reduce((n, l) => n + l.steps.length, 0);
    return html`<li
      class=${classMap({
        step: true,
        "drop-before":
          this.drop?.listPath === splitStepPath(path).listPath && this.drop.gap === index,
      })}
    >
      <div class="drop-bar" aria-hidden="true"></div>
      <div class="drop-bar-end" aria-hidden="true"></div>
      <div
        class=${classMap(classes)}
        role="group"
        data-path=${path}
        tabindex=${path === activePath ? "0" : "-1"}
        aria-label=${`Step ${stepNumber(path)}: ${name}${isDisabled ? " (disabled)" : ""}`}
        aria-current=${current ? "step" : nothing}
        aria-describedby=${failed !== null ? errId : nothing}
        @click=${(e: Event) => {
          if (this.cardOf(e) === e.currentTarget) this.select(path);
        }}
        @focusin=${(e: Event) => {
          if (this.cardOf(e) === e.currentTarget) this.select(path);
        }}
        @keydown=${this.onCardKey}
      >
        <div class="card-head">
          <span class="num" aria-hidden="true">${stepNumber(path)}</span>
          <span class="title"
            >${name}${vocab !== null ? html` <span class="vocab">${vocab}</span>` : nothing}</span
          >
          <span class="chips">
            ${this.chipsFor(path, step).map(
              (c) => html`<span class="chip ${c.tone}">${c.text}</span>`,
            )}
          </span>
        </div>
        ${this.renderToolbar(step, path, index, count)}
        ${
          collapsed
            ? html`<p class="summary">
                Collapsed${inner > 0 ? `: ${inner} ${inner === 1 ? "step" : "steps"} inside` : ""}.
              </p>`
            : html`<div class="card-body">
                ${
                  failed !== null
                    ? html`<p class="bake-error" id=${errId}>
                        <strong>${failed.code}:</strong> ${bakeErrorText(failed)}
                      </p>`
                    : nothing
                }
                ${this.issueList(idOf(path, "issues"), stepIssues)} ${this.bodyFields(step, path)}
                ${this.noteEditor(step, path)}
                ${
                  slotFamily !== undefined && step.kind === "op"
                    ? this.renderSlots(step, path, slotFamily)
                    : lists.map((l) =>
                        this.renderLane(
                          l.path,
                          l.steps,
                          this.laneTitle(step, l.key),
                          true,
                          step.kind === "register"
                            ? "No steps: the variable holds the data as it is at this point. Add steps to compute something else."
                            : `Drop steps here, or add one with the operations pane.`,
                        ),
                      )
                }
              </div>`
        }
      </div>
    </li>`;
  }

  // ------------------------------------------------------------------------------------ slots

  /** The tables the pane offers: the input tabs, as source steps (RELIX-LANES.md section 4.2). */
  private tableOptions(): { name: string; step: Step }[] {
    const ops = this.catalogue()?.ops ?? null;
    return store.get().inputs.map((t) => ({ name: t.name, step: tableStep(t.name, ops) }));
  }

  private slotMessageView(message: SlotMessage | null, id: string) {
    if (message === null) return nothing;
    // Shape and words as well as colour: a cross for red, a triangle for amber (UI.md section 1.6).
    return html`<p class="slot-msg ${message.level}" id=${id}>
      <span class="mark" aria-hidden="true">${message.level === "no" ? "✕" : "▲"}</span>
      <span class="sr-only">${message.level === "no" ? "Does not fit: " : "Converts: "}</span
      >${message.text}
    </p>`;
  }

  /** The operator select, the order note, Swap sides and Main line, and the slot boxes of a slot step. */
  private renderSlots(step: OpStep, path: StepPath, family: SlotFamilyKey) {
    const recipe = store.get().recipe;
    const info = this.opInfo(step.op);
    const desc = describeSlotOp(step.op);
    const num = stepNumber(path);
    const binary = family === "right";
    const catalogue = this.catalogue();
    const ops = catalogue?.ops ?? null;
    const conversions = conversionsOf(catalogue?.conversions);
    const need = slotNeed(info);
    const above = dataAboveAt(recipe, path, ops);
    const choices = (ops ?? []).filter((o) => slotFamilyOfOp(o) === family);
    const avail = binary
      ? mainLineAvailability(recipe, path, { slotOf: this.slotOf })
      : ({ available: true } as const);
    const reasonId = idOf(path, "mainline-why");
    const opId = idOf(path, "slot-op");
    return html`<div class="slots" data-step=${path}>
      <div class="slot-bar">
        ${
          choices.length > 1
            ? html`<div class="field slot-op">
                <label for=${opId}>Operator</label>
                <select
                  id=${opId}
                  @change=${(e: Event) =>
                    this.changeOperator(path, step, (e.target as HTMLSelectElement).value)}
                >
                  ${choices.map(
                    (o) =>
                      html`<option value=${o.qname} ?selected=${o.qname === step.op}>
                        ${o.name}
                      </option>`,
                  )}
                </select>
              </div>`
            : nothing
        }
        ${binary ? html`<span class="order-note">${orderNote(desc.order)}</span>` : nothing}
        ${
          binary
            ? html`<span class="slot-buttons">
                <button
                  type="button"
                  class="ghost slot-btn"
                  data-action="swap"
                  title="Swap sides: the left and right sides trade places"
                  @click=${() => this.swapSides(path, "swap")}
                >
                  ${recipeIcons.swap} Swap sides
                </button>
                <button
                  type="button"
                  class="ghost slot-btn"
                  data-action="main-line"
                  aria-disabled=${avail.available ? nothing : "true"}
                  aria-describedby=${avail.available ? nothing : reasonId}
                  title="Main line: draw the other side as the line down the middle. The result does not change."
                  @click=${() => this.makeMainLine(path)}
                >
                  ${recipeIcons.mainLine} Main line
                </button>
              </span>`
            : nothing
        }
      </div>
      ${
        binary && !avail.available
          ? html`<p class="slot-hint" id=${reasonId}>Main line: ${avail.reason}</p>`
          : nothing
      }
      ${slotViews(step, path, family).map((v) => {
        const empty = v.steps.length === 0;
        const label = slotRegionLabel(num, step.op, v.slot, v.piped, !v.piped && empty);
        const msgId = idOf(path, `${v.slot}-msg`);
        let message: SlotMessage | null = null;
        if (above !== null) {
          message = v.piped
            ? pipedSlotMessage(need, above, conversions)
            : laneEndMessage(laneEndType(v.steps, ops, above), need, conversions);
        }
        return html`<section
          class=${classMap({
            slot: true,
            piped: v.piped,
            empty: !v.piped && empty,
            "slot-over": this.slotOver === `${path}|${v.slot}`,
          })}
          role="group"
          aria-label=${label}
          aria-describedby=${message === null ? nothing : msgId}
          data-step=${path}
          data-slot=${v.slot}
        >
          <div class="slot-title">
            <span class="slot-name">${slotTitle(v.slot)}</span>
            ${v.piped ? html`<span class="slot-pipe-note">(pipe)</span>` : nothing}
          </div>
          ${
            v.piped
              ? this.pipeChip(step, path, binary)
              : html`${this.renderLane(
                  v.lanePath,
                  v.steps,
                  null,
                  true,
                  "Empty. Choose a table, or drop an operation or a table here.",
                  label,
                )}
                ${empty ? this.tableSelect(path, v.slot) : nothing}`
          }
          ${this.slotMessageView(message, msgId)}
        </section>`;
      })}
    </div>`;
  }

  /** The "data above" chip: a button that swaps sides, and the handle that a drag starts from (section 7). */
  private pipeChip(step: OpStep, path: StepPath, swappable: boolean) {
    if (!swappable) {
      return html`<p class="pipe-chip static">
        <span class="chip-icon">${recipeIcons.dataAbove}</span> data above
        <span class="slot-sub">from the step above</span>
      </p>`;
    }
    const other = step.pipe === "left" ? "right" : "left";
    return html`<div class="pipe-row">
      <button
        type="button"
        class="pipe-chip"
        data-action="pipe"
        aria-label=${`Data above feeds the ${step.pipe} side. Press to swap sides, so it feeds the ${other} side.`}
        title="Drag to the other side, or press, to swap sides"
        @click=${() => this.swapSides(path, "pipe")}
        @pointerdown=${(e: PointerEvent) =>
          beginPointerDrag(e, { type: "pipe", path }, "Data above")}
      >
        <span class="chip-icon">${recipeIcons.dataAbove}</span> data above
      </button>
      <span class="slot-sub">from the step above</span>
    </div>`;
  }

  /**
   * "Choose a table..." for an empty slot: the keyboard and touch route for dropping a table on it. A menu button and
   * not a select, because a select applies its value on the first arrow key and a keyboard user could not pass the
   * first table to reach another (WCAG 3.2.2).
   */
  private tableSelect(path: StepPath, slot: SlotName) {
    const tables = this.tableOptions();
    const items: MenuItem[] = tables.map((t) => ({ id: t.name, label: t.name }));
    return html`<div class="table-select">
      <forge-menu
        align="start"
        label=${`Choose a table for the ${slotTitle(slot)}`}
        data-action="choose-table"
        .items=${items}
        @forge-menu-select=${(e: CustomEvent<{ id: string }>) => {
          const chosen = tables.find((t) => t.name === e.detail.id);
          if (chosen !== undefined) this.finishSlotEdit(actions.fillSlot(path, slot, chosen.step));
        }}
      >
        <span slot="trigger">${recipeIcons.table} Choose a table…</span>
      </forge-menu>
    </div>`;
  }

  /** Swap sides, then put the focus back on the control that was used: the chip moves to the other slot box. */
  private swapSides(path: StepPath, via: "pipe" | "swap"): void {
    const result = actions.swapSides(path);
    if (!result.ok) return;
    void this.updateComplete.then(() => {
      for (const box of this.renderRoot.querySelectorAll<HTMLElement>(".slots")) {
        if (box.dataset["step"] !== path) continue;
        box.querySelector<HTMLElement>(`[data-action="${via}"]`)?.focus();
      }
    });
  }

  private makeMainLine(path: StepPath): void {
    const result = actions.makeMainLine(path);
    if (!result.ok || result.path === undefined) return;
    // The join moved: the result names the first step of the new main line, and the join follows its steps.
    void this.focusCard(this.slotStepFrom(result.path), "handle");
  }

  /** The first slot step at or after `first` in its list: where the join sits after Main line. */
  private slotStepFrom(first: StepPath): StepPath {
    const { listPath, index } = splitStepPath(first);
    const list = getList(store.get().recipe, listPath);
    for (let i = index; i < list.length; i += 1) {
      const step = list[i];
      if (step !== undefined && this.familyOfStep(step) !== undefined)
        return childPath(listPath, i);
    }
    return first;
  }

  private changeOperator(path: StepPath, step: OpStep, to: string): void {
    if (to === step.op) return;
    actions.patchStep(path, { op: to, params: undefined, hash: undefined });
    actions.announce(operatorChangeText(step.op, to));
    void this.focusCard(path);
  }

  private laneTitle(step: Step, key: string): string {
    if (key === "then") return "Then";
    if (key === "else") return "Else";
    switch (step.kind) {
      case "register":
        return "Computed from a copy of the data";
      case "fork":
        return "Run on each piece";
      case "subsection":
        return "Run on each match";
      case "repeat":
        return "Repeated steps";
      default:
        return "Steps";
    }
  }

  private renderLane(
    listPath: ListPath,
    steps: readonly Step[],
    title: string | null,
    nested: boolean,
    emptyText: string,
    label?: string,
  ): TemplateResult {
    const recipe = store.get().recipe;
    const selected = this.selected.value;
    const activePath =
      selected !== null && getStep(recipe, selected) !== undefined ? selected : "/steps/0";
    const over = this.drop?.listPath === listPath ? this.drop.gap : null;
    return html`<div
      class=${classMap({
        lane: true,
        nested,
        root: !nested,
        "drop-active": over !== null,
        "drop-end": over !== null && over >= steps.length && steps.length > 0,
      })}
      data-list=${listPath}
    >
      ${title !== null ? html`<div class="lane-title">${title}</div>` : nothing}
      ${
        steps.length === 0
          ? html`<p class="lane-empty">${emptyText}</p>`
          : html`<ol class="steps" role="list" aria-label=${label ?? title ?? "Pipeline steps"}>
              ${steps.map((s, i) =>
                this.renderStep(s, childPath(listPath, i), i, steps.length, activePath),
              )}
            </ol>`
      }
    </div>`;
  }

  private blockItems(): MenuItem[] {
    return BLOCK_KINDS.map((k) => ({ id: k, label: BLOCK_LABELS[k] }));
  }

  protected override render() {
    const recipe = this.recipe.value;
    if (this.dragging !== null) this.setAttribute("dragging", "");
    else this.removeAttribute("dragging");
    const empty = recipe.steps.length === 0;
    const tree = this.showsTree();
    return html`<header class="pane-head">
        <h2 tabindex="-1">Pipeline</h2>
        <div
          class=${classMap({
            group: true,
            "with-options": optionPacks(PACKS, this.enabledPacks.value).length > 0,
          })}
        >
          <button
            type="button"
            class="ghost icon"
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            ?disabled=${!this.canUndo.value}
            @click=${() => this.undo()}
          >
            ${recipeIcons.undo}
          </button>
          <button
            type="button"
            class="ghost icon"
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            ?disabled=${!this.canRedo.value}
            @click=${() => this.redo()}
          >
            ${recipeIcons.redo}
          </button>
          <button
            type="button"
            class="ghost"
            title="Remove every step (Undo brings them back)"
            ?disabled=${empty}
            @click=${() => this.clear()}
          >
            ${recipeIcons.eraser} Clear
          </button>
          ${
            textViewPacks(recipe, this.packIndex.value).length > 0
              ? html`<button
                  type="button"
                  class="ghost"
                  data-action="view-text"
                  title="Show the pipeline as text, as Relix or as FL"
                  @click=${() => openTextView()}
                >
                  View as text
                </button>`
              : nothing
          }
          ${
            importerPacks(this.packIndex.value).length > 0
              ? html`<button
                  type="button"
                  class="ghost"
                  data-action="import-text"
                  title="Read a script from text or a file into steps"
                  @click=${() => openImport()}
                >
                  Import text
                </button>`
              : nothing
          }
          ${optionPacks(PACKS, this.enabledPacks.value).map((pack) => {
            const changed = changedKeys(recipe, pack).length;
            return html`<button
              type="button"
              class="ghost"
              data-options=${pack.id}
              aria-expanded=${this.openOptions === pack.id ? "true" : "false"}
              aria-controls="pipeline-options-${pack.id}"
              aria-label=${optionsButtonName(pack.name, changed)}
              title="${pack.name} options of this pipeline"
              @click=${() => (this.openOptions = this.openOptions === pack.id ? null : pack.id)}
            >
              ${pack.name}${
                changed > 0 ? html`<span class="pill changed">${changed} changed</span>` : nothing
              }
            </button>`;
          })}
          <forge-menu
            label="Add block"
            .items=${this.blockItems()}
            @forge-menu-select=${(e: CustomEvent<{ id: string }>) =>
              this.addBlock(e.detail.id as BlockKind)}
          >
            <span slot="trigger">${icons.plus} Add block</span>
          </forge-menu>
        </div>
      </header>
      ${optionPacks(PACKS, this.enabledPacks.value).map(
        (pack) =>
          html`<forge-pipeline-options
            id="pipeline-options-${pack.id}"
            data-pack=${pack.id}
            ?hidden=${this.openOptions !== pack.id}
            @keydown=${this.onHistoryKey}
            @forge-options-close=${() => this.closeOptions(pack.id)}
          ></forge-pipeline-options>`,
      )}
      <forge-pack-banner
        @forge-options-removed=${() => void this.updateComplete.then(() => this.focusPrimary())}
      ></forge-pack-banner>
      ${this.compact.value ? nothing : this.renderViewTabs()}
      <div
        class="pane-body"
        id=${this.compact.value ? nothing : "recipe-view"}
        role=${this.compact.value ? nothing : "tabpanel"}
        aria-labelledby=${this.compact.value ? nothing : `view-tab-${tree ? "tree" : "lanes"}`}
        @keydown=${this.onPaneKey}
      >
        ${
          tree
            ? html`<forge-recipe-tree
                .facts=${this.treeFacts}
                .slotOf=${this.slotOf}
                @forge-tree-open=${this.onTreeOpen}
              ></forge-recipe-tree>`
            : empty
              ? html`<div class="lane root" data-list="/steps">
                  <div class="empty-state">
                    <p><strong>This pipeline has no steps yet.</strong></p>
                    <p>
                      Search the operations pane and choose Add, or drag an operation here. Use Add
                      block for forks, subsections, conditions, repeats, variables, returns and
                      comments.
                    </p>
                  </div>
                  ${this.noInput.value ? html`<forge-welcome></forge-welcome>` : nothing}
                </div>`
              : this.renderLane("/steps", recipe.steps, null, false, "")
        }
      </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-recipe": ForgeRecipe;
  }
}
