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
// What the solver form of the console asks of the worker and what it gets back (UI.md section 5.4). Plain data: the values
// of the answers stay in the worker, which puts one on the stack when asked to.

/** The pack whose internal vocabulary `eqform` answers the form. */
export const SOLVER_PACK = "eqlib";

export type SolverQuery =
  | { readonly op: "library" }
  /** `equation` is the id of an equation of the library. */
  | { readonly op: "describe"; readonly equation: string }
  /** `equation` is one that the user wrote. */
  | { readonly op: "names"; readonly equation: string }
  /** The ready sets of linked equations. */
  | { readonly op: "sets" }
  /** `set` is the id of a ready set. */
  | { readonly op: "describe-set"; readonly set: string }
  /** `equations` are written ones, one to a line. */
  | { readonly op: "set-names"; readonly equations: string }
  | SolveQuery
  | SolveSetQuery;

export interface SolveQuery {
  readonly op: "solve";
  readonly source: "library" | "written";
  readonly equation: string;
  /** Name and text of each variable that has a value. */
  readonly known: Pairs;
  readonly unknown: string;
  readonly guess: string;
  /** The unit of the answer; empty for the one it comes in. */
  readonly to: string;
}

export type Pairs = readonly (readonly [string, string])[];

/** Linked equations, solved for every variable that is not in `known`. */
export interface SolveSetQuery {
  readonly op: "solve-set";
  readonly source: "library" | "written";
  /** The id of a ready set, or the written equations, one to a line. */
  readonly set: string;
  readonly known: Pairs;
  /** Where a search starts, by variable. */
  readonly guesses: Pairs;
}

export interface EquationSet {
  readonly id: string;
  readonly title: string;
}

export interface SetDetails {
  readonly equations: readonly string[];
  readonly holds: string;
  readonly variables: readonly EquationVariable[];
}

/** Values that satisfy all the equations at once. */
export interface SetSolution {
  readonly values: readonly (readonly [string, SolverAnswer])[];
  /** In the order in which the values were found. */
  readonly steps: readonly {
    readonly names: readonly string[];
    readonly equations: string;
    readonly method: "formula" | "search";
  }[];
  /** The variables that the values given do not fix. */
  readonly missing: readonly string[];
}

export interface LibraryEquation {
  readonly id: string;
  readonly topic: string;
  readonly title: string;
  readonly equation: string;
}

export interface EquationVariable {
  readonly name: string;
  /** "1" for a plain number. */
  readonly unit: string;
  readonly description: string;
  /** The constant it takes its value from when it has none, or "". */
  readonly constant: string;
}

export interface EquationDetails {
  readonly equation: string;
  readonly holds: string;
  readonly source: string;
  readonly variables: readonly EquationVariable[];
}

export interface SolverAnswer {
  readonly text: string;
  /** Its decimal, or "" when the text is one. */
  readonly decimal: string;
  readonly conditions: readonly string[];
}

export interface Solution {
  /** `formula`: every answer a formula gives. `search`: the one next to the guess. */
  readonly method: "formula" | "search";
  readonly answers: readonly SolverAnswer[];
  readonly notes: readonly string[];
}

export type SolverReply =
  | { readonly op: "library"; readonly equations: readonly LibraryEquation[] }
  | { readonly op: "describe"; readonly details: EquationDetails }
  | { readonly op: "names"; readonly names: readonly string[] }
  | { readonly op: "sets"; readonly sets: readonly EquationSet[] }
  | { readonly op: "describe-set"; readonly details: SetDetails }
  | { readonly op: "set-names"; readonly names: readonly string[] }
  | { readonly op: "solve"; readonly solution: Solution }
  | { readonly op: "solve-set"; readonly solutions: readonly SetSolution[] };

const MAX_KNOWN = 64;
const MAX_TEXT = 4096;

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_TEXT;
const areStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
/** A check that every named field is a string. */
const hasStrings = (v: unknown, ...keys: readonly string[]): v is Dict =>
  isDict(v) && keys.every((k) => typeof v[k] === "string");

