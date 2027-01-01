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
// The solver form's side of the console worker (UI.md section 5.4): a query as a call of a word of `eqform`, and the lists
// and records it leaves as plain data. The texts of the form go in as values on the stack, never as FL source.
import type { Value } from "@forge/lang";
import type { RunOptionValues } from "./protocol.js";
import type {
  EquationVariable,
  Pairs,
  SetSolution,
  SolverAnswer,
  SolverQuery,
  SolverReply,
} from "./solver-protocol.js";

const str = (v: string): Value => ({ tag: "str", v });
const list = (v: Value[]): Value => ({ tag: "list", v });
const pairsOf = (pairs: Pairs): Value =>
  list(pairs.map(([name, text]) => list([str(name), str(text)])));

const ANGLE = "math.angle";

export interface SolverCall {
  readonly word: string;
  readonly stack: Value[];
  /** The options of the run. */
  readonly options?: RunOptionValues;
}

/** The word that answers a query, the stack it takes and the options it runs with. */
export function solverCall(q: SolverQuery, options?: RunOptionValues): SolverCall {
  const given = options === undefined ? {} : { options };
  if (q.op === "solve-set" && q.source === "library") {
    // The equations of a ready set hold in radians; the unit chosen for angles is the one of the answers.
    const chosen = options?.[ANGLE];
    const angle = chosen === "deg" || chosen === "grad" ? chosen : "rad";
    return {
      word: "eqform:known-set",
      stack: [str(q.set), pairsOf(q.known), pairsOf(q.guesses), str(angle)],
      ...(angle !== "rad" ? { options: { ...options, [ANGLE]: "rad" } } : given),
    };
  }
  return { ...plainCall(q), ...given };
}

function plainCall(q: SolverQuery): SolverCall {
  switch (q.op) {
    case "sets":
      return { word: "eqform:sets", stack: [] };
    case "describe-set":
      return { word: "eqform:describe-set", stack: [str(q.set)] };
    case "set-names":
      return { word: "eqform:set-names", stack: [str(q.equations)] };
    case "solve-set":
      return {
        word: "eqform:written-set",
        stack: [str(q.set), pairsOf(q.known), pairsOf(q.guesses)],
      };
    case "library":
      return { word: "eqform:library", stack: [] };
    case "describe":
      return { word: "eqform:describe", stack: [str(q.equation)] };
    case "names":
      return { word: "eqform:names", stack: [str(q.equation)] };
    case "solve": {
      const rest = [str(q.unknown), str(q.guess), str(q.to)];
      if (q.source === "written") {
        return {
          word: "eqform:written",
          stack: [str(q.equation), pairsOf(q.known), ...rest],
        };
      }
      // One name=value to a line, so that a value cannot end its own item.
      const values = q.known.map(([name, text]) => `${name}=${text.replace(/[\n;,]/g, " ")}`);
      return {
        word: "eqform:known",
        stack: [str(q.equation), str(values.join("\n")), ...rest],
      };
    }
  }
}

const textOf = (v: Value | undefined): string => (v?.tag === "str" ? v.v : "");
const itemsOf = (v: Value | undefined): readonly Value[] => (v?.tag === "list" ? v.v : []);
const textsOf = (v: Value | undefined): string[] => itemsOf(v).map(textOf);
const fieldsOf = (v: Value | undefined): ReadonlyMap<string, Value> =>
  v?.tag === "record" ? v.v : new Map<string, Value>();

const variablesOf = (v: Value | undefined): EquationVariable[] =>
  itemsOf(v).map((row) => {
    const [name = "", unit = "", description = "", constant = ""] = textsOf(row);
    return { name, unit, description, constant };
  });
const methodOf = (v: Value | undefined): "formula" | "search" =>
  textOf(v) === "search" ? "search" : "formula";
const answerOf = (fields: ReadonlyMap<string, Value>): SolverAnswer => ({
  text: textOf(fields.get("text")),
  decimal: textOf(fields.get("decimal")),
  conditions: textsOf(fields.get("conditions")),
});

export interface SolverOutcome {
  readonly reply: SolverReply;
  /** The values of the answers, in the order in which the reply lists them. */
  readonly values: readonly Value[];
}

/** The value a word of `eqform` left as the reply to its query, with the values of the answers of a solution. */
export function solverReply(q: SolverQuery, top: Value | undefined): SolverOutcome {
  switch (q.op) {
    case "library": {
      const equations = itemsOf(top).map((row) => {
        const [id = "", topic = "", title = "", equation = ""] = textsOf(row);
        return { id, topic, title, equation };
      });
      return { reply: { op: q.op, equations }, values: [] };
    }
    case "sets": {
      const sets = itemsOf(top).map((row) => {
        const [id = "", title = ""] = textsOf(row);
        return { id, title };
      });
      return { reply: { op: q.op, sets }, values: [] };
    }
    case "names":
    case "set-names":
      return { reply: { op: q.op, names: textsOf(top) }, values: [] };
    case "describe": {
      const [equation, holds, source, variables] = itemsOf(top);
      const details = {
        equation: textOf(equation),
        holds: textOf(holds),
        source: textOf(source),
        variables: variablesOf(variables),
      };
      return { reply: { op: q.op, details }, values: [] };
    }
    case "describe-set": {
      const [equations, holds, , variables] = itemsOf(top);
      const details = {
        equations: textsOf(equations),
        holds: textOf(holds),
        variables: variablesOf(variables),
      };
      return { reply: { op: q.op, details }, values: [] };
    }
    case "solve": {
      const result = fieldsOf(top);
      const { answers, values } = answersOf(itemsOf(result.get("answers")));
      const solution = {
        method: methodOf(result.get("method")),
        answers,
        notes: textsOf(result.get("notes")),
      };
      return { reply: { op: q.op, solution }, values };
    }
    case "solve-set": {
      const all: Value[] = [];
      const solutions = itemsOf(top)
        .map(fieldsOf)
        .map((s): SetSolution => {
          const pairs = itemsOf(s.get("values")).map(itemsOf);
          const { answers, values } = answersOf(pairs.flatMap(([, answer]) => answer ?? []));
          all.push(...values);
          return {
            values: answers.map((answer, i) => [textOf(pairs[i]?.[0]), answer]),
            steps: itemsOf(s.get("steps"))
              .map(fieldsOf)
              .map((step) => ({
                names: textsOf(step.get("names")),
                equations: textOf(step.get("equations")),
                method: methodOf(step.get("method")),
              })),
            missing: textsOf(s.get("missing")),
          };
        });
      return { reply: { op: q.op, solutions }, values: all };
    }
  }
}

function answersOf(items: readonly Value[]): { answers: SolverAnswer[]; values: Value[] } {
  const answers: SolverAnswer[] = [];
  const values: Value[] = [];
  for (const fields of items.map(fieldsOf)) {
    const value = fields.get("value");
    if (value === undefined) continue;
    values.push(value);
    answers.push(answerOf(fields));
  }
  return { answers, values };
}
