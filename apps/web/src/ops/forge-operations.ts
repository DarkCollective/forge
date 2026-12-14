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
// Operations pane (UI.md section 2.3, WP 3.2): the catalogue grouped by category, favourites, fuzzy
// search, help and the way to put an operation into the recipe.
//
// Keyboard (documented here and in the shortcuts dialog):
//   Search box: type to filter; Down or Enter moves into the list (onto the first match, below "Suggested next");
//     Escape clears the search.
//   List (roving focus, role listbox): Up/Down move, Home/End first/last, PageUp/PageDown by 10,
//     Enter adds the operation to the recipe, F toggles its favourite, ? opens its full help (a
//     dialog: use-when line, examples with Try it, inverse, links; WP 6.13),
//     Escape hides the quick help and returns to the search box (Up from the first row does too).
//     Moving onto a row shows its quick help (a tooltip, text only).
//   Group headers are buttons (Tab reaches them, Enter or Space folds the group). In the browse view
//     the categories (and "Other") start folded; Favourites and User words start open. Only the rows of
//     open groups are in the list, so the arrow keys skip folded groups; with every group folded Down
//     from the search box lands on the first group header instead.
//   Type fit (fit.ts, WP 6.21) is a traffic light on every row: a filled disc (fits as is), a
//     half-filled disc plus a hint such as "text only if valid UTF-8" (a conversion happens and may
//     fail), a cross plus a dimmed row with the reason such as "needs a list" (cannot take the data).
//     `data-fit` is yes, converts or no. The marks are decorative; the hints are in the accessible name.
//   Content tier (content.ts, WP 6.28): the header says what the data is ("bytes (gzip data)"), and a row says
//     what its op expects ("Expects gzip data; this looks like PNG image"); failed input checks make a row
//     amber, a red is never changed. It loads lazily and runs 150 ms after the last change of the data.
//   "Suggested next" (suggest.ts, T58) is a group at the top, in both views: the operations that fit the data
//     here, green before amber and passed checks first, at most eight. It is a shortcut: the rows are also
//     in their own sections, and behave like every row (same keys, same accessible name).
//   "Fits the data" (toggle button, Tab reaches it) hides only the red operations (cannot take the data
//     at the end of the recipe); amber and green stay. Red rows stay addable when shown.
// The row's own star, help and add buttons are pointer and touch shortcuts: they are out of the Tab
// order, because every one of them has a key above. Dragging a row (pointer) drops it on the recipe.
//
// All catalogue text is rendered as text (CSP rule 6). Help is built by `help.ts`.
import { LitElement, css, html, nothing, svg } from "lit";
import type { TemplateResult } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import type { CatalogueOp } from "@forge/ops";
import { loadCatalogue } from "../catalogue.js";
import { dataHereNote } from "../io/table-model.js";
import { onViewersChanged } from "../io/viewers.js";
import { actions, store } from "../state/app.js";
import { activeDrag, beginPointerDrag, onDragChange, onDragHover } from "../state/dnd.js";
import { StoreController } from "../state/store-controller.js";
import type { AppState } from "../state/types.js";
import { conversionsOf } from "../recipe/slots.js";
import { fetchFragment } from "../packs/fragments.js";
import { getOfferController } from "../packs/offer/service.js";
import { PACKS } from "../packs/registry.generated.js";
import { safeStorage } from "../state/layout.js";
import { icons } from "../styles/icons.js";
import { baseStyles, paneStyles } from "../styles/shared.js";
import { checksLoader } from "./checks-loader.js";
import type { ChecksReady } from "./checks-data.js";
import {
  analyseContent,
  contentBytesAtEnd,
  contentHint,
  contentLevel,
  headerLine,
  sameSource,
} from "./content.js";
import type { ContentSource, ContentView } from "./content.js";
import {
  convertHint,
  dataFactsAtEnd,
  dataLabel,
  fitLevel,
  needOf,
  sameFacts,
  whyNotFit,
} from "./fit.js";
import type { DataFacts, DataTypeInput, FitLevel, KindConversion } from "./fit.js";
import { helpFor } from "./help.js";
import { helpLoader } from "./help-loader.js";
import { buildListModel } from "./group.js";
import { CORE, offPackNote, parseQuery, scopeLabel, toggleSource } from "./scope.js";
import type { ParsedQuery, Scope } from "./scope.js";
import { buildPool, createOffPackSource, loadScope, saveScope } from "./scope-search.js";
import type { OffPackSource, Pool } from "./scope-search.js";
import { rankSuggestions } from "./suggest.js";
import type { ListModel, ListSection } from "./group.js";
import {
  filterTables,
  hoverTarget,
  insertionAt,
  rowSpace,
  tableEntries,
  tableSummary,
  toGlobalOp,
  whichRow,
} from "./tables.js";
import type { Insertion, RowSpace, TableEntry } from "./tables.js";

const SEARCH_ID = "op-search";
const LIST_ID = "op-list";
const HELP_ID = "op-help";
const PAGE_STEP = 10;
const SCOPE_MENU_ID = "op-scope-menu";
const SCOPE_BUTTON_ID = "op-scope-button";

let offSource: OffPackSource | null = null;
/** The off-pack operations of this page: fetched on demand, kept apart from the catalogue in the store. */
function offPacks(): OffPackSource {
  offSource ??= createOffPackSource(PACKS, fetchFragment);
  return offSource;
}
/** The quiet time after the last change of the data before the content tier looks at it (WP 6.28). */
const CONTENT_DEBOUNCE_MS = 150;

/** The data at the end of the recipe, as the type fit and the content tier read it. */
function dataInput(s: AppState): DataTypeInput {
  return {
    recipe: s.recipe,
    bake: s.bake,
    ops: s.catalogue.status === "ready" ? s.catalogue.catalogue.ops : null,
    inputBytes: s.inputs.find((t) => t.id === s.activeInputId)?.bytes,
  };
}

/** Runs `fn` when the browser is idle (a short timeout where there is no idle callback). */
function whenIdle(fn: () => void): void {
  if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 1000 });
  else setTimeout(fn, 0);
}

