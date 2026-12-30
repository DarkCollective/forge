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
  EquationSet,
  EquationVariable,
  LibraryEquation,
  Pairs,
  SetDetails,
  SetSolution,
  Solution,
  SolverQuery,
} from "../fl/solver-protocol.js";

/** What stands before the id of a ready set in `chosen`; alone it is a set that the user writes. */
export const SET_PREFIX = "set:";

export interface SolverState {
  /** The library, null until it is loaded. */
  readonly library: readonly LibraryEquation[] | null;
  /** The ready sets of linked equations. */
  readonly sets: readonly EquationSet[];
  /** The id of the chosen equation of the library, "" for one the user writes, or SET_PREFIX and the id of a set. */
  readonly chosen: string;
  readonly written: string;
  /** The user's own linked equations, one to a line. */
  readonly writtenSet: string;
  /** What the library says about the chosen set. */
  readonly setDetails: SetDetails | null;
  /** What the library says about the chosen equation. */
  readonly details: EquationDetails | null;
  readonly variables: readonly EquationVariable[];
  /** The text of each variable that has one. */
  readonly values: Readonly<Record<string, string>>;
  /** The variables whose text is of a solution of the linked equations, and not the user's. */
  readonly found: readonly string[];
  /** A value, or name=value items for linked equations. */
  readonly guess: string;
  /** The unit asked for the answer. */
  readonly to: string;
  readonly busy: boolean;
  readonly error: string;
  readonly solution: Solution | null;
  /** The variable the solution is for. */
  readonly solvedFor: string;
  /** The solutions of linked equations. */
  readonly solutions: readonly SetSolution[] | null;
}

export interface SolverModel {
  getState(): SolverState;
  subscribe(listener: () => void): () => void;
  /** Load the library, once. */
  open(): Promise<void>;
  choose(id: string): Promise<void>;
  write(equation: string): Promise<void>;
  writeSet(equations: string): Promise<void>;
  setValue(name: string, text: string): void;
  setGuess(text: string): void;
  setUnit(text: string): void;
  solve(name: string): Promise<void>;
  /** Solve the linked equations for every variable that has no value of the user's. */
  solveSet(): Promise<void>;
  /** Give the solved variable the text of an answer. */
  use(index: number): void;
  /** Give every variable that was found its text in a solution of the linked equations. */
  useSolution(index: number): void;
  /** Put an answer on the stack of the console: of a solution of linked equations when `value` is given. */
  push(index: number, value?: number): Promise<void>;
  /** Store such an answer as a variable; resolves with what is wrong, or null. */
  store(name: string, index: number, value?: number): Promise<string | null>;
  /** The console has a new session: the values of the answers are gone. */
  forget(): void;
}

export interface SolverModelOptions {
  readonly ask: <Q extends SolverQuery>(query: Q) => Promise<ReplyTo<Q>>;
  readonly act: (action: StackAction) => Promise<string | null>;
}

const messageOf = (e: unknown): string => {
  const text = e instanceof Error ? e.message : String(e);
  return /\bstep limit of \d+ exceeded/.test(text)
    ? "It takes too long to solve this from these values. Give a value of another variable, or a guess."
    : text;
};

/** The text to send for a value: a number of a variable of the library has the unit that stands beside its field. */
export function withUnit(text: string, unit: string): string {
  const t = text.trim();
  return t === "" || unit === "" || unit === "1" || t.includes("[") ? t : `${t}[${unit}]`;
}

/** The text of a variable; a name such as constructor has none until it is given one. */
export function valueOf(values: SolverState["values"], name: string): string {
  return Object.hasOwn(values, name) ? (values[name] ?? "") : "";
}

/** The name=value items of a text; an item without a name is an error. */
export function guessesOf(text: string): Pairs {
  return text
    .split(/[,;\n]/)
    .filter((item) => item.trim() !== "")
    .map((item) => {
      const at = item.indexOf("=");
      const name = item.slice(0, Math.max(at, 0)).trim();
      if (name === "") throw new Error("write each guess as name=value, such as x=1");
      return [name, item.slice(at + 1).trim()] as const;
    });
}

const plainVariable = (name: string): EquationVariable => ({
  name,
  unit: "",
  description: "",
  constant: "",
});

