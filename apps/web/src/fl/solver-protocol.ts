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
  | SolveQuery;

export interface SolveQuery {
  readonly op: "solve";
  readonly source: "library" | "written";
  readonly equation: string;
  /** Name and text of each variable that has a value. */
  readonly known: readonly (readonly [string, string])[];
  readonly unknown: string;
  readonly guess: string;
  /** The unit of the answer; empty for the one it comes in. */
  readonly to: string;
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
  | { readonly op: "solve"; readonly solution: Solution };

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

/** Validate a query received by the worker; null for anything malformed. */
export function parseSolverQuery(v: unknown): SolverQuery | null {
  if (!isDict(v)) return null;
  const { op, equation } = v;
  if (op === "library") return { op };
  if (!isText(equation)) return null;
  if (op === "describe" || op === "names") return { op, equation };
  const { source, known, unknown, guess, to } = v;
  if (op !== "solve" || (source !== "library" && source !== "written")) return null;
  if (!isText(unknown) || !isText(guess) || !isText(to)) return null;
  if (!Array.isArray(known) || known.length > MAX_KNOWN) return null;
  const pairs: [string, string][] = [];
  for (const pair of known as unknown[]) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [name, text] = pair as [unknown, unknown];
    if (!isText(name) || !isText(text)) return null;
    pairs.push([name, text]);
  }
  return { op, source, equation, known: pairs, unknown, guess, to };
}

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
      return hasStrings(d, "equation", "holds", "source") &&
        Array.isArray(d["variables"]) &&
        d["variables"].every((x) => hasStrings(x, "name", "unit", "description", "constant"))
        ? (v as unknown as SolverReply)
        : null;
    }
    case "names":
      return areStrings(v["names"]) ? (v as unknown as SolverReply) : null;
    case "solve": {
      const s = v["solution"];
      return isDict(s) &&
        (s["method"] === "formula" || s["method"] === "search") &&
        areStrings(s["notes"]) &&
        Array.isArray(s["answers"]) &&
        s["answers"].every((a) => hasStrings(a, "text", "decimal") && areStrings(a["conditions"]))
        ? (v as unknown as SolverReply)
        : null;
    }
    default:
      return null;
  }
}