const starIcon = (filled: boolean): TemplateResult =>
  svg`<svg viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>`;

/**
 * The mark of a fit level, decorative (the hint text carries the meaning). The shapes differ, so colour
 * is never the only signal: a filled disc (fits), a half-filled disc (converts), a cross (no).
 */
const fitMark = (level: FitLevel): TemplateResult => {
  switch (level) {
    case "fits":
      return svg`<svg class="mark fits" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><circle cx="6" cy="6" r="4.5" fill="currentColor"/></svg>`;
    case "converts":
      return svg`<svg class="mark converts" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6 1.5a4.5 4.5 0 0 0 0 9z" fill="currentColor"/></svg>`;
    case "no":
      return svg`<svg class="mark no" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 2.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
  }
};

/** Inputs that every operation of the library accepts without a conversion step. */
function takesText(op: CatalogueOp): boolean {
  return op.input === "bytes" || op.input === "str";
}

@customElement("forge-operations")
export class ForgeOperations extends LitElement {
  static override styles = [
    baseStyles,
    paneStyles,
    css`
      .tools {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        padding: var(--space-2) var(--space-3);
        flex: none;
        border-bottom: var(--border-width) solid var(--border);
      }
      .tools input {
        flex: 1;
        min-width: 0;
        width: 100%;
      }
      .scope-row {
        flex: none;
        padding: var(--space-1) var(--space-3);
        border-bottom: var(--border-width) solid var(--border);
        font-size: var(--text-sm);
      }
      .scope-toggle {
        display: inline-flex;
        align-items: center;
        gap: var(--space-1);
      }
      .scope-note {
        margin-inline-start: var(--space-2);
        font-size: var(--text-xs);
        color: var(--text-muted);
      }
      .scope-menu {
        margin-top: var(--space-1);
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
      }
      .scope-menu fieldset {
        margin: 0;
        padding: var(--space-1) var(--space-2);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
      }
      .scope-menu label {
        display: flex;
        align-items: center;
        gap: var(--space-1);
        min-height: var(--hit-min);
      }
      .scope-menu input[type="radio"],
      .scope-menu input[type="checkbox"] {
        min-height: 0;
        width: 1.1rem;
        height: 1.1rem;
        padding: 0;
      }
      .scroll {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 0 var(--space-2) var(--space-3);
      }
      .section {
        margin-top: var(--space-2);
      }
      .data-type {
        font-size: var(--text-xs);
        color: var(--text-muted);
      }
      .fit-row {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        padding: 0 var(--space-3) var(--space-2);
        flex: none;
        border-bottom: var(--border-width) solid var(--border);
      }
      .opt.unfit-here {
        color: var(--text-muted);
        border-inline-start: 0.25rem dashed var(--border-strong);
      }
      .type-badge {
        padding: 0 var(--space-1);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
      }
      .opt.unfit {
        color: var(--text-muted);
        border-inline-start: 0.25rem dashed var(--border-strong);
      }
      .mark {
        flex: none;
        align-self: center;
        width: 0.75rem;
        height: 0.75rem;
      }
      .mark.fits {
        color: var(--fit-yes);
      }
      .mark.converts {
        color: var(--fit-converts);
      }
      .mark.no {
        color: var(--fit-no);
      }
      .group-head {
        display: flex;
        align-items: center;
        min-height: 1.75rem;
        font-size: var(--text-xs);
        font-weight: var(--weight-bold);
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-muted);
      }
      .group-toggle {
        justify-content: flex-start;
        min-height: 1.75rem;
        min-width: 0;
        padding: 0 var(--space-1);
        border: 0;
        background: transparent;
        color: inherit;
        font-size: inherit;
        font-weight: inherit;
        letter-spacing: inherit;
        text-transform: inherit;
      }
      .group-toggle[aria-expanded="true"] {
        background: transparent;
        border-color: transparent;
      }
      .group-toggle:hover:not(:disabled) {
        background: var(--surface-2);
      }
      .group-toggle svg {
        width: 1em;
        height: 1em;
      }
      .count {
        font-weight: var(--weight-normal);
      }
      .hint,
      .empty {
        margin: var(--space-1) var(--space-2);
        font-size: var(--text-sm);
        color: var(--text-muted);
      }
      .row {
        display: flex;
        align-items: center;
        gap: var(--space-1);
        min-height: var(--hit-min);
        border-radius: var(--radius-s);
      }
      .row:hover {
        background: var(--surface-2);
      }
      .opt {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        column-gap: var(--space-2);
        padding: var(--space-1) var(--space-2);
        border-radius: var(--radius-s);
        cursor: grab;
        user-select: none;
        -webkit-user-select: none;
      }
      .name {
        font-family: var(--font-mono);
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
      }
      .vocab {
        font-size: var(--text-xs);
        color: var(--text-muted);
      }
      .row-hint {
        flex-basis: 100%;
        font-size: var(--text-xs);
        font-style: italic;
        color: var(--text-muted);
      }
      .row > button {
        flex: none;
        padding: 0;
        border-color: transparent;
        background: transparent;
      }
      .row > button:hover:not(:disabled) {
        background: var(--surface-3);
      }
      .row > button[aria-pressed="true"] {
        color: var(--accent);
        background: transparent;
        border-color: transparent;
      }
      .row > button[aria-expanded="true"] {
        background: var(--accent-soft);
      }
      .help[popover] {
        inset: auto;
        margin: 0;
        width: min(20rem, calc(100vw - 1rem));
        max-height: min(70vh, 30rem);
        overflow: auto;
        padding: var(--space-3);
        border: var(--border-width) solid var(--border-strong);
        border-radius: var(--radius-m);
        background: var(--surface);
        color: var(--text);
        box-shadow: var(--shadow-pop);
        font-size: var(--text-sm);
        line-height: var(--leading-body);
      }
      .help p {
        margin: var(--space-1) 0;
        overflow-wrap: anywhere;
      }
      .help h3 {
        margin: var(--space-3) 0 var(--space-1);
        font-size: var(--text-xs);
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-muted);
      }
      .help code {
        font-family: var(--font-mono);
        white-space: pre-wrap;
        overflow-wrap: anywhere;
      }
      .help dl {
        margin: 0;
      }
      .help dt {
        margin-top: var(--space-2);
        font-family: var(--font-mono);
        font-weight: var(--weight-bold);
        overflow-wrap: anywhere;
      }
      .help dd {
        margin: 0 0 0 var(--space-3);
        overflow-wrap: anywhere;
      }
      .label {
        font-weight: var(--weight-bold);
      }
    `,
  ];

  private readonly catalogue = new StoreController(this, store, (s) => s.catalogue);
  private readonly favourites = new StoreController(this, store, (s) => s.favourites);
  private readonly tabs = new StoreController(this, store, (s) => s.inputs);
  private readonly recipe = new StoreController(this, store, (s) => s.recipe);

  @state() private query = "";
  /** Where the search looks (T45). Remembered per browser. */
  @state() private scope: Scope = loadScope(offPacks().ids, safeStorage());
  @state() private scopeOpen = false;
  /** Bumped when a pack's operations have arrived, so the results are worked out again. */
  @state() private offLoaded = 0;
  private readonly packsState = new StoreController(this, store, (s) => s.packs.enabled);
  private readonly offLoading = new Set<string>();
  private readonly offFailed = new Set<string>();
  private readonly dataFacts = new StoreController(
    this,
    store,
    (s): DataFacts => dataFactsAtEnd(dataInput(s)),
    sameFacts,
  );
  /** "; decimal precision kept as text" when the value at the end is a table with such a column, else "". */
  private readonly decimalNote = new StoreController(this, store, (s): string => {
    const { bake } = dataInput(s);
    return bake.result !== null && bake.result.ok && !bake.stale
      ? dataHereNote(bake.result.output)
      : "";
  });
  /** The bytes the content tier looks at, or null when they are not known (WP 6.28). */
  private readonly contentSource = new StoreController(
    this,
    store,
    (s): ContentSource | null => {
      const input = dataInput(s);
      const bytes = contentBytesAtEnd(input);
      return bytes === null ? null : { bytes, utf8: dataFactsAtEnd(input).utf8 };
    },
    sameSource,
  );
  /** The content tier for `source`, computed after the debounce; null until the checks have loaded. */
  @state() private content: ContentView | null = null;
  private stopViewers: (() => void) | undefined;
  private stopHover: (() => void) | undefined;
  private stopDrag: (() => void) | undefined;
  /**
   * While an operation is dragged over a lane or a slot box of the recipe: the type of the data there. The rows are
   * then judged against it as well, so a slot lane offers what fits a table or relation input (RELIX-LANES.md
   * section 6). Null otherwise.
   */
  @state() private hover: Insertion | null = null;
  private contentTimer: ReturnType<typeof setTimeout> | undefined;
  private contentWanted: ContentSource | null | undefined;
  private contentCatalogue: unknown;
  private contentReady: ChecksReady | null = null;

  /** The user's open (true) or closed (false) choice per section id; no entry = the default. */
  @state() private overrides: ReadonlyMap<string, boolean> = new Map();
  /** "Fits the data" is on: operations that cannot take the data at the end of the recipe are hidden. */
  @state() private fitOnly = false;
  /** Index into the visible rows of the row that holds the roving tab stop. */
  @state() private cursor = 0;
  /** Index of the row whose help is shown, or null. */
  @state() private helpIndex: number | null = null;

  @query(`#${SEARCH_ID}`) private readonly searchEl!: HTMLInputElement | null;
  @query(`#${HELP_ID}`) private readonly helpEl!: HTMLElement | null;
  @query(".scroll") private readonly scrollEl!: HTMLElement | null;

  /** Move focus to the pane's main control (called by the shell's pane shortcuts). */
  focusPrimary(): void {
    if (this.searchEl) this.searchEl.focus();
    else this.renderRoot.querySelector<HTMLElement>("h2")?.focus();
  }

  private currentModel(): ListModel | null {
    const cat = this.catalogue.value;
    if (cat.status !== "ready") return null;
    const { type, utf8 } = this.dataFacts.value;
    const conversions = this.conversions();
    const keep = this.fitOnly
      ? (op: CatalogueOp) => fitLevel(needOf(op), type, utf8, conversions) !== "no"
      : undefined;
    return buildListModel(
      this.pool().ops,
      this.favourites.value,
      this.searchText(),
      this.overrides,
      keep,
      rankSuggestions(cat.catalogue.ops, this.dataFacts.value, this.contentView(), conversions),
      this.packOnly(),
    );
  }

  private parsed(): ParsedQuery {
    return parseQuery(this.query, offPacks().ids);
  }

  /** A query of `pack:` words only lists every operation of those sources. */
  private packOnly(): boolean {
    return this.searchText() === "" && this.parsed().sources.length > 0;
  }

  /** The query without its `pack:` words: what is scored. */
  private searchText(): string {
    return this.parsed().text.trim();
  }

  /** What the search looks at. Browsing is not scoped: the pool is the catalogue. */
  private pool(): Pool {
    const cat = this.catalogue.value;
    if (cat.status !== "ready") return { ops: [], off: new Map(), missing: [] };
    if (this.searchText() === "" && !this.packOnly())
      return { ops: cat.catalogue.ops, off: new Map(), missing: [] };
    const key = [cat.catalogue, this.query, this.scope, this.packsState.value, this.offLoaded];
    const memo = this.poolMemo;
    if (memo !== null && memo.key.every((k, i) => k === key[i])) return memo.pool;
    const pool = buildPool(
      cat.catalogue.ops,
      this.parsed(),
      this.scope,
      this.packsState.value,
      offPacks(),
    );
    this.poolMemo = { key, pool };
    return pool;
  }
  private poolMemo: { key: unknown[]; pool: Pool } | null = null;

  /** Fetches the fragments of the packs that are off and in scope, once each; the results appear as they arrive. */
  private fetchOffPacks(): void {
    const source = offPacks();
    for (const id of this.pool().missing) {
      if (this.offLoading.has(id) || this.offFailed.has(id)) continue;
      this.offLoading.add(id);
      source
        .load(id)
        .then(() => {
          this.offLoading.delete(id);
          this.offLoaded++;
        })
        .catch(() => {
          this.offLoading.delete(id);
          this.offFailed.add(id);
          this.offLoaded++;
          actions.announce(`Could not load the operations of the ${source.nameOf(id)} pack.`);
        });
    }
  }

  protected override willUpdate(): void {
    this.fetchOffPacks();
  }

  /** The "Data here" line; while an operation is dragged over a lane or slot it also says what the data is there. */
  private dataTypeText(): string {
    const line = `Data here: ${headerLine(this.dataFacts.value, this.contentView())}${this.decimalNote.value}`;
    const here = this.hover;
    return here === null ? line : `${line}. Over ${here.label}: ${dataLabel(here.type)}`;
  }

  /** The conversions the catalogue declares (a table lifts into a relation, a relation runs into a table). */
  private conversions(): KindConversion[] {
    const cat = this.catalogue.value;
    return cat.status === "ready" ? conversionsOf(cat.catalogue.conversions) : [];
  }

  /** The tables on show: the input tabs and saved relations, all of them, or those that match the search. */
  private shownTables(): TableEntry[] {
    const cat = this.catalogue.value;
    if (cat.status !== "ready") return [];
    const all = tableEntries(this.tabs.value, cat.catalogue.ops, this.recipe.value);
    return filterTables(all, this.searchText());
  }

  /** Whether the Tables group is open: always in a search (it then holds only matches), else as the user left it. */
  private tablesOpen(): boolean {
    return this.searchText() !== "" || this.packOnly() || (this.overrides.get("tables") ?? true);
  }

  /** The table rows in the keyboard sequence: none while the group is folded. */
  private tableRows(): TableEntry[] {
    return this.tablesOpen() ? this.shownTables() : [];
  }

  /** The number of rows the arrow keys pass: operations and tables. */
  private rowCount(): number {
    return (this.currentModel()?.visible.length ?? 0) + this.tableRows().length;
  }

  /** The pointer is over `el` (a lane or a slot box of the recipe) during a drag: judge the rows there too. */
  private onHover(el: Element | null): void {
    const target = el instanceof HTMLElement ? hoverTarget(el) : null;
    const drag = activeDrag();
    const cat = this.catalogue.value;
    let next: Insertion | null = null;
    if (target !== null && drag?.type === "op" && cat.status === "ready") {
      next = insertionAt(store.get().recipe, target, cat.catalogue.ops);
    }
    const was = this.hover;
    if (
      next === null
        ? was !== null
        : was === null || was.type !== next.type || was.label !== next.label
    ) {
      this.hover = next;
    }
  }

  protected override updated(): void {
    this.syncHelp();
    this.syncContent();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // A lazy viewer that has arrived states the shape of its values ("4 columns, 250 rows"): the facts
    // cached above were computed before it and are read again.
    this.stopViewers = onViewersChanged(() => this.dataFacts.refresh());
    this.stopHover = onDragHover((el) => this.onHover(el));
    this.stopDrag = onDragChange((payload) => {
      if (payload === null) this.hover = null;
    });
  }

  override disconnectedCallback(): void {
    this.stopViewers?.();
    this.stopViewers = undefined;
    this.stopHover?.();
    this.stopHover = undefined;
    this.stopDrag?.();
    this.stopDrag = undefined;
    clearTimeout(this.contentTimer);
    this.contentWanted = undefined;
    super.disconnectedCallback();
  }

  /** Schedules the content tier when the data or the catalogue changed: 150 ms after the last change. */
  private syncContent(): void {
    const cat = this.catalogue.value;
    if (cat.status !== "ready") return;
    const source = this.contentSource.value;
    if (source === this.contentWanted && cat.catalogue === this.contentCatalogue) return;
    this.contentWanted = source;
    this.contentCatalogue = cat.catalogue;
    clearTimeout(this.contentTimer);
    // No known bytes: nothing to look at, and the old result must not be shown for other data.
    if (source === null) {
      if (this.content !== null) this.content = null;
      return;
    }
    this.contentTimer = setTimeout(() => void this.refreshContent(), CONTENT_DEBOUNCE_MS);
  }

  private async refreshContent(): Promise<void> {
    const cat = this.catalogue.value;
    const source = this.contentWanted;
    if (cat.status !== "ready" || source === null || source === undefined) return;
    if (this.contentReady === null) {
      this.contentReady = checksLoader.cached(cat.catalogue);
      if (this.contentReady === null) {
        // The first load waits for an idle moment: the checks are never part of start-up.
        await new Promise<void>((resolve) => whenIdle(resolve));
        try {
          this.contentReady = await checksLoader.load(cat.catalogue);
        } catch {
          return; // not cached: the 6.21 result stays, and the next change of the data tries again
        }
      }
    }
    if (this.contentWanted !== source || this.contentCatalogue !== cat.catalogue) return;
    this.content = analyseContent(source, this.contentReady.index, this.contentReady.evaluator);
  }

  /** The content tier applies only to bytes (the checks are about bytes). */
  private contentView(): ContentView | null {
    return this.dataFacts.value.type === "bytes" ? this.content : null;
  }

  protected override render() {
    const cat = this.catalogue.value;
    const model = this.currentModel();
    const tables = this.tableRows();
    const space = rowSpace(model, tables.length);
    const count = (model?.visible.length ?? 0) + tables.length;
    const cursor = Math.min(this.cursor, Math.max(0, count - 1));
    const helpRef = this.helpIndex === null ? null : whichRow(space, this.helpIndex);
    const helpOp =
      model !== null && helpRef?.kind === "op" ? model.visible[helpRef.index] : undefined;

    return html`
      <header class="pane-head">
        <h2 tabindex="-1">Operations</h2>
        ${
          cat.status === "ready"
            ? html`<span class="data-type" id="op-data-type">${this.dataTypeText()}</span>`
            : nothing
        }
      </header>
      <div class="tools">
        <label class="sr-only" for=${SEARCH_ID}>Search operations</label>
        <input
          id=${SEARCH_ID}
          type="search"
          autocomplete="off"
          spellcheck="false"
          placeholder="Search by name, alias or description"
          aria-controls=${LIST_ID}
          .value=${this.query}
          @input=${this.onQueryInput}
          @keydown=${this.onSearchKey}
        />
      </div>
      <div class="fit-row">
        <button
          type="button"
          class="fit-toggle"
          aria-pressed=${this.fitOnly ? "true" : "false"}
          aria-describedby="op-data-type"
          @click=${this.toggleFit}
        >
          Fits the data
        </button>
      </div>
      ${this.renderScope()}
      <div class="scroll" @focusout=${this.onScrollFocusOut}>
        ${this.renderBody(cat.status, model, cursor, space)}
      </div>
      <p class="sr-only" role="status">${this.statusText(model)}</p>
      <div id=${HELP_ID} popover="manual" role="tooltip" class="help">
        ${helpOp === undefined ? nothing : this.renderHelp(helpOp)}
      </div>
    `;
  }

  private scopeName(scope: Scope = this.scope): string {
    return scopeLabel(scope, (id) => offPacks().nameOf(id));
  }

  /** The control beside the search: a button with the scope's name that opens the choice (UI.md section 2.3). */
  private renderScope(): TemplateResult | typeof nothing {
    const source = offPacks();
    if (source.ids.length === 0) return nothing;
    const parsed = this.parsed();
    const kind = this.scope.kind;
    const chosen = this.scope.kind === "some" ? this.scope.sources : [];
    const radio = (value: Scope["kind"], text: string): TemplateResult =>
      html`<label
        ><input
          type="radio"
          name="op-scope"
          .checked=${kind === value}
          @change=${() => this.setScope(value === "some" ? { kind: "some", sources: [CORE] } : { kind: value })}
        />${text}</label
      >`;
    return html`<div class="scope-row">
      <button
        type="button"
        id=${SCOPE_BUTTON_ID}
        class="scope-toggle"
        aria-expanded=${this.scopeOpen ? "true" : "false"}
        aria-controls=${SCOPE_MENU_ID}
        @click=${() => (this.scopeOpen = !this.scopeOpen)}
      >
        Search in: ${this.scopeName()} ${this.scopeOpen ? icons.chevronDown : icons.chevronRight}
      </button>
      ${
        parsed.sources.length > 0
          ? html`<span class="scope-note"
              >pack: in the search overrides
              this${
                parsed.unknown.length > 0 ? `; no pack called ${parsed.unknown.join(", ")}` : ""
              }</span
            >`
          : nothing
      }
      ${
        this.scopeOpen
          ? html`<div id=${SCOPE_MENU_ID} class="scope-menu" @keydown=${this.onScopeKey}>
              <div role="radiogroup" aria-label="Search scope">
                ${radio("enabled", "Turned on")} ${radio("all", "All packs")}
                ${radio("some", "Specific packs")}
              </div>
              ${
                kind === "some"
                  ? html`<fieldset>
                      <legend>Search in these</legend>
                      ${[CORE, ...source.ids].map(
                        (id) =>
                          html`<label
                            ><input
                              type="checkbox"
                              .checked=${chosen.includes(id)}
                              @change=${() => this.setScope(toggleSource(this.scope, id, source.ids))}
                            />${id === CORE ? "Core" : source.nameOf(id)}</label
                          >`,
                      )}
                    </fieldset>`
                  : nothing
              }
            </div>`
          : nothing
      }
    </div>`;
  }

  private readonly onScopeKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    this.scopeOpen = false;
    this.renderRoot.querySelector<HTMLElement>(`#${SCOPE_BUTTON_ID}`)?.focus();
  };

  private setScope(scope: Scope): void {
    this.scope = scope;
    this.offFailed.clear();
    this.cursor = this.entryIndex();
    this.helpIndex = null;
    saveScope(scope, safeStorage());
    actions.announce(`Searching in: ${this.scopeName(scope)}`);
  }

  private statusText(model: ListModel | null): string {
    if (model === null || model.mode !== "search") return "";
    if (this.pool().missing.some((id) => this.offLoading.has(id)))
      return "Loading pack operations...";
    if (model.total === 0 && model.hidden > 0) return this.hiddenText(model);
    if (model.total === 0) return `No operations match "${this.query.trim()}".`;
    return model.total === 1 ? "1 operation found." : `${model.total} operations found.`;
  }

  private hiddenText(model: ListModel): string {
    const n = model.hidden;
    return n === 1
      ? "1 match hidden because it does not fit the data"
      : `${n} matches hidden because they do not fit the data`;
  }

  private renderBody(
    status: string,
    model: ListModel | null,
    cursor: number,
    space: RowSpace,
  ): TemplateResult | typeof nothing {
    if (status === "loading") {
      return html`<p class="empty" role="status">Loading operations...</p>`;
    }
    if (status === "error") {
      const cat = this.catalogue.value;
      const message = cat.status === "error" ? cat.message : "unknown error";
      return html`<p class="empty" role="alert">Could not load the operations: ${message}</p>
        <div class="empty">
          <button type="button" @click=${() => loadCatalogue(actions, store)}>Try again</button>
        </div>`;
    }
    if (model === null) return nothing;
    const found = this.shownTables();
    if (model.mode === "search" && model.visible.length === 0 && found.length === 0) {
      if (model.hidden > 0) {
        return html`<p class="empty">
          ${this.hiddenText(model)}. Turn off "Fits the data" to see them.
        </p>`;
      }
      return html`<p class="empty">
        No operations match "${this.query.trim()}". Check the spelling, or clear the search.
      </p>`;
    }
    if (model.mode === "browse" && model.total === 0) {
      return model.hidden > 0
        ? html`<p class="empty">
            ${model.hidden} operations hidden because they do not fit the data. Turn off "Fits the
            data" to see them.
          </p>`
        : html`<p class="empty">The catalogue has no operations.</p>`;
    }
    // The Tables group sits under "Suggested next" (a shortcut) and above every browse group.
    const tablesAt = model.sections[0]?.kind === "suggested" ? 1 : 0;
    const parts: (TemplateResult | typeof nothing)[] = model.sections.map((section, index) =>
      this.renderSection(section, index, cursor, space),
    );
    parts.splice(tablesAt, 0, this.renderTables(found, cursor, space));
    return html`<div id=${LIST_ID} role="group" aria-label="Operations">${parts}</div>`;
  }

  private renderSection(
    section: ListSection,
    index: number,
    cursor: number,
    space: RowSpace,
  ): TemplateResult {
    const headId = `op-section-${index}`;
    const bodyId = `op-section-body-${index}`;
    const open = !section.collapsed;
    const rows = section.ops.map((op, i) =>
      this.renderRow(op, toGlobalOp(space, section.start + i), cursor, section.kind),
    );
    let body: TemplateResult | typeof nothing = nothing;
    if (open) {
      const empty =
        section.kind === "favourites" && section.ops.length === 0
          ? html`<p class="hint">Star an operation, or press F on it, to keep it here.</p>`
          : nothing;
      // One listbox per category: a listbox may own only options, so the category buttons stay outside it.
      body = html`<div id=${bodyId} class="group-body">
        ${empty}${
          rows.length === 0
            ? nothing
            : html`<div role="listbox" aria-labelledby=${headId}>${rows}</div>`
        }
      </div>`;
    }
    return html`<div class="section" data-kind=${section.kind}>
      <div class="group-head" role="presentation">
        ${
          section.collapsible
            ? html`<button
                type="button"
                class="group-toggle"
                aria-expanded=${open ? "true" : "false"}
                aria-controls=${bodyId}
                @click=${() => this.toggleSection(section.id, open)}
              >
                ${open ? icons.chevronDown : icons.chevronRight}
                <span id=${headId}>${section.title}</span>
                <span class="count">(${section.ops.length})</span>
              </button>`
            : html`<span id=${headId}
                >${section.title} <span class="count">(${section.ops.length})</span></span
              >`
        }
      </div>
      ${body}
    </div>`;
  }

  /** The Tables group: input tabs and saved relations, each with the type it shows (RELIX-LANES.md sections 4 and 6). */
  private renderTables(
    found: TableEntry[],
    cursor: number,
    space: RowSpace,
  ): TemplateResult | typeof nothing {
    if (found.length === 0) return nothing;
    const searching = this.searchText() !== "" || this.packOnly();
    const open = this.tablesOpen();
    const collapsible = !searching;
    const rows = open ? found.map((t, i) => this.renderTable(t, space.at + i, cursor)) : [];
    return html`<div class="section" data-kind="tables">
      <div class="group-head" role="presentation">
        ${
          collapsible
            ? html`<button
                type="button"
                class="group-toggle"
                aria-expanded=${open ? "true" : "false"}
                aria-controls="op-section-body-tables"
                @click=${() => this.toggleSection("tables", open)}
              >
                ${open ? icons.chevronDown : icons.chevronRight}
                <span id="op-section-tables">Tables</span>
                <span class="count">(${found.length})</span>
              </button>`
            : html`<span id="op-section-tables"
                >Tables <span class="count">(${found.length})</span></span
              >`
        }
      </div>
      ${
        open
          ? html`<div id="op-section-body-tables" class="group-body">
              <div role="listbox" aria-labelledby="op-section-tables">${rows}</div>
            </div>`
          : nothing
      }
    </div>`;
  }

  private renderTable(entry: TableEntry, index: number, cursor: number): TemplateResult {
    return html`<div class="row">
      <div
        id=${`op-row-${index}`}
        role="option"
        class="opt table-opt"
        data-table=${entry.name}
        data-table-kind=${entry.kind}
        tabindex=${index === cursor ? "0" : "-1"}
        aria-keyshortcuts="Enter"
        aria-label=${`${entry.name}, ${tableSummary(entry)}`}
        title=${`${entry.name}: click or press Enter to add it at the end of the main line, or drag it to a gap or a side`}
        @focus=${() => this.onRowFocus(index)}
        @keydown=${(e: KeyboardEvent) => this.onRowKey(e, index, { table: entry })}
        @dblclick=${() => this.addTable(entry)}
        @click=${(e: MouseEvent) => {
          if (e.detail === 0) this.addTable(entry);
        }}
        @pointerdown=${(e: PointerEvent) =>
          beginPointerDrag(e, { type: "table", step: entry.step, label: entry.name }, entry.name)}
      >
        <span class="name">${entry.name}</span>
        <span class="vocab type-badge">${entry.badge ?? "type unknown"}</span>
        <span class="row-hint"
          >${entry.kind === "tab" ? "input tab" : "saved relation"}${
            entry.used ? ", read by this pipeline" : ""
          }</span
        >
      </div>
      <button
        type="button"
        class="icon"
        tabindex="-1"
        aria-hidden="true"
        aria-label=${`Add ${entry.name} to the pipeline`}
        @click=${() => this.addTable(entry)}
      >
        ${icons.plus}
      </button>
    </div>`;
  }

  private renderRow(
    op: CatalogueOp,
    index: number,
    cursor: number,
    kind: ListSection["kind"],
  ): TemplateResult {
    const favourite = this.favourites.value.includes(op.qname);
    const showingHelp = this.helpIndex === index;
    const { type, utf8 } = this.dataFacts.value;
    const conversions = this.conversions();
    const need = needOf(op);
    const fit = fitLevel(need, type, utf8, conversions);
    const why = whyNotFit(need, type, utf8, conversions);
    // During a drag over a lane or slot: does it fit the data there? A dashed edge as well as the dimming.
    const here =
      this.hover === null ? null : fitLevel(need, this.hover.type, "unknown", conversions);
    // A red stays red and says why; otherwise the content tier may turn a pass into "expects" and a fail amber.
    const note = fit === "no" ? undefined : this.contentView()?.rows.get(op.qname);
    const level = contentLevel(fit, note);
    const converts = contentHint(note, convertHint(need, type, utf8, conversions));
    const dataFit = level === "fits" ? "yes" : level;
    const offId = this.pool().off.get(op.qname);
    const offNote = offId === undefined ? "" : offPackNote(offPacks().nameOf(offId));
    let hint: TemplateResult | typeof nothing = nothing;
    if (offNote !== "")
      hint = html`<span class="row-hint">${offNote}${why === "" ? "" : `; ${why}`}</span>`;
    else if (why !== "") hint = html`<span class="row-hint">${why}</span>`;
    else if (converts !== "") hint = html`<span class="row-hint">${converts}</span>`;
    else if (!takesText(op)) hint = html`<span class="row-hint">takes ${op.input}</span>`;
    return html`<div
      class="row"
      @pointerenter=${() => this.peekHelp(index)}
      @pointerleave=${() => this.leaveHelp(index)}
    >
      <div
        id=${`op-row-${index}`}
        role="option"
        class=${level === "no" ? "opt unfit" : here === "no" ? "opt unfit-here" : "opt"}
        data-fit=${dataFit}
        data-fit-here=${here ?? nothing}
        tabindex=${index === cursor ? "0" : "-1"}
        aria-keyshortcuts="Enter F ?"
        aria-describedby=${showingHelp ? HELP_ID : nothing}
        title=${offNote === "" ? op.qname : `${op.qname}: ${offNote}, which is turned off. Adding it asks first.`}
        @focus=${() => this.onRowFocus(index)}
        @keydown=${(e: KeyboardEvent) => this.onRowKey(e, index, { op })}
        @dblclick=${() => this.add(op)}
        @click=${(e: MouseEvent) => {
          // A click with no pointer position is a screen reader or voice activation of the option.
          if (e.detail === 0) this.add(op);
        }}
        @pointerdown=${(e: PointerEvent) =>
          offId === undefined
            ? beginPointerDrag(e, { type: "op", op: op.qname }, op.name)
            : this.offerOnDrag(e, op)}
      >
        ${fitMark(level)}
        <span class="name">${op.name}</span>
        <span class="vocab"
          >${kind === "vocab" ? (op.category ?? op.vocab).replace(/^Relix:\s*/, "") : op.vocab}</span
        >
        ${hint}
      </div>
      <button
        type="button"
        class="icon"
        tabindex="-1"
        aria-hidden="true"
        aria-pressed=${favourite ? "true" : "false"}
        aria-label=${`${favourite ? "Remove" : "Add"} ${op.qname} ${favourite ? "from" : "to"} favourites`}
        @click=${() => this.toggleFavourite(op)}
      >
        ${starIcon(favourite)}
      </button>
      <button
        type="button"
        class="icon"
        tabindex="-1"
        aria-hidden="true"
        aria-haspopup="dialog"
        aria-label=${`Help for ${op.qname}`}
        @click=${() => this.openHelp(op)}
      >
        ?
      </button>
      <button
        type="button"
        class="icon"
        tabindex="-1"
        aria-hidden="true"
        aria-label=${`Add ${op.qname} to the pipeline`}
        @click=${() => this.add(op)}
      >
        ${icons.plus}
      </button>
    </div>`;
  }

  private renderHelp(op: CatalogueOp): TemplateResult {
    const h = helpFor(op);
    const cat = this.catalogue.value;
    const extra =
      cat.status === "ready" ? helpLoader.cached(cat.catalogue)?.get(op.qname) : undefined;
    return html`
      <p><code>${h.qname}</code></p>
      ${extra?.useWhen ? html`<p><span class="label">Use this when:</span> ${extra.useWhen}</p>` : nothing}
      ${h.effect === "" ? nothing : html`<p><code>${h.effect}</code></p>`}
      ${h.doc === null || h.doc === "" ? nothing : html`<p>${h.doc}</p>`}
      <p class="muted">${h.signature}</p>
      ${h.aliases === "" ? nothing : html`<p><span class="label">Aliases:</span> ${h.aliases}</p>`}
      ${h.seeAlso === "" ? nothing : html`<p><span class="label">See also:</span> ${h.seeAlso}</p>`}
      <h3>Parameters</h3>
      ${
        h.params.length === 0
          ? html`<p class="muted">No parameters.</p>`
          : html`<dl>
              ${h.params.map(
                (p) =>
                  html`<dt>${p.name}</dt>
                    <dd>${p.summary}${p.doc === null ? nothing : html`. ${p.doc}`}</dd>`,
              )}
            </dl>`
      }
      <p class="muted">Press ? for examples, links and the full help.</p>
    `;
  }

  // ---- actions ---------------------------------------------------------------------------------

  /**
   * The row the search box hands over to: the first match of a search, so that "type, Enter, Enter" adds the
   * best match as it always did, even though "Suggested next" sits above the results. Otherwise the first row.
   */
  private entryIndex(): number {
    const model = this.currentModel();
    if (model === null || model.mode !== "search") return 0;
    const results = model.sections.find((s) => s.kind === "results");
    if (results === undefined) return 0;
    return toGlobalOp(rowSpace(model, this.tableRows().length), results.start);
  }

  private readonly onQueryInput = (e: Event): void => {
    this.query = (e.target as HTMLInputElement).value;
    this.cursor = this.entryIndex();
    this.helpIndex = null;
  };

  private readonly onSearchKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && this.query !== "") {
      e.preventDefault();
      this.clearQuery();
    } else if ((e.key === "ArrowDown" || e.key === "Enter") && !e.altKey) {
      e.preventDefault();
      if (this.rowCount() === 0) {
        // Every group is folded: the first group header is the next stop.
        this.renderRoot.querySelector<HTMLElement>(".group-toggle")?.focus();
      } else this.focusRow(this.entryIndex());
    }
  };

  private readonly clearQuery = (): void => {
    this.query = "";
    this.cursor = 0;
    this.helpIndex = null;
    this.searchEl?.focus();
  };

  private toggleSection(id: string, wasOpen: boolean): void {
    const next = new Map(this.overrides);
    next.set(id, !wasOpen);
    this.overrides = next;
  }

  private readonly toggleFit = (): void => {
    this.fitOnly = !this.fitOnly;
    this.cursor = this.entryIndex();
    this.helpIndex = null;
    actions.announce(
      this.fitOnly ? "Showing only operations that fit the data" : "Showing all operations",
    );
  };

  private add(op: CatalogueOp): void {
    if (this.pool().off.has(op.qname)) {
      this.offerFor(op);
      return;
    }
    actions.addOp(op.qname);
    actions.announce(`Added ${op.qname} to the pipeline`);
  }

  /** An operation of a pack that is off: the enable offer is the only way in. The operation is added after Turn on. */
  private offerFor(op: CatalogueOp): void {
    getOfferController().offerForOp(op.qname, () => {
      actions.addOp(op.qname);
      actions.announce(`Added ${op.qname} to the pipeline`);
    });
  }

  /** Dragging such a row does not drop it anywhere: once the pointer has moved, the offer opens instead. */
  private offerOnDrag(e: PointerEvent, op: CatalogueOp): void {
    if (e.button !== 0) return;
    const { clientX, clientY } = e;
    const stop = (): void => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
    };
    const move = (m: PointerEvent): void => {
      if (Math.hypot(m.clientX - clientX, m.clientY - clientY) < 5) return;
      stop();
      this.offerFor(op);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
  }

  /**
   * A table adds itself at the end of the main line, as a drop on the last gap does (RELIX-LANES.md section 4.2): the
   * source of an empty recipe, else a join with the data above on the left and the table on the right. The edit
   * announces itself.
   */
  private addTable(entry: TableEntry): void {
    const at = store.get().recipe.steps.length;
    actions.dropTable("/steps", at, entry.step);
  }

  private toggleFavourite(op: CatalogueOp): void {
    const was = store.get().favourites.includes(op.qname);
    actions.toggleFavourite(op.qname);
    actions.announce(
      was ? `Removed ${op.qname} from favourites` : `Added ${op.qname} to favourites`,
    );
  }

  private peekHelp(index: number): void {
    this.helpIndex = index;
  }

  private leaveHelp(index: number): void {
    if (this.helpIndex === index && !this.rowHasFocus(index)) this.helpIndex = null;
  }

  private rowHasFocus(index: number): boolean {
    const row = this.renderRoot.querySelector(`#op-row-${index}`);
    return row !== null && row === this.shadowRoot?.activeElement;
  }

  /** Open the full help dialog (the shared "op-help" dialog; the quick tooltip goes away). */
  private openHelp(op: CatalogueOp): void {
    this.helpIndex = null;
    actions.openOpHelp(op.qname);
  }

  private onRowFocus(index: number): void {
    this.cursor = index;
    this.helpIndex = index;
  }

  /** Focus left the list: the help that followed the focus goes with it. */
  private onScrollFocusOut(e: FocusEvent): void {
    const next = e.relatedTarget;
    if (next instanceof Node && this.scrollEl?.contains(next)) return;
    this.helpIndex = null;
  }

  private focusRow(index: number): void {
    const count = this.rowCount();
    if (count === 0) return;
    const target = Math.min(Math.max(0, index), count - 1);
    this.cursor = target;
    void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLElement>(`#op-row-${target}`)?.focus();
    });
  }

  private onRowKey(
    e: KeyboardEvent,
    index: number,
    row: { op: CatalogueOp } | { table: TableEntry },
  ): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const count = this.rowCount();
    const op = "op" in row ? row.op : null;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        this.focusRow(index + 1);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (index === 0) this.searchEl?.focus();
        else this.focusRow(index - 1);
        break;
      case "Home":
        e.preventDefault();
        this.focusRow(0);
        break;
      case "End":
        e.preventDefault();
        this.focusRow(count - 1);
        break;
      case "PageDown":
        e.preventDefault();
        this.focusRow(index + PAGE_STEP);
        break;
      case "PageUp":
        e.preventDefault();
        this.focusRow(index - PAGE_STEP);
        break;
      case "Enter":
        e.preventDefault();
        if (op !== null) this.add(op);
        else if ("table" in row) this.addTable(row.table);
        break;
      case "f":
      case "F":
        e.preventDefault();
        if (op !== null) this.toggleFavourite(op);
        break;
      case "?":
        e.preventDefault();
        if (op !== null) this.openHelp(op);
        break;
      case "Escape":
        // Leaves the list for the search box (closing any help); a second Escape clears the search.
        e.preventDefault();
        this.helpIndex = null;
        this.searchEl?.focus();
        break;
      default:
        break;
    }
  }

  /** Show or hide the help popover to match `helpIndex`, and place it beside its row. */
  private syncHelp(): void {
    const el = this.helpEl;
    if (!el) return;
    const model = this.currentModel();
    const index = this.helpIndex;
    // Only an operation has help; a table row shows none.
    const ref = index === null ? null : whichRow(rowSpace(model, this.tableRows().length), index);
    const row =
      model !== null && index !== null && ref?.kind === "op" && ref.index < model.visible.length
        ? this.renderRoot.querySelector<HTMLElement>(`#op-row-${index}`)?.closest(".row")
        : null;
    if (!(row instanceof HTMLElement)) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    try {
      if (!el.matches(":popover-open")) el.showPopover();
    } catch {
      return;
    }
    const rect = row.getBoundingClientRect();
    const height = el.offsetHeight;
    const width = el.offsetWidth;
    const pane = this.getBoundingClientRect();
    let top: number;
    let left: number;
    if (pane.right + 4 + width <= window.innerWidth - 8) {
      // Beside the pane, level with the row, so the list stays readable and the help covers no row.
      top = Math.min(Math.max(8, rect.top), Math.max(8, window.innerHeight - height - 8));
      left = pane.right + 4;
    } else {
      // No room beside the pane (narrow or compact layout): below the row, or above it near the bottom.
      top = rect.bottom + 4;
      if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
      left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    }
    el.style.setProperty("top", `${top}px`);
    el.style.setProperty("left", `${left}px`);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-operations": ForgeOperations;
  }
}
