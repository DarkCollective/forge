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
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import {
  SOLVER_PACK,
  type EquationVariable,
  type LibraryEquation,
  type SetSolution,
  type SolverAnswer,
} from "../fl/solver-protocol.js";
import { getPacksManager } from "../packs/service.js";
import { turnOnPacks } from "../packs/turn-on.js";
import { baseStyles } from "../styles/shared.js";
import { formulaText } from "../variables/describe.js";
import { MAX_NAME_CHARS, nameProblem, type Variable } from "../variables/variable.js";
import { STANDARD_FORMAT, showNumbers } from "./format-setting.js";
import type { NumberFormat } from "./number-format.js";
import { getSolverModel } from "./instance.js";
import { SET_PREFIX, valueOf, type SolverModel, type SolverState } from "./solver.js";

/** The equations of the library by topic, in the order of the library. */
function byTopic(
  library: readonly LibraryEquation[],
): readonly (readonly [string, readonly LibraryEquation[]])[] {
  const topics = new Map<string, LibraryEquation[]>();
  for (const e of library) topics.set(e.topic, [...(topics.get(e.topic) ?? []), e]);
  return [...topics];
}

/** Whether a text holds every word that the user looks for, whatever its case. */
function holdsWords(text: string, find: string): boolean {
  const lower = text.toLowerCase();
  return find
    .toLowerCase()
    .split(/\s+/)
    .every((word) => lower.includes(word));
}

/**
 * The solver form (UI.md section 5.4): choose an equation or write one, fill in what is known and press Solve beside the
 * unknown; or do so with linked equations, which are solved for all that is not known. Everything shown is text.
 */
@customElement("forge-solver")
export class ForgeSolver extends LitElement {
  static override styles = [
    baseStyles,
    css`
      :host {
        display: block;
        container-type: inline-size;
        overflow: auto;
        padding: var(--space-2);
        background: var(--bg);
        border: var(--border-width) solid var(--border);
        border-radius: var(--radius-s);
      }
      .row {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-2);
        align-items: center;
        margin-top: var(--space-2);
      }
      .row > label {
        flex: 0 0 5.5rem;
        font-size: var(--text-sm);
        font-weight: var(--weight-bold);
      }
      .row > :is(input, select, textarea) {
        flex: 1 1 12rem;
        min-width: 0;
      }
      :is(input, textarea) {
        font-family: var(--font-mono);
      }
      textarea::placeholder {
        color: var(--text-muted);
      }
      .equation {
        margin: var(--space-1) 0 0;
        font-family: var(--font-mono);
        overflow-wrap: anywhere;
      }
      p {
        margin: var(--space-1) 0 0;
      }
      .note {
        color: var(--text-muted);
        font-size: var(--text-sm);
      }
      .error {
        color: var(--danger);
        overflow-wrap: anywhere;
      }
      ul {
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .variable {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: var(--space-1) var(--space-2);
        align-items: center;
        padding: var(--space-2) 0;
        border-top: var(--border-width) solid var(--border);
      }
      .variable .do {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-2);
      }
      .variable.many :is(input, .do) {
        grid-column: 1 / -1;
      }
      .do select {
        max-width: 8rem;
      }
      .variable label {
        grid-column: 1 / -1;
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
      }
      .variable label b {
        font-family: var(--font-mono);
      }
      .found {
        color: var(--text-muted);
      }
      .solution + .solution {
        margin-top: var(--space-2);
        padding-top: var(--space-2);
        border-top: var(--border-width) solid var(--border);
      }
      .solution h3 {
        flex: 1 1 10rem;
        margin: 0;
        font-size: var(--text-sm);
      }
      .solution .row {
        margin: 0;
      }
      .variable input {
        min-width: 0;
        width: 100%;
      }
      .variables,
      .answers,
      .extra {
        margin-top: var(--space-2);
      }
      .answers {
        padding: var(--space-2);
        background: var(--accent-soft);
        border-radius: var(--radius-s);
      }
      .answers:empty {
        display: none;
      }
      .answer {
        display: flex;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-2);
        align-items: center;
      }
      .solution .answer {
        margin-top: var(--space-1);
      }
      .answer .value {
        flex: 1 1 10rem;
        min-width: 0;
        font-family: var(--font-mono);
        overflow-wrap: anywhere;
      }
      .store {
        display: flex;
        flex: 1 0 100%;
        flex-wrap: wrap;
        gap: var(--space-1) var(--space-2);
        align-items: center;
        font-size: var(--text-sm);
      }
      .store input {
        flex: 0 1 8rem;
        min-width: 0;
      }
      .extra summary {
        cursor: pointer;
        padding: var(--space-2) 0;
        font-size: var(--text-sm);
        font-weight: var(--weight-bold);
      }
      @container (min-width: 34rem) {
        .variable {
          grid-template-columns: minmax(8rem, 2fr) 3fr auto;
          padding: var(--space-1) 0;
        }
        .variable label,
        .variable.many :is(input, .do) {
          grid-column: auto;
        }
      }
    `,
  ];

