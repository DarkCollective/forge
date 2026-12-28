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
import type { SolverAnswer, SolverQuery, SolverReply } from "./solver-protocol.js";

const str = (v: string): Value => ({ tag: "str", v });
const list = (v: Value[]): Value => ({ tag: "list", v });

/** The word that answers a query, and the stack it takes. */
export function solverCall(q: SolverQuery): { readonly word: string; readonly stack: Value[] } {
  switch (q.op) {
    case "library":
      return { word: "eqform:library", stack: [] };
    case "describe":
      return { word: "eqform:describe", stack: [str(q.equation)] };
    case "names":
      return { word: "eqform:names", stack: [str(q.equation)] };
    case "solve": {
      const rest = [str(q.unknown), str(q.guess), str(q.to)];
      if (q.source === "written") {
        const known = q.known.map(([name, text]) => list([str(name), str(text)]));
        return { word: "eqform:written", stack: [str(q.equation), list(known), ...rest] };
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

/** The value a word of `eqform` left as the reply to its query, with the values of the answers of a solution. */
export function solverReply(
  q: SolverQuery,
  top: Value | undefined,
): { readonly reply: SolverReply; readonly values: readonly Value[] } {
  if (q.op === "library") {
    const equations = itemsOf(top).map((row) => {
      const [id = "", topic = "", title = "", equation = ""] = textsOf(row);
      return { id, topic, title, equation };
    });
    return { reply: { op: "library", equations }, values: [] };
  }
  if (q.op === "names") return { reply: { op: "names", names: textsOf(top) }, values: [] };
  if (q.op === "describe") {
    const [equation, holds, source, variables] = itemsOf(top);
    const details = {
      equation: textOf(equation),
      holds: textOf(holds),
      source: textOf(source),
      variables: itemsOf(variables).map((row) => {
        const [name = "", unit = "", description = "", constant = ""] = textsOf(row);
        return { name, unit, description, constant };
      }),
    };
    return { reply: { op: "describe", details }, values: [] };
  }
  const result = fieldsOf(top);
  const answers: SolverAnswer[] = [];
  const values: Value[] = [];
  for (const answer of itemsOf(result.get("answers")).map(fieldsOf)) {
    const value = answer.get("value");
    if (value === undefined) continue;
    values.push(value);
    answers.push({
      text: textOf(answer.get("text")),
      decimal: textOf(answer.get("decimal")),
      conditions: textsOf(answer.get("conditions")),
    });
  }
  const method = textOf(result.get("method")) === "search" ? "search" : "formula";
  const solution = { method, answers, notes: textsOf(result.get("notes")) } as const;
  return { reply: { op: "solve", solution }, values };
}
