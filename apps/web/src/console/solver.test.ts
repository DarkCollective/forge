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
import { describe, expect, it, vi } from "vitest";
import type { ReplyTo } from "../fl/console-client.js";
import type { SolveQuery, Solution, SolverQuery, SolverReply } from "../fl/solver-protocol.js";
import { createSolverModel, valueOf, withUnit } from "./solver.js";

const details = {
  equation: "v=v0+a*t",
  holds: "always",
  source: "a book",
  variables: ["v", "v0", "a", "t"].map((name) => ({
    name,
    unit: name === "a" ? "m/s^2" : "m/s",
    description: "",
    constant: "",
  })),
};
const one = (text: string, conditions: string[] = []): Solution => ({
  method: "formula",
  answers: [{ text, decimal: "", conditions }],
  notes: [],
});

/** A model over canned answers; `queries` has what it asked. */
function setup(answer: (q: SolveQuery) => Solution | Promise<Solution> = () => one("11[m/s]")) {
  const queries: SolverQuery[] = [];
  const reply = async (q: SolverQuery): Promise<SolverReply> => {
    switch (q.op) {
      case "library":
        return { op: "library", equations: [] };
      case "describe":
        return { op: "describe", details };
      case "names":
        if (q.equation.includes("==")) throw new Error("write one equation");
        return { op: "names", names: q.equation.match(/[a-z]+/g) ?? [] };
      case "solve":
        return { op: "solve", solution: await answer(q) };
    }
  };
  const act = vi.fn(() => Promise.resolve());
  const ask = <Q extends SolverQuery>(q: Q): Promise<ReplyTo<Q>> => {
    queries.push(q);
    return reply(q) as Promise<ReplyTo<Q>>;
  };
  return { model: createSolverModel({ ask, act }), queries, act };
}

describe("withUnit", () => {
  it("adds the unit of the field to a plain number only", () => {
    expect(withUnit(" 3 ", "m/s")).toBe("3[m/s]");
    expect(withUnit("3[ft/s]", "m/s")).toBe("3[ft/s]");
    expect(withUnit("3", "1")).toBe("3");
    expect(withUnit("3", "")).toBe("3");
    expect(withUnit(" ", "m/s")).toBe("");
  });
});

describe("the solver model", () => {
  it("sends the values of the others, and one answer becomes the value of the field", async () => {
    const { model, queries } = setup();
    await model.choose("kin-velocity");
    model.setValue("v", "99");
    model.setValue("v0", "3");
    model.setValue("a", "2[ft/s^2]");
    model.setUnit("km/h");
    await model.solve("v");
    expect(queries.at(-1)).toEqual({
      op: "solve",
      source: "library",
      equation: "kin-velocity",
      known: [
        ["v0", "3[m/s]"],
        ["a", "2[ft/s^2]"],
      ],
      unknown: "v",
      guess: "",
      to: "km/h",
    });
    expect(valueOf(model.getState().values, "v")).toBe("11[m/s]");
  });

  it("leaves the choice among several answers, and one with a condition, to the user", async () => {
    const two = { ...one("1"), answers: [...one("1").answers, ...one("2").answers] };
    const { model, act } = setup((q) => (q.unknown === "x" ? two : one("a^-1", ["a != 0"])));
    await model.write("x+a");
    await model.solve("x");
    expect(valueOf(model.getState().values, "x")).toBe("");
    model.use(1);
    expect(valueOf(model.getState().values, "x")).toBe("2");
    await model.push(1);
    expect(act).toHaveBeenCalledWith({ op: "answer", index: 1 });
    await model.push(7);
    expect(act).toHaveBeenCalledTimes(1);
    await model.solve("a");
    expect(valueOf(model.getState().values, "a")).toBe("");
  });

  it("shows an error, and drops an answer when a value changes", async () => {
    const { model } = setup((q) => {
      if (q.known.length === 0) throw new Error("give a value for a");
      return one("5");
    });
    await model.write("x+a");
    await model.solve("x");
    expect(model.getState()).toMatchObject({ error: "give a value for a", busy: false });
    model.setValue("a", "1");
    expect(model.getState().error).toBe("");
    await model.solve("x");
    expect(model.getState().solution).not.toBeNull();
    model.setValue("a", "2");
    expect(model.getState().solution).toBeNull();
  });

  it("keeps the values of names that a rewritten equation still has", async () => {
    const { model } = setup();
    await model.write("x+a");
    model.setValue("a", "1");
    model.setValue("x", "2");
    await model.write("a+b");
    expect(model.getState().values).toEqual({ a: "1" });
    await model.write("a==b");
    expect(model.getState()).toMatchObject({ variables: [], error: "write one equation" });
  });

  it("ignores the answer to a question that a newer one replaced", async () => {
    let finish: (s: Solution) => void = () => undefined;
    const { model } = setup(() => new Promise<Solution>((r) => (finish = r)));
    await model.write("x+a");
    const slow = model.solve("x");
    model.forget();
    finish(one("5"));
    await slow;
    expect(model.getState()).toMatchObject({ solution: null, busy: false });
  });

  it("a variable may have the name of a property of every object", async () => {
    const { model } = setup();
    await model.write("constructor+a");
    expect(valueOf(model.getState().values, "constructor")).toBe("");
    await expect(model.solve("a")).resolves.toBeUndefined();
  });
});
