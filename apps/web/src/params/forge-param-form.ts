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
import { LitElement, css, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import type { ParamSpec } from "@forge/lang";
import type { CatalogueOp } from "@forge/ops";
import { RECALL_OP, RECALL_PARAM, RECIPE_LIMITS, isVariableRef } from "@forge/recipe";
import type { RecipeIssue } from "@forge/recipe";
import type { BakeResult } from "@forge/worker";
import {
  getHelper,
  hasHelper,
  loadHelper,
  onHelpersChanged,
  registerHelperLoader,
} from "../packs/helpers.js";
import { openGridEditor } from "../grid/open.js";
import type {
  GridFormat,
  HelperCompletion,
  HelperContext,
  ParamHelper,
} from "../packs/page-types.js";
import { actions, store } from "../state/app.js";
import { getStep } from "../state/recipe-ops.js";
import { StoreController } from "../state/store-controller.js";
import { baseStyles } from "../styles/shared.js";
import {
  constraintHint,
  defaultText,
  encodingChoices,
  encodingOf,
  isEncoded,
  isNumeric,
  stepNumberText,
  textToValue,
  valueToText,
} from "./convert.js";
import { completesWith } from "./complete-label.js";
import { bakeController } from "../bake/service.js";
import { ExtChecker, countText, inputsFor, spanOf, type ExtStatus } from "./ext-check.js";
import {
  FailureAnnouncer,
  applyCompletion,
  columnsGroups,
  groupText,
  countOffer,
  countStateOf,
  isIdentifierChar,
  nextActive,
  rowsText,
  type CountOffer,
  type CountState,
} from "./ext-columns.js";
import { describeIssue, paramIssues } from "./issues.js";
import {
  firstRef,
  modeOf,
  pickerOptions,
  refName,
  refPathOf,
  refWith,
  optionValue,
  refOfOption,
  variableChoices,
  valueAfterSwitchBack,
} from "./registers.js";
import type { VariableChoice } from "./registers.js";
import { getVariableStore } from "../variables/instance.js";

/** Debounce for typing; selects, checkboxes and resets write immediately (UI.md WP 3.4). */
const TYPING_DEBOUNCE_MS = 150;

/**
 * What the user has typed into a text-like field, kept next to the committed value.
 *
 * Raw text versus committed JSON value: the store holds only the committed value (`node.params[name]`,
 * see `convert.ts` `textToValue`). Parsing is lossy and normalising ("1." -> 1, "007" -> 7), so while a
 * field is being edited we remember the exact text and keep showing it. A draft is dropped (and the
 * field shows the stored value again) when
 *   * the stored value changes behind our back (undo, redo, reset, another editor): `committed` no
 *     longer equals the stored value;
 *   * the field loses focus and the validator reports nothing for it (the canonical form is shown).
 * A draft whose value the validator rejects survives blur, so the user keeps what they typed.
 */
interface Draft {
  text: string;
  /** The value we last wrote for this text (`pending` until the debounce fires). */
  committed: unknown;
  pending: boolean;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The parameter form of one op step, generated from the catalogue. `path` is the JSON pointer of the
 * op node ("/steps/0", or "/steps/2/test" for an if-test). Validity comes only from `state.issues`.
 */
@customElement("forge-param-form")
export class ForgeParamForm extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: block;
      }
      form,
      .fields {
        display: flex;
        flex-direction: column;
        gap: var(--space-3);
        margin: 0;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
        min-width: 0;
      }
      .head {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        flex-wrap: wrap;
      }
      .head label,
      .check label {
        font-weight: var(--weight-medium);
        font-size: var(--text-sm);
      }
      .tag {
        font-size: var(--text-xs);
        color: var(--text-muted);
      }
      .mode {
        display: inline-flex;
        border: var(--border-width) solid var(--border-strong);
        border-radius: var(--radius-s);
        overflow: hidden;
      }
      .mode button {
        min-height: var(--hit-min);
        padding-inline: var(--space-2);
        font-size: var(--text-xs);
        border: 0;
        border-radius: 0;
        background: var(--surface);
        color: var(--text);
      }
      .mode button + button {
        border-inline-start: var(--border-width) solid var(--border-strong);
      }
      .mode button[aria-pressed="true"] {
        background: var(--accent);
        color: var(--accent-fg);
        font-weight: var(--weight-bold);
      }
      .mode button[aria-disabled="true"] {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .reset {
        margin-inline-start: auto;
        min-height: var(--hit-min);
      }
      .control {
        display: flex;
        gap: var(--space-2);
        align-items: stretch;
        min-width: 0;
      }
      .control input,
      .control textarea,
      .control select {
        flex: 1 1 auto;
        min-width: 0;
        width: 100%;
      }
      .control input.path {
        flex: 0 1 12rem;
        font-family: var(--font-mono);
      }
      .control select.enc {
        flex: 0 0 auto;
        width: auto;
      }
      textarea {
        min-height: 4.5rem;
        resize: vertical;
      }
      textarea.code {
        font-family: var(--font-mono);
      }
      textarea.ext {
        min-height: 0;
        max-height: 9rem;
        field-sizing: content;
        font-family: var(--font-mono);
      }
      .ext-status {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        margin: 0;
        font-size: var(--text-xs);
        color: var(--text-muted);
      }
      .ext-status:empty {
        display: none;
      }
      .ext-status .bad {
        color: var(--danger);
      }
      .ext-status .count {
        margin-inline-start: auto;
      }
      .ext-tools button {
        min-height: var(--hit-min);
      }
      .ext-columns {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--space-2);
        margin: 0;
        font-size: var(--text-xs);
        color: var(--text-muted);
        overflow-wrap: anywhere;
      }
      .ext-columns .group {
        flex-basis: 100%;
      }
      .ext-columns:empty {
        display: none;
      }
      .ext-columns button {
        min-height: var(--hit-min);
      }
      .combo-list {
        position: fixed;
        inset: auto;
        margin: 0;
        padding: var(--space-1) 0;
        list-style: none;
        max-height: 14rem;
        overflow-y: auto;
        background: var(--surface);
        color: var(--text);
        border: var(--border-width) solid var(--border-strong);
        border-radius: var(--radius-s);
        box-shadow: var(--shadow-pop);
        font-size: var(--text-sm);
      }
      .combo-list li {
        display: flex;
        justify-content: space-between;
        gap: var(--space-3);
        padding: var(--space-1) var(--space-2);
        min-height: var(--hit-min);
        align-items: center;
        cursor: pointer;
      }
      .combo-list li .label {
        font-family: var(--font-mono);
        overflow-wrap: anywhere;
      }
      .combo-list li .detail {
        color: var(--text-muted);
        font-size: var(--text-xs);
        white-space: nowrap;
      }
      .combo-list li[aria-selected="true"] {
        background: var(--accent-soft);
        outline: var(--border-width) solid var(--accent);
        outline-offset: -1px;
      }
      .check {
        display: flex;
        align-items: center;
        gap: var(--space-2);
        min-height: var(--hit-min);
      }
      .check input {
        min-height: 0;
        width: 1.25rem;
        height: 1.25rem;
        accent-color: var(--accent);
      }
      .help {
        margin: 0;
        font-size: var(--text-xs);
        color: var(--text-muted);
        overflow-wrap: anywhere;
      }
      .errors {
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: var(--text-sm);
        color: var(--danger);
      }
      .errors li.warning {
        color: var(--warn);
      }
      .errors strong {
        font-weight: var(--weight-bold);
      }
      [aria-invalid="true"] {
        border-color: var(--danger);
        outline: var(--border-width) solid var(--danger);
        outline-offset: 0;
      }
      [aria-invalid="true"]:focus-visible {
        outline: var(--focus-width) solid var(--focus);
        outline-offset: var(--focus-offset);
      }
      .unknown {
        border: var(--border-width) dashed var(--border-strong);
        border-radius: var(--radius-s);
        padding: var(--space-2);
      }
    `,
  ];

  /** Where a pack registers the helper of a kind (`helpers.ts`), reachable from the element for tests. */
  static readonly registerHelperLoader = registerHelperLoader;

  /** JSON pointer of the op-like node. */
  @property({ type: String }) path = "";

  private readonly recipe = new StoreController(this, store, (s) => s.recipe);
  private readonly issues = new StoreController(this, store, (s) => s.issues);
  private readonly catalogue = new StoreController(this, store, (s) => s.catalogue);
  private readonly lastBake = new StoreController(this, store, (s) => s.bake.result);
  private readonly bakeStale = new StoreController(this, store, (s) => s.bake.stale);
  private readonly autoBake = new StoreController(this, store, (s) => s.settings.autoBake);

  private drafts = new Map<string, Draft>();
  /** The value each parameter had before the user switched it to a variable, restored on the way back. */
  private lastValues = new Map<string, unknown>();
  private timers = new Map<string, number>();
  /** The path typed into a register reference's path field and not yet written (RECIPES.md section 3.4.1). */
  private pathDrafts = new Map<string, { text: string; timer: number | undefined }>();
  @state() private revealed = new Set<string>();
  /** The live check of each ext parameter (UI-TOOLKIT.md section 3.3), with what it last checked. */
  private extChecks = new Map<
    string,
    { checker: ExtChecker; text: string; helper: ParamHelper | undefined; bake: unknown }
  >();
  @state() private extStatuses = new Map<string, ExtStatus>();
  /** What each field's hidden live region says (UI-TOOLKIT.md section 3.3: a failure, once, after 600 ms). */
  @state() private extSpoken = new Map<string, string>();
  private announcers = new Map<string, FailureAnnouncer>();
  /** The counts of rows that were asked for (RELIX.md RQ2), by the path of the step counted; they belong to one bake. */
  @state() private counts = new Map<string, CountState>();
  private countsOf: unknown;
  private countAbort: AbortController | undefined;
  /** The open completion list (UI-TOOLKIT.md section 3.4): of one field at a time. */
  @state() private combo:
    | {
        readonly param: string;
        readonly items: readonly HelperCompletion[];
        readonly active: number;
      }
    | undefined;
  private offHelpers: (() => void) | undefined;
  private offVariables: (() => void) | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    // A helper that loads (the pack's page entry arrived) gives the field its check.
    this.offHelpers = onHelpersChanged(() => this.requestUpdate());
    this.offVariables = getVariableStore().subscribe(() => this.requestUpdate());
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.offHelpers?.();
    this.offHelpers = undefined;
    this.offVariables?.();
    this.offVariables = undefined;
    for (const c of this.extChecks.values()) c.checker.dispose();
    this.extChecks.clear();
    for (const a of this.announcers.values()) a.dispose();
    this.announcers.clear();
    this.dropCounts();
    this.flushAll();
  }

  /** Stops the count in progress and forgets the counts: they were of a bake that is gone. */
  private dropCounts(): void {
    this.countAbort?.abort();
    this.countAbort = undefined;
    if (this.counts.size > 0) this.counts = new Map();
  }

  /** Asks for the rows of a step by a count query: on a click only, never on a bake, and it can be cancelled. */
  private async countRows(offer: CountOffer): Promise<void> {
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

  private cancelCount(offer: CountOffer): void {
    this.countAbort?.abort();
    this.countAbort = undefined;
    this.counts = new Map(this.counts).set(offer.path, { phase: "idle" });
  }

  /** Resolves when no bake is running, so a tier-2 check never competes with one (UI-TOOLKIT.md section 3.5). */
  private whenIdle(): Promise<void> {
    if (store.get().bake.status !== "baking") return Promise.resolve();
    return new Promise((resolve) => {
      const off = store.subscribe((s) => {
        if (s.bake.status === "baking") return;
        off();
        resolve();
      });
    });
  }

  /** Runs the check of each ext parameter whose text, helper or bake changed. */
  private syncExtChecks(): void {
    const specs = this.specs().filter((s) => s.type === "ext" && s.kind !== undefined);
    const live = new Set(specs.map((s) => s.name));
    for (const [name, c] of this.extChecks) {
      if (live.has(name)) continue;
      c.checker.dispose();
      this.extChecks.delete(name);
      this.extStatuses.delete(name);
      this.announcers.get(name)?.dispose();
      this.announcers.delete(name);
      this.extSpoken.delete(name);
    }
    const bake = this.lastBake.value;
    for (const spec of specs) {
      const kind = spec.kind as string;
      if (getHelper(kind) === undefined && hasHelper(kind)) void loadHelper(kind);
      // A variable supplies the value, so there is nothing to check.
      const text = modeOf(this.params()[spec.name]) === "variable" ? "" : this.textOf(spec);
      const helper = getHelper(kind);
      let entry = this.extChecks.get(spec.name);
      if (entry === undefined) {
        const name = spec.name;
        entry = {
          checker: new ExtChecker({
            whenIdle: () => this.whenIdle(),
            onStatus: (status) => {
              this.extStatuses = new Map(this.extStatuses).set(name, status);
              this.announcerOf(name).update(status);
            },
          }),
          text: "\u0000unset",
          helper: undefined,
          bake: undefined,
        };
        this.extChecks.set(spec.name, entry);
      }
      if (entry.text === text && entry.helper === helper && entry.bake === bake) continue;
      entry.text = text;
      entry.helper = helper;
      entry.bake = bake;
      entry.checker.update(text, helper, this.helperContext(spec.name, bake));
    }
  }

  /** The context of a helper's calls for one parameter: the step, its inputs from the last bake, and the Worker. */
  private helperContext(
    param: string,
    bake: BakeResult | null = this.lastBake.value,
  ): HelperContext {
    const op = this.node()?.op;
    return {
      op: typeof op === "string" ? op : "",
      param,
      inputs: inputsFor(this.recipe.value, this.path, bake),
      extCheck: (request, signal) =>
        bakeController()?.extCheck(request, signal) ??
        Promise.resolve({ status: "unavailable", reason: "no-baker" }),
    };
  }

  private announcerOf(name: string): FailureAnnouncer {
    let a = this.announcers.get(name);
    if (a === undefined) {
      a = new FailureAnnouncer((text) => {
        this.extSpoken = new Map(this.extSpoken).set(name, text);
      });
      this.announcers.set(name, a);
    }
    return a;
  }

  protected override willUpdate(): void {
    this.syncExtChecks();
    if (this.countsOf !== this.lastBake.value) {
      this.countsOf = this.lastBake.value;
      this.dropCounts();
    }
    // Drop drafts whose committed value was changed by someone else (undo, reset, load).
    const params = this.params();
    for (const [name, draft] of this.drafts) {
      if (!draft.pending && !same(draft.committed, params[name])) this.drafts.delete(name);
    }
  }

  // --- model -----------------------------------------------------------------------------------

  private node(): Record<string, unknown> | undefined {
    const step = getStep(this.recipe.value, this.path);
    return step === undefined ? undefined : (step as unknown as Record<string, unknown>);
  }

  private params(): Record<string, unknown> {
    const p = this.node()?.params;
    return typeof p === "object" && p !== null ? (p as Record<string, unknown>) : {};
  }

  private opFor(qname: unknown): CatalogueOp | undefined {
    const c = this.catalogue.value;
    if (c.status !== "ready" || typeof qname !== "string") return undefined;
    return (
      c.catalogue.ops.find((o) => o.qname === qname) ??
      c.catalogue.ops.find((o) => o.aliases.includes(qname))
    );
  }

  // --- writes ----------------------------------------------------------------------------------

  private write(name: string, value: unknown): void {
    actions.setParam(this.path, name, value);
  }

  private commitDraft(spec: ParamSpec, enc?: string): void {
    const draft = this.drafts.get(spec.name);
    if (draft === undefined) return;
    const timer = this.timers.get(spec.name);
    if (timer !== undefined) window.clearTimeout(timer);
    this.timers.delete(spec.name);
    const value = textToValue(spec, draft.text, enc ?? this.currentEnc(spec));
    draft.committed = value;
    draft.pending = false;
    this.write(spec.name, value);
  }

  /** The path field of a reference: keep the text while typing, write it after a pause and on change. */
  private onPath(spec: ParamSpec, text: string, now: boolean): void {
    const old = this.pathDrafts.get(spec.name);
    if (old?.timer !== undefined) window.clearTimeout(old.timer);
    if (now) {
      this.pathDrafts.delete(spec.name);
      this.commitPath(spec, text);
      return;
    }
    const timer = window.setTimeout(() => {
      this.pathDrafts.delete(spec.name);
      this.commitPath(spec, text);
      this.requestUpdate();
    }, TYPING_DEBOUNCE_MS);
    this.pathDrafts.set(spec.name, { text, timer });
    this.requestUpdate();
  }

  private commitPath(spec: ParamSpec, text: string): void {
    const stored = this.params()[spec.name];
    const name = refName(stored);
    if (name === undefined) return;
    this.write(spec.name, refWith(name, text, isVariableRef(stored)));
  }

  private flushAll(): void {
    for (const [name, draft] of this.pathDrafts) {
      if (draft.timer !== undefined) window.clearTimeout(draft.timer);
      const spec = this.specs().find((s) => s.name === name);
      this.pathDrafts.delete(name);
      if (spec !== undefined) this.commitPath(spec, draft.text);
    }
    for (const [name, timer] of this.timers) {
      window.clearTimeout(timer);
      const draft = this.drafts.get(name);
      const spec = this.specs().find((s) => s.name === name);
      this.timers.delete(name);
      if (draft?.pending === true && spec !== undefined) this.commitDraft(spec);
    }
  }

  private specs(): readonly ParamSpec[] {
    return this.opFor(this.node()?.op)?.params ?? [];
  }

  private currentEnc(spec: ParamSpec): string {
    return encodingOf(spec, this.params()[spec.name]);
  }

  private onText(spec: ParamSpec, text: string): void {
    this.drafts.set(spec.name, { text, committed: undefined, pending: true });
    const old = this.timers.get(spec.name);
    if (old !== undefined) window.clearTimeout(old);
    this.timers.set(
      spec.name,
      window.setTimeout(() => {
        this.timers.delete(spec.name);
        this.commitDraft(spec);
        this.requestUpdate();
      }, TYPING_DEBOUNCE_MS),
    );
    this.requestUpdate();
  }

  private onBlur(spec: ParamSpec): void {
    this.commitDraft(spec);
    if (paramIssues(this.issues.value, this.path, spec.name).length === 0) {
      this.drafts.delete(spec.name);
    }
    this.requestUpdate();
  }

  private onEnc(spec: ParamSpec, enc: string): void {
    const draft = this.drafts.get(spec.name);
    const text = draft?.text ?? this.textOf(spec);
    const value = textToValue(spec, text, enc);
    if (draft !== undefined) {
      draft.committed = value;
      draft.pending = false;
    }
    this.write(spec.name, value);
  }

  private onKeyDown(spec: ParamSpec, e: KeyboardEvent): void {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const input = e.target as HTMLInputElement;
    const next = stepNumberText(spec, input.value, e.key === "ArrowUp" ? 1 : -1);
    if (next === undefined) return;
    e.preventDefault();
    input.value = next;
    this.onText(spec, next);
  }

  /** Switch a parameter between a typed value and a register reference (the Value / Variable switch). */
  private setMode(
    spec: ParamSpec,
    mode: "value" | "variable",
    choices: readonly VariableChoice[],
  ): void {
    const stored = this.params()[spec.name];
    if (modeOf(stored) === mode) return;
    const timer = this.timers.get(spec.name);
    if (timer !== undefined) window.clearTimeout(timer);
    this.timers.delete(spec.name);
    const draft = this.drafts.get(spec.name);
    this.drafts.delete(spec.name);
    if (mode === "variable") {
      const ref = firstRef(choices);
      if (ref === undefined) return;
      // Remember what was typed (or stored) so that switching back brings it back.
      if (draft?.pending === true) {
        this.lastValues.set(spec.name, textToValue(spec, draft.text, this.currentEnc(spec)));
      } else if (stored !== undefined) this.lastValues.set(spec.name, stored);
      else this.lastValues.delete(spec.name);
      this.write(spec.name, ref);
      actions.announce(`${spec.name} now reads the variable ${refName(ref)}`);
    } else {
      this.write(spec.name, valueAfterSwitchBack(this.lastValues.get(spec.name)));
      this.lastValues.delete(spec.name);
      actions.announce(`${spec.name} is a value again`);
    }
  }

  private reset(spec: ParamSpec): void {
    this.lastValues.delete(spec.name);
    const timer = this.timers.get(spec.name);
    if (timer !== undefined) window.clearTimeout(timer);
    this.timers.delete(spec.name);
    this.drafts.delete(spec.name);
    this.write(spec.name, undefined);
    actions.announce(`${spec.name} reset to ${spec.required ? "empty" : "its default"}`);
  }

  /** The parameter is the name of the variable that a recall step reads. */
  private recalls(spec: ParamSpec): boolean {
    return this.node()?.op === RECALL_OP && spec.name === RECALL_PARAM;
  }

  /** The names of the variables of this browser. */
  private keptNames(): readonly string[] {
    return getVariableStore()
      .list()
      .map((v) => v.name);
  }

  // --- rendering -------------------------------------------------------------------------------

  /** The text a text-like control shows: the draft, else the stored value (default stays a placeholder). */
  private textOf(spec: ParamSpec): string {
    const draft = this.drafts.get(spec.name);
    if (draft !== undefined) return draft.text;
    return valueToText(this.params()[spec.name]);
  }

  protected override render() {
    const catalogue = this.catalogue.value;
    const node = this.node();
    if (node === undefined) return html`<span class="help">No step at ${this.path}.</span>`;
    if (catalogue.status !== "ready") {
      return html`<span class="help">Parameters load with the catalogue.</span>`;
    }
    const op = this.opFor(node.op);
    if (op === undefined) {
      return html`<span class="help">Unknown operation, so its parameters cannot be shown.</span>`;
    }
    const params = this.params();
    const known = new Set(op.params.map((p) => p.name));
    const extras = Object.keys(params).filter((k) => !known.has(k));
    // The slot parameter of a binary or base-and-step op is a lane of the step, shown as a slot box (RELIX-LANES.md
    // section 2.4), never a field.
    const slot = (op as { readonly slot?: unknown }).slot;
    const shown = op.params.filter((p) => p.name !== slot);
    if (shown.length === 0 && extras.length === 0) {
      return html`<span class="help">This operation has no parameters.</span>`;
    }
    const choices = variableChoices(
      this.recipe.value,
      this.path,
      this.keptNames(),
      catalogue.catalogue,
    );
    return html`<div class="fields" role="group" aria-label=${`Parameters of ${op.name}`}>
      ${shown.map((p) => this.renderField(p, choices))} ${extras.map((k) => this.renderExtra(k))}
    </div>`;
  }

  private renderExtra(name: string) {
    const errors = paramIssues(this.issues.value, this.path, name);
    const errId = `err-${name}`;
    return html`<div class="field unknown">
      <div class="head">
        <span class="mono">${name}</span>
        <span class="tag">not a parameter of this operation</span>
        <button
          type="button"
          class="reset"
          aria-label=${`Remove ${name}`}
          aria-describedby=${errors.length > 0 ? errId : nothing}
          @click=${() => this.write(name, undefined)}
        >
          Remove
        </button>
      </div>
      ${this.renderErrors(errId, errors)}
    </div>`;
  }

  private renderErrors(id: string, errors: readonly RecipeIssue[]) {
    if (errors.length === 0) return nothing;
    return html`<ul class="errors" id=${id}>
      ${errors.map(
        (e) =>
          html`<li class=${e.severity}>
            <strong>${e.severity === "error" ? "Error:" : "Note:"}</strong> ${describeIssue(e)}
          </li>`,
      )}
    </ul>`;
  }

  private renderField(spec: ParamSpec, choices: readonly VariableChoice[]): TemplateResult {
    const name = spec.name;
    const id = `p-${name}`;
    const helpId = `help-${name}`;
    const errId = `err-${name}`;
    const errors = paramIssues(this.issues.value, this.path, name).filter(
      (i) => i.severity === "error" || i.severity === "warning",
    );
    const invalid = errors.some((e) => e.severity === "error");
    const present = Object.hasOwn(this.params(), name);
    const describedBy = [helpId, errors.length > 0 ? errId : ""].filter(Boolean).join(" ");
    const mode = modeOf(this.params()[name]);
    const viaVariable = mode === "variable";

    const helpParts: string[] = [];
    if (spec.doc !== undefined && spec.doc !== "") helpParts.push(spec.doc);
    if (viaVariable) {
      // A reference is checked when the recipe runs, so the static hints do not apply (RECIPES-1.1.md 2.4).
      helpParts.push("Reads the variable when the pipeline runs; its value is checked then.");
      helpParts.push(
        "Path (optional) reads part of a record or list, such as key, items[0].name or [-1].",
      );
      const current = this.params()[name];
      const chosen = choices.find((c) => c.name === refName(current) && !c.kept);
      if (spec.type === "ext") helpParts.push(`Supplied by variable ${refName(current)}.`);
      if (chosen?.secret === true || spec.type === "key") {
        helpParts.push("A key: its value is stored in the clear in share links and the text form.");
      }
    } else {
      const hint = constraintHint(spec);
      if (hint !== "") helpParts.push(`${hint}.`);
      if (spec.default !== undefined && spec.type !== "bool" && spec.type !== "choice") {
        const d = defaultText(spec);
        if (d !== "") helpParts.push(`Default: ${d}.`);
      }
      if (spec.type === "regex") {
        helpParts.push("ECMAScript syntax, Unicode mode; flags are set separately.");
      }
      if (spec.type === "key") {
        helpParts.push("Stored in the clear in share links and the text form.");
      }
    }
    const resetLabel = spec.required ? "Clear" : "Reset";
    const showLabel = spec.type !== "bool" || viaVariable;
    const noVariables = choices.length === 0 && !viaVariable && !this.recalls(spec);

    return html`<div class="field" data-param=${name}>
      <div class="head">
        ${showLabel ? html`<label for=${id}>${name}</label>` : nothing}
        ${showLabel && spec.required ? html`<span class="tag">required</span>` : nothing}
        ${"optional" in spec ? html`<span class="tag">can be left blank</span>` : nothing}
        ${
          // A name out of a variable would be the wrong half of the switch to offer beside "recall".
          this.recalls(spec) && !viaVariable ? nothing : this.renderSwitch(spec, mode, choices)
        }
        ${this.renderReset(spec, present, resetLabel)}
      </div>
      ${
        viaVariable
          ? this.renderVariableControl(spec, id, describedBy, invalid ? "true" : "false", choices)
          : this.renderControl(spec, id, describedBy, invalid)
      }
      <p class="help" id=${helpId}>${helpParts.join(" ")}</p>
      ${
        noVariables
          ? html`<p class="help" id="reg-hint-${name}">No variables before this step.</p>`
          : nothing
      }
      ${this.renderErrors(errId, errors)}
    </div>`;
  }

  /** The Value / Variable switch: two toggle buttons; Variable is unavailable while there is none. */
  private renderSwitch(
    spec: ParamSpec,
    mode: "value" | "variable",
    choices: readonly VariableChoice[],
  ) {
    const blocked = mode === "value" && choices.length === 0;
    return html`<span class="mode" role="group" aria-label=${`Source of ${spec.name}`}>
      <button
        type="button"
        aria-pressed=${mode === "value" ? "true" : "false"}
        aria-label=${`Use a value for ${spec.name}`}
        @click=${() => this.setMode(spec, "value", choices)}
      >
        Value
      </button>
      <button
        type="button"
        aria-pressed=${mode === "variable" ? "true" : "false"}
        aria-label=${`Use a variable for ${spec.name}`}
        aria-disabled=${blocked ? "true" : nothing}
        aria-describedby=${blocked ? `reg-hint-${spec.name}` : nothing}
        @click=${() => {
          if (!blocked) this.setMode(spec, "variable", choices);
        }}
      >
        Variable
      </button>
    </span>`;
  }

  /** The picker of Variable mode: those of the run in scope at this step, and the kept ones; the stored name stays listed. */
  private renderVariableControl(
    spec: ParamSpec,
    id: string,
    describedBy: string,
    invalidAttr: string,
    choices: readonly VariableChoice[],
  ) {
    const stored = this.params()[spec.name];
    const current = { name: refName(stored) ?? "", kept: isVariableRef(stored) };
    const options = pickerOptions(choices, stored);
    const list = (kept: boolean) =>
      options
        .filter((o) => o.kept === kept)
        .map(
          (o) =>
            html`<option
              value=${optionValue(o)}
              ?selected=${o.name === current.name && o.kept === current.kept}
            >
              ${o.name}${o.secret ? " (key)" : ""}${
                o.available ? "" : kept ? " (not stored yet)" : " (not available here)"
              }
            </option>`,
        );
    return html`<div class="control">
      <select
        id=${id}
        aria-invalid=${invalidAttr}
        aria-describedby=${describedBy}
        @change=${(e: Event) =>
          this.write(
            spec.name,
            refOfOption((e.target as HTMLSelectElement).value, refPathOf(stored)),
          )}
      >
        ${
          options.some((o) => !o.kept)
            ? html`<optgroup label="This run">${list(false)}</optgroup>`
            : nothing
        }
        ${
          options.some((o) => o.kept)
            ? html`<optgroup label="Kept in this browser">${list(true)}</optgroup>`
            : nothing
        }
      </select>
      <input
        type="text"
        class="path"
        id=${`${id}-path`}
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        placeholder="path (optional)"
        aria-label=${`Path into the variable for ${spec.name}, optional`}
        aria-invalid=${invalidAttr}
        aria-describedby=${describedBy}
        .value=${this.pathDrafts.get(spec.name)?.text ?? refPathOf(this.params()[spec.name])}
        @input=${(e: Event) => this.onPath(spec, (e.target as HTMLInputElement).value, false)}
        @change=${(e: Event) => this.onPath(spec, (e.target as HTMLInputElement).value, true)}
      />
    </div>`;
  }

  private renderReset(spec: ParamSpec, present: boolean, label: string) {
    if (!present) return nothing;
    return html`<button
      type="button"
      class="ghost reset"
      aria-label=${`${label} ${spec.name}${spec.required ? "" : " to default"}`}
      @click=${() => this.reset(spec)}
    >
      ${label}
    </button>`;
  }

  private renderControl(spec: ParamSpec, id: string, describedBy: string, invalid: boolean) {
    const invalidAttr = invalid ? "true" : "false";
    const value = this.params()[spec.name];
    const placeholder = defaultText(spec);
    switch (spec.type) {
      case "bool": {
        const checked = typeof value === "boolean" ? value : spec.default === true;
        return html`<div class="check">
          <input
            type="checkbox"
            id=${id}
            .checked=${checked}
            aria-invalid=${invalidAttr}
            aria-describedby=${describedBy}
            @change=${(e: Event) => this.write(spec.name, (e.target as HTMLInputElement).checked)}
          />
          <label for=${id}>${spec.name}</label>
          ${spec.required ? html`<span class="tag">required</span>` : nothing}
        </div>`;
      }
      case "choice": {
        const options = spec.options ?? [];
        const current = typeof value === "string" ? value : "";
        const shown =
          current !== "" ? current : typeof spec.default === "string" ? spec.default : "";
        const odd = shown !== "" && !options.includes(shown);
        return html`<div class="control">
          <select
            id=${id}
            aria-invalid=${invalidAttr}
            aria-describedby=${describedBy}
            @change=${(e: Event) => this.write(spec.name, (e.target as HTMLSelectElement).value)}
          >
            ${shown === "" ? html`<option value="" selected>Choose...</option>` : nothing}
            ${odd ? html`<option value=${shown} selected>${shown}</option>` : nothing}
            ${options.map((o) => html`<option value=${o} ?selected=${o === shown}>${o}</option>`)}
          </select>
        </div>`;
      }
      case "toggle":
      case "key":
        return this.renderEncoded(spec, id, describedBy, invalidAttr);
      default:
        break;
    }
    // Numeric with a oneOf constraint: pick from the list (a stored odd value stays visible).
    const oneOf = spec.constraint?.oneOf;
    if (isNumeric(spec.type) && oneOf !== undefined && oneOf.length > 0) {
      const shown = this.textOf(spec) || placeholder;
      const list = oneOf.map(String);
      return html`<div class="control">
        <select
          id=${id}
          aria-invalid=${invalidAttr}
          aria-describedby=${describedBy}
          @change=${(e: Event) => {
            this.drafts.delete(spec.name);
            this.write(spec.name, textToValue(spec, (e.target as HTMLSelectElement).value));
          }}
        >
          ${list.includes(shown) ? nothing : html`<option value=${shown} selected>${shown}</option>`}
          ${list.map((o) => html`<option value=${o} ?selected=${o === shown}>${o}</option>`)}
        </select>
      </div>`;
    }
    if (spec.type === "ext") return this.renderExt(spec, id, describedBy, invalidAttr, placeholder);
    const text = this.textOf(spec);
    const onInput = (e: Event) => this.onText(spec, (e.target as HTMLInputElement).value);
    const onBlur = () => this.onBlur(spec);
    // The name of a variable to recall is one of those there are.
    const recalls = this.recalls(spec);
    if (spec.type === "str" && !recalls && this.isLongText(spec)) {
      return html`<div class="control">
        <textarea
          id=${id}
          class=${spec.name === "code" ? "code" : ""}
          rows="2"
          spellcheck="false"
          autocapitalize="off"
          placeholder=${placeholder}
          .value=${live(text)}
          aria-invalid=${invalidAttr}
          aria-describedby=${describedBy}
          @input=${onInput}
          @blur=${onBlur}
        ></textarea>
      </div>`;
    }
    const numeric = isNumeric(spec.type);
    const mono = spec.type === "regex" || spec.type === "charset" || spec.type === "bytes";
    return html`<div class="control">
      <input
        type="text"
        id=${id}
        class=${mono ? "mono" : ""}
        inputmode=${spec.type === "int" ? "numeric" : numeric ? "decimal" : "text"}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder=${placeholder}
        .value=${live(text)}
        aria-invalid=${invalidAttr}
        aria-describedby=${describedBy}
        @input=${onInput}
        @blur=${onBlur}
        @keydown=${numeric ? (e: KeyboardEvent) => this.onKeyDown(spec, e) : nothing}
        list=${recalls ? `${id}-names` : nothing}
      />
      ${
        recalls
          ? html`<datalist id=${`${id}-names`}>
              ${variableChoices(this.recipe.value, this.path, this.keptNames())
                .filter((c) => c.kept)
                .map((c) => html`<option value=${c.name}></option>`)}
            </datalist>`
          : nothing
      }
    </div>`;
  }

  /**
   * An ext parameter (UI-TOOLKIT.md section 3.1): the kind's text form in a monospace textarea, the helper's check
   * below it when the kind has one, and plain text when it has none. The text is never normalised.
   */
  private renderExt(
    spec: ParamSpec,
    id: string,
    describedBy: string,
    invalidAttr: string,
    placeholder: string,
  ) {
    const text = this.textOf(spec);
    const helper = spec.kind === undefined ? undefined : getHelper(spec.kind);
    const status: ExtStatus = this.extStatuses.get(spec.name) ?? { phase: "none" };
    const statusId = `ext-status-${spec.name}`;
    const columnsId = `ext-columns-${spec.name}`;
    const listId = `ext-list-${spec.name}`;
    const bad = status.phase === "invalid";
    const where =
      status.phase === "invalid" && (status.line !== undefined || status.column !== undefined);
    const ctx = { op: String(this.node()?.op ?? ""), param: spec.name };
    const canTidy = helper?.tidy !== undefined && text !== "";
    const grid = helper?.grid?.(ctx);
    const completion = completesWith(helper);
    const completes = completion.kind !== "none";
    const open = this.combo?.param === spec.name ? this.combo : undefined;
    const groups =
      completion.kind === "columns" && modeOf(this.params()[spec.name]) !== "variable"
        ? columnsGroups(this.recipe.value, this.path, this.lastBake.value, {
            stale: this.bakeStale.value,
            autoBake: this.autoBake.value,
          })
        : undefined;
    const lines = (groups ?? []).map(groupText).filter((l) => l !== "");
    const columnsLine = lines.join(" ");
    const offerBake = (groups ?? []).some((g) => g.info.kind === "run" && g.info.offerBake);
    const offer =
      groups === undefined ? null : countOffer(this.recipe.value, this.path, this.lastBake.value);
    // A helper with its own words has no columns line to describe the field, and its check line may hold nothing.
    const statusSays =
      status.phase !== "none" || canTidy || grid !== undefined || countText(text) !== "";
    const described = [
      describedBy,
      completion.kind === "labelled" && !statusSays ? "" : statusId,
      columnsLine === "" ? "" : columnsId,
    ]
      .filter((id) => id !== "")
      .join(" ");
    const counted: CountState = (offer && this.counts.get(offer.path)) || { phase: "idle" };
    const comboAttrs = completes
      ? {
          role: "combobox",
          autocomplete: "off",
          "aria-autocomplete": "list",
          "aria-expanded": open === undefined ? "false" : "true",
          "aria-controls": listId,
          "aria-activedescendant":
            open !== undefined && open.active >= 0 ? `${listId}-${String(open.active)}` : "",
        }
      : undefined;
    return html`<div class="control">
        <textarea
          id=${id}
          class="ext mono"
          rows="2"
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          placeholder=${placeholder}
          .value=${live(text)}
          role=${comboAttrs?.role ?? nothing}
          aria-autocomplete=${comboAttrs?.["aria-autocomplete"] ?? nothing}
          aria-expanded=${comboAttrs?.["aria-expanded"] ?? nothing}
          aria-controls=${comboAttrs === undefined ? nothing : listId}
          aria-activedescendant=${comboAttrs?.["aria-activedescendant"] || nothing}
          aria-invalid=${bad ? "true" : invalidAttr}
          aria-describedby=${described || nothing}
          @input=${(e: Event) => this.onExtInput(spec, e as InputEvent)}
          @keydown=${(e: KeyboardEvent) => this.onExtKey(spec, e)}
          @blur=${() => {
            this.closeCombo();
            this.onBlur(spec);
          }}
        ></textarea>
      </div>
      ${
        open === undefined
          ? nothing
          : html`<ul
              class="combo-list"
              id=${listId}
              popover="manual"
              role="listbox"
              aria-label=${`Suggestions for ${spec.name}`}
              @mousedown=${(e: Event) => e.preventDefault()}
            >
              ${open.items.map(
                (item, i) =>
                  html`<li
                    id=${`${listId}-${String(i)}`}
                    role="option"
                    aria-selected=${i === open.active ? "true" : "false"}
                    aria-label=${item.detail === undefined ? item.label : `${item.label}, ${item.detail}`}
                    @click=${() => this.accept(spec, id, item)}
                  >
                    <span class="label" aria-hidden="true">${item.label}</span>
                    ${
                      item.detail === undefined
                        ? nothing
                        : html`<span class="detail" aria-hidden="true">${item.detail}</span>`
                    }
                  </li>`,
              )}
            </ul>`
      }
      <p
        class="ext-status"
        id=${statusId}
        role="status"
        aria-live="off"
        @mousedown=${(e: Event) => {
          // The field keeps the focus: what its blur writes can move the button away before the click is done.
          if ((e.target as Element).closest("button") !== null) e.preventDefault();
        }}
      >
        ${
          status.phase === "invalid"
            ? html`<span class="bad">Check: ${status.message}</span>`
            : status.phase === "checking"
              ? html`<span>Checking...</span>`
              : status.phase === "valid"
                ? html`<span>Valid.</span>`
                : nothing
        }
        ${
          where
            ? html`<button type="button" class="ghost" @click=${() => this.showWhere(spec, id)}>
                Show where
              </button>`
            : nothing
        }
        ${
          canTidy
            ? html`<button type="button" class="ghost" @click=${() => this.tidy(spec, ctx)}>
                Tidy
              </button>`
            : nothing
        }
        ${
          grid !== undefined
            ? html`<button
                type="button"
                class="ghost"
                aria-haspopup="dialog"
                @click=${() => this.editGrid(spec, grid)}
              >
                Edit as a grid
              </button>`
            : nothing
        }
        ${countText(text) === "" ? nothing : html`<span class="count">${countText(text)}</span>`}
      </p>
      <p class="sr-only" role="status" aria-live="polite">${this.extSpoken.get(spec.name) ?? ""}</p>
      ${
        completes
          ? html`<p class="ext-columns" id=${columnsId}>
              ${lines.map((line) => html`<span class=${lines.length > 1 ? "group" : ""}>${line}</span>`)}
              ${
                offerBake
                  ? html`<button
                      type="button"
                      class="ghost"
                      @click=${() => bakeController()?.bakeNow()}
                    >
                      Run
                    </button>`
                  : nothing
              }
              ${
                offer === null
                  ? nothing
                  : html`<span class="rows" role="status" aria-live="polite"
                        >${rowsText(counted)}</span
                      >
                      ${
                        counted.phase === "counting"
                          ? html`<button
                              type="button"
                              class="ghost"
                              @click=${() => this.cancelCount(offer)}
                            >
                              Cancel count
                            </button>`
                          : html`<button
                              type="button"
                              class="ghost"
                              @click=${() => void this.countRows(offer)}
                            >
                              Count rows
                            </button>`
                      }`
              }
              <button
                type="button"
                class="ghost"
                aria-haspopup="listbox"
                aria-expanded=${open === undefined ? "false" : "true"}
                aria-controls=${listId}
                @click=${() => this.openFromButton(spec, id)}
              >
                ${completion.kind === "labelled" ? completion.label : "Columns"}
              </button>
            </p>`
          : nothing
      }`;
  }

  // --- completion (UI-TOOLKIT.md section 3.4) ---------------------------------------------------------------

  private areaOf(id: string): HTMLTextAreaElement | null {
    return this.renderRoot.querySelector<HTMLTextAreaElement>(`#${CSS.escape(id)}`);
  }

  private closeCombo(): void {
    if (this.combo !== undefined) this.combo = undefined;
  }

  /** The helper's completions at the caret, or none when the kind has no helper or no completion. */
  private completionsAt(spec: ParamSpec, area: HTMLTextAreaElement): readonly HelperCompletion[] {
    const helper = spec.kind === undefined ? undefined : getHelper(spec.kind);
    if (helper?.complete === undefined) return [];
    try {
      return helper.complete(area.value, area.selectionStart, this.helperContext(spec.name));
    } catch {
      return [];
    }
  }

  private openList(spec: ParamSpec, area: HTMLTextAreaElement, announceEmpty: boolean): void {
    const items = this.completionsAt(spec, area);
    if (items.length === 0) {
      this.closeCombo();
      if (announceEmpty) actions.announce("No suggestions");
      return;
    }
    this.combo = { param: spec.name, items, active: 0 };
    actions.announce(`${String(items.length)} suggestions`);
  }

  /** Typing an identifier character opens the list when the helper has items; anything else closes it. */
  private onExtInput(spec: ParamSpec, e: InputEvent): void {
    const area = e.target as HTMLTextAreaElement;
    this.onText(spec, area.value);
    const typed = e.inputType === "insertText" && e.data !== null && isIdentifierChar(e.data);
    if (typed) this.openList(spec, area, false);
    else if (this.combo?.param === spec.name) {
      // A deletion or another key refreshes an open list, and an operator closes it.
      if (e.inputType.startsWith("delete")) this.openList(spec, area, false);
      else this.closeCombo();
    }
  }

  private onExtKey(spec: ParamSpec, e: KeyboardEvent): void {
    const area = e.target as HTMLTextAreaElement;
    const id = area.id;
    const open = this.combo?.param === spec.name ? this.combo : undefined;
    if (e.key === " " && e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      this.openList(spec, area, true);
      return;
    }
    if (open === undefined) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        this.combo = { ...open, active: nextActive(open.active, open.items.length, e.key) };
        return;
      case "Enter":
      case "Tab": {
        if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
        const item = open.items[open.active];
        if (item === undefined) return;
        e.preventDefault();
        this.accept(spec, id, item);
        return;
      }
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        this.closeCombo();
        return;
      case "ArrowLeft":
      case "ArrowRight":
      case "Home":
      case "End":
      case "PageUp":
      case "PageDown":
        this.closeCombo();
        return;
      default:
    }
  }

  /** Writes the completion into the field as one change, puts the caret after it, and closes the list. */
  private accept(spec: ParamSpec, id: string, item: HelperCompletion): void {
    const area = this.areaOf(id);
    if (area === null) return;
    const next = applyCompletion(area.value, area.selectionStart, item);
    area.value = next.text;
    area.focus();
    area.setSelectionRange(next.caret, next.caret);
    this.onText(spec, next.text);
    this.closeCombo();
  }

  private openFromButton(spec: ParamSpec, id: string): void {
    const area = this.areaOf(id);
    if (area === null) return;
    area.focus();
    if (this.combo?.param === spec.name) {
      this.closeCombo();
      return;
    }
    this.openList(spec, area, true);
  }

  protected override updated(): void {
    const list = this.renderRoot.querySelector<HTMLElement>("ul.combo-list");
    if (list === null || this.combo === undefined) return;
    if (!list.matches(":popover-open") && typeof list.showPopover === "function") {
      list.showPopover();
    }
    const area = this.renderRoot.querySelector<HTMLTextAreaElement>(
      `#${CSS.escape(`p-${this.combo.param}`)}`,
    );
    if (area !== null) {
      // The list sits in the top layer, so it is placed by the field's own box (a CSSOM write, which the CSP allows).
      const box = area.getBoundingClientRect();
      list.style.left = `${String(box.left)}px`;
      list.style.top = `${String(box.bottom + 2)}px`;
      list.style.width = `${String(box.width)}px`;
    }
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }

  /** Selects the span a failed check named. The caret is never moved unasked, only when this is pressed. */
  private showWhere(spec: ParamSpec, id: string): void {
    const status = this.extStatuses.get(spec.name);
    const area = this.renderRoot.querySelector<HTMLTextAreaElement>(`#${CSS.escape(id)}`);
    if (status?.phase !== "invalid" || area === null) return;
    const span = spanOf(area.value, status);
    area.focus();
    if (span !== null) area.setSelectionRange(span.start, span.end);
  }

  /** The helper's canonical spelling, as one change (one undo step). */
  private tidy(spec: ParamSpec, ctx: { op: string; param: string }): void {
    const helper = spec.kind === undefined ? undefined : getHelper(spec.kind);
    if (helper?.tidy === undefined) return;
    this.replaceText(spec, helper.tidy(this.textOf(spec), ctx));
    actions.announce(`${spec.name} tidied`);
  }

  /** Writes a text that was not typed in the field, as one change. */
  private replaceText(spec: ParamSpec, text: string): void {
    this.drafts.delete(spec.name);
    const timer = this.timers.get(spec.name);
    if (timer !== undefined) window.clearTimeout(timer);
    this.timers.delete(spec.name);
    this.write(spec.name, textToValue(spec, text));
  }

  /** Opens the grid editor on the text (UI-TOOLKIT.md section 3.7). Using the grid is one change (one undo step). */
  private editGrid(spec: ParamSpec, format: GridFormat): void {
    const word = String(this.node()?.op ?? "").replace(/^.*:/, "");
    void openGridEditor({
      subject: `${spec.name} of ${word}`,
      text: this.textOf(spec),
      formats: [format],
      index: 0,
      maxChars: RECIPE_LIMITS.maxExtChars,
      apply: (text) => {
        this.replaceText(spec, text);
        actions.announce(`${spec.name} changed`);
      },
    });
  }

  /** A `str` gets a textarea unless its declared maximum length is short. */
  private isLongText(spec: ParamSpec): boolean {
    const max = spec.constraint?.maxLength;
    return max === undefined || max > 64;
  }

  private renderEncoded(spec: ParamSpec, id: string, describedBy: string, invalidAttr: string) {
    const value = this.params()[spec.name];
    const draft = this.drafts.get(spec.name);
    const fallback = isEncoded(spec.default) && value === undefined ? spec.default.value : "";
    const text = draft?.text ?? (value === undefined ? fallback : valueToText(value));
    const enc = this.currentEnc(spec);
    const secret = spec.type === "key" && !this.revealed.has(spec.name);
    const choices = encodingChoices(spec);
    const encChoices = choices.includes(enc) ? choices : [enc, ...choices];
    return html`<div class="control">
      <input
        type=${secret ? "password" : "text"}
        id=${id}
        class="mono"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        .value=${live(text)}
        aria-invalid=${invalidAttr}
        aria-describedby=${describedBy}
        @input=${(e: Event) => this.onText(spec, (e.target as HTMLInputElement).value)}
        @blur=${() => this.onBlur(spec)}
      />
      <select
        class="enc"
        aria-label=${`Encoding of ${spec.name}`}
        aria-invalid=${invalidAttr}
        aria-describedby=${describedBy}
        @change=${(e: Event) => this.onEnc(spec, (e.target as HTMLSelectElement).value)}
      >
        ${encChoices.map((o) => html`<option value=${o} ?selected=${o === enc}>${o}</option>`)}
      </select>
      ${
        spec.type === "key"
          ? html`<button
              type="button"
              aria-pressed=${this.revealed.has(spec.name) ? "true" : "false"}
              @click=${() => this.toggleReveal(spec.name)}
            >
              Reveal
            </button>`
          : nothing
      }
    </div>`;
  }

  private toggleReveal(name: string): void {
    const next = new Set(this.revealed);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    this.revealed = next;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-param-form": ForgeParamForm;
  }
}
