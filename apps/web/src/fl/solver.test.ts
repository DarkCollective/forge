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
import type { Value } from "@forge/lang";
import { describe, expect, it } from "vitest";
import { parseClientMessage, parseWorkerMessage } from "./protocol.js";
import { parseSolverQuery, parseSolverReply, type SolveQuery } from "./solver-protocol.js";
import { solverCall, solverReply } from "./solver-values.js";

const str = (v: string): Value => ({ tag: "str", v });
const list = (...v: Value[]): Value => ({ tag: "list", v });
const record = (o: Record<string, Value>): Value => ({
  tag: "record",
  v: new Map(Object.entries(o)),
});

const query: SolveQuery = {
  op: "solve",
  source: "written",
  equation: "F=m*a",
  known: [["F", "6"]],
  unknown: "a",
  guess: "",
  to: "",
};

describe("the solver messages", () => {
  it("accepts the queries and refuses malformed ones", () => {
    for (const q of [
      { op: "library" },
      { op: "names", equation: "x" },
      { op: "describe", equation: "x" },
      query,
    ])
      expect(parseSolverQuery(q)).toEqual(q);
    for (const q of [
      null,
      { op: "names" },
      { ...query, source: "other" },
      { ...query, known: [["F"]] },
      { ...query, known: [["F", 6]] },
      { ...query, known: Array.from({ length: 65 }, () => ["F", "6"]) },
      { ...query, guess: "1".repeat(5000) },
    ])
      expect(parseSolverQuery(q)).toBeNull();
    expect(parseClientMessage({ type: "solver", id: 1, query })).toEqual({
      type: "solver",
      id: 1,
      query,
    });
    expect(parseClientMessage({ type: "solver", id: 1, query: {} })).toBeNull();
  });

  it("wants a reply or an error in the result, not both and not neither", () => {
    const reply = { op: "names", names: ["x"] };
    const error = { code: "E_RANGE", message: "no" };
    const base = { type: "solver-result", id: 1 };
    expect(parseWorkerMessage({ ...base, reply })).toEqual({ ...base, reply });
    expect(parseWorkerMessage({ ...base, error })).toEqual({ ...base, error });
    expect(parseWorkerMessage(base)).toBeNull();
    expect(parseWorkerMessage({ ...base, reply, error })).toBeNull();
    expect(parseWorkerMessage({ ...base, reply: { op: "names", names: [1] } })).toBeNull();
    const solution = { method: "guess", answers: [], notes: [] };
    expect(parseSolverReply({ op: "solve", solution })).toBeNull();
  });
});

describe("solverCall", () => {
  it("gives the texts to the word as values", () => {
    const hostile = '" drop "x';
    expect(solverCall({ ...query, equation: hostile })).toEqual({
      word: "eqform:written",
      stack: [str(hostile), list(list(str("F"), str("6"))), str("a"), str(""), str("")],
    });
  });

  it("writes one value to a line for the library, so that a value cannot bring another", () => {
    const q = {
      ...query,
      source: "library",
      known: [
        ["v", "1;w=2"],
        ["t", "3[s]"],
      ],
    } as SolveQuery;
    expect(solverCall(q).stack[1]).toEqual(str("v=1 w=2\nt=3[s]"));
  });
});

describe("solverReply", () => {
  it("splits a solution into plain data and the values for the stack", () => {
    const three: Value = { tag: "int", v: 3 };
    const top = record({
      method: str("search"),
      notes: list(str("n")),
      answers: list(
        record({ value: three, text: str("3"), decimal: str(""), conditions: list(str("m != 0")) }),
      ),
    });
    expect(solverReply(query, top)).toEqual({
      values: [three],
      reply: {
        op: "solve",
        solution: {
          method: "search",
          answers: [{ text: "3", decimal: "", conditions: ["m != 0"] }],
          notes: ["n"],
        },
      },
    });
  });
});