/** Name and text pairs, or null. */
function parsePairs(v: unknown): [string, string][] | null {
  if (!Array.isArray(v) || v.length > MAX_KNOWN) return null;
  const pairs: [string, string][] = [];
  for (const pair of v as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [name, text] = pair as [unknown, unknown];
    if (!isText(name) || !isText(text)) return null;
    pairs.push([name, text]);
  }
  return pairs;
}

function parseSolveSet({ source, set, known, guesses }: Dict): SolverQuery | null {
  if ((source !== "library" && source !== "written") || !isText(set)) return null;
  const pairs = parsePairs(known);
  const starts = parsePairs(guesses);
  if (pairs === null || starts === null) return null;
  return { op: "solve-set", source, set, known: pairs, guesses: starts };
}

/** Validate a query received by the worker; null for anything malformed. */
export function parseSolverQuery(v: unknown): SolverQuery | null {
  if (!isDict(v)) return null;
  const { op, equation, equations, set } = v;
  if (op === "library" || op === "sets") return { op };
  if (op === "describe-set") return isText(set) ? { op, set } : null;
  if (op === "set-names") return isText(equations) ? { op, equations } : null;
  if (op === "solve-set") return parseSolveSet(v);
  if (!isText(equation)) return null;
  if (op === "describe" || op === "names") return { op, equation };
  const { source, known, unknown, guess, to } = v;
  if (op !== "solve" || (source !== "library" && source !== "written")) return null;
  if (!isText(unknown) || !isText(guess) || !isText(to)) return null;
  const pairs = parsePairs(known);
  return pairs === null ? null : { op, source, equation, known: pairs, unknown, guess, to };
}

const isMethod = (v: unknown): boolean => v === "formula" || v === "search";
const isAnswer = (v: unknown): boolean =>
  hasStrings(v, "text", "decimal") && areStrings(v["conditions"]);
const areVariables = (v: unknown): boolean =>
  Array.isArray(v) && v.every((x) => hasStrings(x, "name", "unit", "description", "constant"));

const isSetSolution = (v: unknown): boolean =>
  isDict(v) &&
  areStrings(v["missing"]) &&
  Array.isArray(v["steps"]) &&
  v["steps"].every(
    (s) => hasStrings(s, "equations") && areStrings(s["names"]) && isMethod(s["method"]),
  ) &&
  Array.isArray(v["values"]) &&
  v["values"].every(
    (p) => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && isAnswer(p[1]),
  );

/** Validate a reply received by the page; null for anything malformed. */
export function parseSolverReply(v: unknown): SolverReply | null {
  if (!isDict(v)) return null;
  switch (v["op"]) {
    case "library": {
      const list = v["equations"];
      return Array.isArray(list) &&
        list.every((e) => hasStrings(e, "id", "topic", "title", "equation"))
        ? (v as unknown as SolverReply)
        : null;
    }
    case "describe": {
      const d = v["details"];
      return hasStrings(d, "equation", "holds", "source") && areVariables(d["variables"])
        ? (v as unknown as SolverReply)
        : null;
    }
    case "sets": {
      const sets = v["sets"];
      return Array.isArray(sets) && sets.every((x) => hasStrings(x, "id", "title"))
        ? (v as unknown as SolverReply)
        : null;
    }
    case "describe-set": {
      const d = v["details"];
      return hasStrings(d, "holds") && areStrings(d["equations"]) && areVariables(d["variables"])
        ? (v as unknown as SolverReply)
        : null;
    }
    case "solve-set": {
      const solutions = v["solutions"];
      return Array.isArray(solutions) && solutions.every(isSetSolution)
        ? (v as unknown as SolverReply)
        : null;
    }
    case "set-names":
    case "names":
      return areStrings(v["names"]) ? (v as unknown as SolverReply) : null;
    case "solve": {
      const s = v["solution"];
      return isDict(s) &&
        isMethod(s["method"]) &&
        areStrings(s["notes"]) &&
        Array.isArray(s["answers"]) &&
        s["answers"].every(isAnswer)
        ? (v as unknown as SolverReply)
        : null;
    }
    default:
      return null;
  }
}