export function createSolverModel({ ask, act }: SolverModelOptions): SolverModel {
  let state: SolverState = {
    library: null,
    sets: [],
    chosen: "",
    written: "",
    writtenSet: "",
    setDetails: null,
    details: null,
    variables: [],
    values: {},
    found: [],
    guess: "",
    to: "",
    busy: false,
    error: "",
    solution: null,
    solvedFor: "",
    solutions: null,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<SolverState>): void => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  const noAnswer = { error: "", solution: null, solvedFor: "", solutions: null } as const;

  /** Counts the questions, so that only the answer to the newest one is shown. */
  let turn = 0;
  /** The library is being loaded, by one question after another. */
  let opening = false;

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

  /** The values of the names that are still there. */
  const kept = (names: readonly string[]): SolverState["values"] =>
    Object.fromEntries(Object.entries(state.values).filter(([n]) => names.includes(n)));
  /** The values of the user, without those that a solution gave. */
  const own = (): SolverState["values"] =>
    Object.fromEntries(Object.entries(state.values).filter(([n]) => !state.found.includes(n)));

  /** The user wrote equations: ask for their variables, and keep the values of those still there. */
  async function rewrite(
    text: string,
    query: Extract<SolverQuery, { op: "names" | "set-names" }>,
  ): Promise<void> {
    if (text.trim() === "") {
      turn++;
      set({ ...noAnswer, busy: false, variables: [], found: [] });
      return;
    }
    set({ values: own(), found: [] });
    await question(query, ({ names }) => ({
      variables: names.map(plainVariable),
      values: kept(names),
    }));
    if (state.error !== "") set({ variables: [] });
  }

  /** The place of an answer in the worker, which has the values of all the solutions in one list; -1 for none. */
  function placeOf(index: number, value?: number): number {
    if (value === undefined) return state.solution?.answers[index] === undefined ? -1 : index;
    const { solutions } = state;
    if (solutions?.[index]?.values[value] === undefined) return -1;
    return solutions.slice(0, index).reduce((n, s) => n + s.values.length, value);
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },

    async open() {
      if (state.library !== null || state.busy || state.error !== "" || opening) return;
      opening = true;
      await question({ op: "sets" }, ({ sets }) => ({ sets }));
      if (state.error === "") await question({ op: "library" }, (r) => ({ library: r.equations }));
      opening = false;
    },

    async choose(id) {
      set({
        chosen: id,
        details: null,
        setDetails: null,
        variables: [],
        values: {},
        found: [],
        guess: "",
        to: "",
      });
      if (id === "") return this.write(state.written);
      if (id === SET_PREFIX) return this.writeSet(state.writtenSet);
      if (id.startsWith(SET_PREFIX)) {
        await question({ op: "describe-set", set: id.slice(SET_PREFIX.length) }, (r) => ({
          setDetails: r.details,
          variables: r.details.variables,
        }));
        return;
      }
      await question({ op: "describe", equation: id }, ({ details }) => ({
        details,
        variables: details.variables,
      }));
    },

    async write(equation) {
      set({ written: equation });
      await rewrite(equation, { op: "names", equation });
    },

    async writeSet(equations) {
      set({ writtenSet: equations });
      await rewrite(equations, { op: "set-names", equations });
    },

    setValue(name, text) {
      if (valueOf(state.values, name) === text) return;
      // What was found from the old values goes with them.
      set({ ...noAnswer, values: { ...own(), [name]: text }, found: [] });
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

    async solveSet() {
      if (state.busy) return;
      const { chosen, writtenSet, variables, guess } = state;
      const values = own();
      let guesses: Pairs;
      try {
        guesses = guessesOf(guess);
      } catch (e) {
        set({ ...noAnswer, error: messageOf(e) });
        return;
      }
      const known = variables
        .map((v) => [v.name, withUnit(valueOf(values, v.name), v.unit)] as const)
        .filter(([, text]) => text !== "");
      const units = new Map(variables.map((v) => [v.name, v.unit]));
      const library = chosen !== SET_PREFIX;
      set({ values, found: [] });
      await question(
        {
          op: "solve-set",
          source: library ? "library" : "written",
          set: library ? chosen.slice(SET_PREFIX.length) : writtenSet,
          known,
          guesses: guesses.map(([name, text]) => [name, withUnit(text, units.get(name) ?? "")]),
        },
        ({ solutions }) => ({ solutions }),
      );
      if (state.solutions?.length === 1) this.useSolution(0);
    },

    useSolution(index) {
      const solution = state.solutions?.[index];
      if (solution === undefined) return;
      const texts = solution.values.map(([name, answer]) => [name, answer.text] as const);
      set({
        values: { ...own(), ...Object.fromEntries(texts) },
        found: texts.map(([name]) => name),
      });
    },

    use(index) {
      const answer = state.solution?.answers[index];
      if (answer === undefined) return;
      set({ values: { ...state.values, [state.solvedFor]: answer.text } });
    },

    async push(index, value) {
      const place = placeOf(index, value);
      if (place >= 0) await act({ op: "answer", index: place });
    },

    async store(name, index, value) {
      const place = placeOf(index, value);
      return place < 0
        ? "that answer is no longer there: solve again"
        : act({ op: "store-answer", index: place, name });
    },

    forget() {
      turn++;
      set({ ...noAnswer, busy: false });
    },
  };
}