  /** The packs of the console's session: the form needs the equation library among them. */
  @property({ attribute: false }) packs: readonly string[] = [];
  /** The console is loading its vocabularies. */
  @property({ type: Boolean }) starting = false;
  /** How the numbers of the answers are shown. */
  @property({ attribute: false }) format: NumberFormat = STANDARD_FORMAT;
  /** The text of the stack level that Take copies into a field, null when there is none. */
  @property({ attribute: false }) level: { readonly n: number; readonly text: string } | null =
    null;

  /** The variables of this browser, which fill fields and take answers. */
  @property({ attribute: false }) variables: readonly Variable[] = [];

  /** The answer whose Store form is open, by its key, and what is wrong with the last name. */
  @state() private storing: { readonly key: string; readonly problem: string } | null = null;
  /** The answer that was stored last, and its name. */
  @state() private stored: { readonly key: string; readonly name: string } | null = null;
  /** The variable that each field was filled from. */
  private filledFrom = new Map<string, string>();

  @state() private turningOn = false;
  @state() private problem = "";
  /** The words that the list of equations is narrowed to. */
  @state() private find = "";

  private readonly model: SolverModel = getSolverModel();
  private view: SolverState = this.model.getState();
  private unsubscribe: (() => void) | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    this.view = this.model.getState();
    this.unsubscribe = this.model.subscribe(() => {
      const before = this.view;
      this.view = this.model.getState();
      this.requestUpdate();
      const { solution, solutions, error, chosen } = this.view;
      if (chosen !== before.chosen) this.filledFrom = new Map();
      if (solution !== before.solution || solutions !== before.solutions)
        this.storing = this.stored = null;
      if (
        (solution !== null && solution !== before.solution) ||
        (solutions !== null && solutions !== before.solutions) ||
        (error !== "" && error !== before.error)
      )
        void this.showOutcome();
    });
  }

  override disconnectedCallback(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    super.disconnectedCallback();
  }

  /** The form is for linked equations. */
  private get linked(): boolean {
    return this.view.chosen.startsWith(SET_PREFIX);
  }

  private get ready(): boolean {
    return this.packs.includes(SOLVER_PACK) && !this.starting;
  }

  protected override updated(): void {
    if (this.ready) void this.model.open();
  }

  /** Move focus to the first control. */
  override focus(): void {
    this.renderRoot.querySelector<HTMLElement>("select, button")?.focus();
  }

  /** The answers and the error stand below the fields, which can fill the pane. */
  private async showOutcome(): Promise<void> {
    await this.updateComplete;
    this.renderRoot.querySelector(".error, .answers")?.scrollIntoView({ block: "nearest" });
  }

  private async turnOn(): Promise<void> {
    this.turningOn = true;
    this.problem = "";
    try {
      if ((await turnOnPacks([SOLVER_PACK])).length > 0)
        this.problem = "The pack could not be turned on. The Packs dialog says why.";
    } finally {
      this.turningOn = false;
    }
  }

  private renderOff() {
    if (this.starting || this.turningOn)
      return html`<p class="note" role="status">Loading the equation library...</p>`;
    if (getPacksManager() === null)
      return html`<p>
        The solver needs the Equation library pack, which this version of Forge does not have.
      </p>`;
    return html`<p>
        The solver needs the Equation library pack. Turning it on restarts the console, which clears
        the stack unless Keep stack is on.
      </p>
      <div class="row">
        <button class="primary" @click=${() => void this.turnOn()}>
          Turn on the equation library
        </button>
      </div>
      ${this.problem === "" ? nothing : html`<p class="error" role="alert">${this.problem}</p>`}`;
  }

  private renderChoice() {
    const v = this.view;
    // the chosen one stays in the list, which would show another one otherwise
    const sets = v.sets.filter(
      ({ id, title }) => v.chosen === SET_PREFIX + id || holdsWords(title, this.find),
    );
    const library = (v.library ?? []).filter(
      (e) => v.chosen === e.id || holdsWords(`${e.title} ${e.equation} ${e.topic}`, this.find),
    );
    return html`<div class="row">
        <label for="find">Find</label>
        <input
          id="find"
          type="search"
          placeholder="beam, pressure, half-life"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          .value=${this.find}
          @input=${(e: Event) => {
            this.find = (e.target as HTMLInputElement).value;
          }}
        />
        <span class="note" role="status">
          ${this.find.trim() === "" ? nothing : `${library.length + sets.length} in the list`}
        </span>
      </div>
      <div class="row">
        <label for="choice">Equation</label>
        <select
          id="choice"
          @change=${(e: Event) => void this.model.choose((e.target as HTMLSelectElement).value)}
        >
          <option value="" ?selected=${v.chosen === ""}>My own equation</option>
          <option value=${SET_PREFIX} ?selected=${v.chosen === SET_PREFIX}>
            My own linked equations
          </option>
          <optgroup label="Linked equations">
            ${sets.map(
              ({ id, title }) =>
                html`<option value=${SET_PREFIX + id} ?selected=${v.chosen === SET_PREFIX + id}>
                  ${title}
                </option>`,
            )}
          </optgroup>
          ${byTopic(library).map(
            ([topic, equations]) =>
              html`<optgroup label=${topic}>
                ${equations.map(
                  (e) =>
                    html`<option value=${e.id} ?selected=${v.chosen === e.id}>
                      ${e.title}: ${e.equation}
                    </option>`,
                )}
              </optgroup>`,
          )}
        </select>
      </div>
      ${
        v.chosen === ""
          ? html`<div class="row">
              <label for="written">Write it</label>
              <input
                id="written"
                placeholder="F = m*a"
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                .value=${v.written}
                @change=${(e: Event) => void this.model.write((e.target as HTMLInputElement).value)}
              />
            </div>`
          : nothing
      }
      ${
        v.chosen === SET_PREFIX
          ? html`<div class="row">
              <label for="written-set">Write them</label>
              <textarea
                id="written-set"
                rows="3"
                placeholder=${"x + y = 10\nx*y = 21"}
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                .value=${v.writtenSet}
                @change=${(e: Event) =>
                  void this.model.writeSet((e.target as HTMLTextAreaElement).value)}
              ></textarea>
            </div>`
          : nothing
      }
      ${this.renderDetails()}`;
  }

  /** The chosen equations of the library and when they hold. */
  private renderDetails() {
    const { details, setDetails } = this.view;
    const holds = setDetails?.holds ?? details?.holds;
    if (holds === undefined) return nothing;
    const equations = setDetails?.equations ?? [details?.equation ?? ""];
    return html`${equations.map((e) => html`<p class="equation">${e}</p>`)}
      <p class="note">Holds when: ${holds}.</p>`;
  }

  private placeholder(x: EquationVariable): string {
    if (x.constant !== "") return `the constant ${x.constant}`;
    return x.unit === "" ? "such as 3, 1/2 or 3[m]" : "";
  }

  /** Choose a variable of the browser for a field, which gets a copy of its value. */
  private renderPick(x: EquationVariable) {
    const usable = this.variables.flatMap(({ name, data }) => {
      const text = formulaText({ data });
      return text === null ? [] : [{ name, text }];
    });
    if (usable.length === 0) return nothing;
    const from = usable.find(({ name }) => name === this.filledFrom.get(x.name));
    // Only while the field still has that value.
    const current = from?.text === valueOf(this.view.values, x.name) ? from.name : "";
    return html`<select
      aria-label=${`Fill ${x.name} from a variable`}
      title="Copy the value of one of your variables here"
      @change=${(e: Event) => {
        const pick = usable.find(({ name }) => name === (e.target as HTMLSelectElement).value);
        if (pick === undefined) return;
        this.filledFrom.set(x.name, pick.name);
        this.model.setValue(x.name, pick.text);
        this.requestUpdate();
      }}
    >
      <option value="" .selected=${current === ""}>Variable</option>
      ${usable.map(
        ({ name, text }) =>
          html`<option value=${name} .selected=${current === name}>
            ${name} = ${text.length > 30 ? `${text.slice(0, 27)}...` : text}
          </option>`,
      )}
    </select>`;
  }

  private renderVariable(x: EquationVariable) {
    const v = this.view;
    const unit = x.unit === "" || x.unit === "1" ? "" : ` [${x.unit}]`;
    const { level } = this;
    const pick = this.renderPick(x);
    return html`<li class=${pick === nothing ? "variable" : "variable many"}>
      <label for=${`v-${x.name}`}
        ><b>${x.name}</b>${x.description === "" ? "" : `: ${x.description}`}${unit}${
          v.found.includes(x.name) ? html`<span class="found"> (found)</span>` : nothing
        }</label
      >
      <input
        id=${`v-${x.name}`}
        placeholder=${this.placeholder(x)}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        .value=${valueOf(v.values, x.name)}
        @input=${(e: Event) => this.model.setValue(x.name, (e.target as HTMLInputElement).value)}
      />
      <span class="do"
        ><button
          aria-label=${`Take level ${level?.n ?? 1} of the stack for ${x.name}`}
          title=${level === null ? "The stack is empty" : `Copy level ${level.n} of the stack here`}
          ?disabled=${level === null}
          @click=${() => level !== null && this.model.setValue(x.name, level.text)}
        >
          Take
        </button>
        ${pick}
        ${
          this.linked
            ? nothing
            : html`<button
                aria-label=${`Solve for ${x.name}`}
                ?disabled=${v.busy}
                @click=${() => void this.model.solve(x.name)}
              >
                Solve
              </button>`
        }</span
      >
    </li>`;
  }

  private renderGuesses() {
    return html`<details class="extra">
      <summary>Guesses</summary>
      <div class="row">
        <label for="guess">Guesses</label>
        <input
          id="guess"
          placeholder="x=1, y=2"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          .value=${this.view.guess}
          @input=${(e: Event) => this.model.setGuess((e.target as HTMLInputElement).value)}
        />
      </div>
      <p class="note">
        Where a search starts when the equations have no formula for an unknown. Another guess can
        find another solution.
      </p>
    </details>`;
  }

  private renderExtra() {
    const v = this.view;
    return html`<details class="extra">
      <summary>Guess and unit of the answer</summary>
      <div class="row">
        <label for="guess">Guess</label>
        <input
          id="guess"
          placeholder="0"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          .value=${v.guess}
          @input=${(e: Event) => this.model.setGuess((e.target as HTMLInputElement).value)}
        />
      </div>
      <p class="note">
        Where the search starts when an equation has no formula for the unknown. Give it a unit when
        the values have units, such as 1[s].
      </p>
      <div class="row">
        <label for="to">Answer in</label>
        <input
          id="to"
          placeholder="km/h"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          .value=${v.to}
          @input=${(e: Event) => this.model.setUnit((e.target as HTMLInputElement).value)}
        />
      </div>
    </details>`;
  }

  /** An answer in the chosen number style; Use and To stack take the value itself. */
  private shown(answer: SolverAnswer): string {
    const text = showNumbers(answer.text, this.format);
    return answer.decimal === "" ? text : `${text} ≈ ${showNumbers(answer.decimal, this.format)}`;
  }

  private async toggleStore(key: string): Promise<void> {
    this.storing = this.storing?.key === key ? null : { key, problem: "" };
    this.stored = null;
    await this.updateComplete;
    if (this.storing === null) {
      this.renderRoot.querySelector<HTMLElement>(`button[data-store="${key}"]`)?.focus();
      return;
    }
    this.renderRoot.querySelector<HTMLInputElement>("#store-name")?.select();
    this.renderRoot.querySelector("form.store")?.scrollIntoView({ block: "nearest" });
  }

  private async onStore(e: Event, key: string, index: number, value?: number): Promise<void> {
    e.preventDefault();
    const input = this.renderRoot.querySelector<HTMLInputElement>("#store-name");
    if (input === null) return;
    const name = input.value.trim();
    const problem = await this.model.store(name, index, value);
    if (problem !== null) {
      this.storing = { key, problem };
      input.focus();
      return;
    }
    await this.toggleStore(key);
    this.stored = { key, name };
  }

  /** The Store button of an answer, and its form or what became of it. `name` is the letter that was solved for. */
  private renderStore(name: string, index: number, value?: number) {
    const key = `${index}-${value ?? ""}`;
    const open = this.storing?.key === key;
    return html`<button
        data-store=${key}
        aria-label=${`Store ${name} as a variable`}
        aria-expanded=${String(open)}
        @click=${() => void this.toggleStore(key)}
      >
        Store
      </button>
      ${
        open
          ? html`<form
              class="store"
              @submit=${(e: Event) => void this.onStore(e, key, index, value)}
              @keydown=${(e: KeyboardEvent) => {
                if (e.key !== "Escape") return;
                e.stopPropagation();
                void this.toggleStore(key);
              }}
            >
              <label for="store-name">Store as</label>
              <input
                id="store-name"
                list="store-names"
                maxlength=${MAX_NAME_CHARS}
                autocomplete="off"
                autocapitalize="off"
                spellcheck="false"
                aria-describedby="store-problem"
                .value=${nameProblem(name) === null ? name : ""}
              />
              <datalist id="store-names">
                ${this.variables.map((v) => html`<option value=${v.name}></option>`)}
              </datalist>
              <button type="submit">Save</button>
              <span id="store-problem" class="error" role="alert">${this.storing?.problem}</span>
            </form>`
          : this.stored?.key === key
            ? html`<span class="note">Stored as ${this.stored.name}.</span>`
            : nothing
      }`;
  }

  private renderAnswer(answer: SolverAnswer, i: number) {
    const v = this.view;
    const used = valueOf(v.values, v.solvedFor) === answer.text;
    const conditions = answer.conditions.join(" and ");
    return html`<li class="answer">
      <span class="value"
        >${v.solvedFor} =
        ${this.shown(answer)}${conditions === "" ? "" : `, if ${conditions}`}</span
      >
      ${
        used
          ? nothing
          : html`<button
              aria-label=${`Use ${showNumbers(answer.text, this.format)} for ${v.solvedFor}`}
              @click=${() => this.model.use(i)}
            >
              Use
            </button>`
      }
      <button
        aria-label=${`Put ${showNumbers(answer.text, this.format)} on the stack`}
        @click=${() => void this.model.push(i)}
      >
        To stack
      </button>
      ${this.renderStore(v.solvedFor, i)}
    </li>`;
  }

  private renderSetSolution(s: SetSolution, i: number, count: number) {
    const title = count === 1 ? "The solution" : `Solution ${i + 1} of ${count}`;
    const { found, values } = this.view;
    const used =
      found.length > 0 && s.values.every(([name, a]) => valueOf(values, name) === a.text);
    return html`<section class="solution" aria-label=${title}>
      <div class="row">
        <h3>${title}</h3>
        ${
          used
            ? nothing
            : html`<button
                aria-label=${`Use solution ${i + 1}`}
                @click=${() => this.model.useSolution(i)}
              >
                Use
              </button>`
        }
      </div>
      <ul>
        ${s.values.map(
          ([name, a], k) =>
            html`<li class="answer">
              <span class="value">${name} = ${this.shown(a)}</span>
              <button
                aria-label=${`Put ${name} = ${showNumbers(a.text, this.format)} on the stack`}
                @click=${() => void this.model.push(i, k)}
              >
                To stack
              </button>
              ${this.renderStore(name, i, k)}
            </li>`,
        )}
      </ul>
      ${
        s.missing.length === 0
          ? nothing
          : html`<p class="note">
              Not found from these values: ${s.missing.join(", ")}. Give one more.
            </p>`
      }
      ${s.steps.map(
        (step) =>
          html`<p class="note">
            ${step.names.join(", ")} from
            ${step.equations}${
              step.method === "search"
                ? ", by a search: approximate, and there may be other solutions"
                : ""
            }.
          </p>`,
      )}
    </section>`;
  }

  private renderSolution() {
    const { solutions } = this.view;
    if (solutions !== null)
      return solutions.map((s, i) => this.renderSetSolution(s, i, solutions.length));
    const s = this.view.solution;
    if (s === null) return nothing;
    return html`<ul>
        ${s.answers.map((a, i) => this.renderAnswer(a, i))}
      </ul>
      ${
        s.method === "search"
          ? html`<p class="note">
              Approximate: there is no formula for ${this.view.solvedFor}, so this was found by a
              search from the guess. There may be other answers.
            </p>`
          : nothing
      }
      ${s.notes.map((n) => html`<p class="note">${n}</p>`)}`;
  }

  /** What stands under the fields: what to do, and the settings. */
  private renderActions() {
    const v = this.view;
    if (this.linked)
      return html`<p class="note">
          Fill in what you know and leave the rest empty. A value that is marked as found is worked
          out again.
        </p>
        <div class="row">
          <button class="primary" ?disabled=${v.busy} @click=${() => void this.model.solveSet()}>
            Solve for the rest
          </button>
        </div>
        ${this.renderGuesses()}`;
    return html`<p class="note">
        Fill in what you know and press Solve beside what you
        want.${v.chosen === "" ? " A field left empty stays a letter in the answer." : ""}
      </p>
      ${this.renderExtra()}`;
  }

  /** What to do when there are no variables yet. */
  private get prompt(): string {
    const { chosen } = this.view;
    if (chosen === "")
      return "Write an equation with * for products and press Enter, or choose one from the library.";
    return chosen === SET_PREFIX
      ? "Write one equation to a line, with * for products, and then leave the box."
      : "";
  }

  protected override render() {
    if (!this.ready) return this.renderOff();
    const v = this.view;
    const names = v.variables;
    return html`${this.renderChoice()}
      ${
        names.length === 0
          ? html`<p class="note">${this.prompt}</p>`
          : html`<ul class="variables" aria-label="Variables">
                ${repeat(
                  names,
                  (x) => `${v.chosen} ${x.name}`,
                  (x) => this.renderVariable(x),
                )}
              </ul>
              ${this.renderActions()}`
      }
      ${v.error === "" ? nothing : html`<p class="error" role="alert">${v.error}</p>`}
      <div class="answers" role="group" aria-label="Answers" aria-live="polite">
        ${this.renderSolution()}
      </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "forge-solver": ForgeSolver;
  }
}
