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
// The solver form's state (UI.md section 5.4): an equation, a text for each variable and the last solution. Free of the
// DOM. The values of the answers stay in the worker; the page only asks for one to be put on the stack.
import type { ReplyTo } from "../fl/console-client.js";
import type { StackAction } from "../fl/protocol.js";
import type {
  EquationDetails,
  EquationVariable,
  LibraryEquation,
  Solution,
  SolverQuery,
} from "../fl/solver-protocol.js";

export interface SolverState {
  /** The library, null until it is loaded. */
  readonly library: readonly LibraryEquation[] | null;
  /** The id of the chosen equation of the library, or "" for one the user writes. */
  readonly chosen: string;
  readonly written: string;
  /** What the library says about the chosen equation. */
  readonly details: EquationDetails | null;
  readonly variables: readonly EquationVariable[];
  /** The text of each variable that has one. */
  readonly values: Readonly<Record<string, string>>;
  readonly guess: string;
  /** The unit asked for the answer. */
  readonly to: string;
  readonly busy: boolean;
  readonly error: string;
  readonly solution: Solution | null;
  /** The variable the solution is for. */
  readonly solvedFor: string;
}

export interface SolverModel {
  getState(): SolverState;
  subscribe(listener: () => void): () => void;
  /** Load the library, once. */
  open(): Promise<void>;
  choose(id: string): Promise<void>;
  write(equation: string): Promise<void>;
  setValue(name: string, text: string): void;
  setGuess(text: string): void;
  setUnit(text: string): void;
  solve(name: string): Promise<void>;
  /** Give the solved variable the text of an answer. */
  use(index: number): void;
  /** Put an answer on the stack of the console. */
  push(index: number): Promise<void>;
  /** The console has a new session: the values of the answers are gone. */
  forget(): void;
}

export interface SolverModelOptions {
  readonly ask: <Q extends SolverQuery>(query: Q) => Promise<ReplyTo<Q>>;
  readonly act: (action: StackAction) => Promise<void>;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The text to send for a value: a number of a variable of the library has the unit that stands beside its field. */
export function withUnit(text: string, unit: string): string {
  const t = text.trim();
  return t === "" || unit === "" || unit === "1" || t.includes("[") ? t : `${t}[${unit}]`;
}

/** The text of a variable; a name such as constructor has none until it is given one. */
export function valueOf(values: SolverState["values"], name: string): string {
  return Object.hasOwn(values, name) ? (values[name] ?? "") : "";
}

export function createSolverModel({ ask, act }: SolverModelOptions): SolverModel {
  let state: SolverState = {
    library: null,
    chosen: "",
    written: "",
    details: null,
    variables: [],
    values: {},
    guess: "",
    to: "",
    busy: false,
    error: "",
    solution: null,
    solvedFor: "",
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<SolverState>): void => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const noAnswer = { error: "", solution: null, solvedFor: "" } as const;

  /** Counts the questions, so that only the answer to the newest one is shown. */
  let turn = 0;

  async function question<Q extends SolverQuery>(
    query: Q,
    show: (reply: ReplyTo<Q>) => Partial<SolverState>,
  ): Promise<void> {
    const mine = ++turn;
    set({ ...noAnswer, busy: true });
    try {
      const reply = await ask(query);
      if (mine === turn) set({ ...show(reply), busy: false });
    } catch (e) {
      if (mine === turn) set({ busy: false, error: messageOf(e) });
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    async open() {
      if (state.library !== null || state.busy) return;
      await question({ op: "library" }, (r) => ({ library: r.equations }));
    },

    async choose(id) {
      set({ chosen: id, details: null, variables: [], values: {}, guess: "", to: "" });
      if (id === "") {
        await this.write(state.written);
        return;
      }
      await question({ op: "describe", equation: id }, ({ details }) => ({
        details,
        variables: details.variables,
      }));
    },

    async write(equation) {
      set({ written: equation });
      if (equation.trim() === "") {
        turn++;
        set({ ...noAnswer, busy: false, variables: [] });
        return;
      }
      await question({ op: "names", equation }, ({ names }) => ({
        variables: names.map((name) => ({ name, unit: "", description: "", constant: "" })),
        // A name that is still there keeps its value.
        values: Object.fromEntries(Object.entries(state.values).filter(([n]) => names.includes(n))),
      }));
      if (state.error !== "") set({ variables: [] });
    },

    setValue(name, text) {
      if (valueOf(state.values, name) === text) return;
      set({ ...noAnswer, values: { ...state.values, [name]: text } });
    },
    setGuess: (guess) => set({ guess }),
    setUnit: (to) => set({ to }),

    async solve(name) {
      if (state.busy) return;
      const { chosen, written, variables, values } = state;
      const known = variables
        .filter((v) => v.name !== name)
        .map((v) => [v.name, withUnit(valueOf(values, v.name), v.unit)] as const)
        .filter(([, text]) => text !== "");
      const library = chosen !== "";
      await question(
        {
          op: "solve",
          source: library ? "library" : "written",
          equation: library ? chosen : written,
          known,
          unknown: name,
          guess: state.guess,
          to: state.to,
        },
        ({ solution }) => ({ solution, solvedFor: name }),
      );
      // The one answer becomes the value, so that the next unknown can be solved for at once.
      const only = state.solution?.answers.length === 1 ? state.solution.answers[0] : undefined;
      if (only !== undefined && only.conditions.length === 0) this.use(0);
    },

    use(index) {
      const answer = state.solution?.answers[index];
      if (answer === undefined) return;
      set({ values: { ...state.values, [state.solvedFor]: answer.text } });
    },

    async push(index) {
      if (state.solution?.answers[index] !== undefined) await act({ op: "answer", index });
    },

    forget() {
      turn++;
      set({ ...noAnswer, busy: false });
    },
  };
}
