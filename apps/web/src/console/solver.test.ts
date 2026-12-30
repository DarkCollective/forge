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
import type {
  SetSolution,
  SolveQuery,
  Solution,
  SolverQuery,
  SolverReply,
} from "../fl/solver-protocol.js";
import { SET_PREFIX, createSolverModel, guessesOf, valueOf, withUnit } from "./solver.js";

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

/** A solution of linked equations. */
const all = (values: Record<string, string>, missing: string[] = []): SetSolution => ({
  values: Object.entries(values).map(([n, text]) => [n, { text, decimal: "", conditions: [] }]),
  steps: [],
  missing,
});

/** A model over canned answers; `queries` has what it asked. */
function setup(
  answer: (q: SolveQuery) => Solution | Promise<Solution> = () => one("11[m/s]"),
  solutions: readonly SetSolution[] = [all({ x: "7", y: "3" })],
) {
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
      case "sets":
        return { op: "sets", sets: [{ id: "line", title: "A line" }] };
      case "describe-set":
        return {
          op: "describe-set",
          details: { equations: ["v=v0+a*t"], holds: "always", variables: details.variables },
        };
      case "set-names":
        return { op: "set-names", names: [...new Set(q.equations.match(/[a-z]+/g))] };
      case "solve-set":
        return { op: "solve-set", solutions };
      case "solve":
        return { op: "solve", solution: await answer(q) };
    }
  };
  const act = vi.fn(() => Promise.resolve<string | null>(null));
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
    act.mockResolvedValueOnce("a variable needs a name");
    expect(await model.store("", 1)).toBe("a variable needs a name");
    expect(await model.store("A", 1)).toBeNull();
    expect(act).toHaveBeenLastCalledWith({ op: "store-answer", index: 1, name: "A" });
    expect(await model.store("A", 7)).toContain("no longer there");
    expect(act).toHaveBeenCalledTimes(3);
    await model.solve("a");
    expect(valueOf(model.getState().values, "a")).toBe("");
  });

  it("says in plain words that an equation takes too many steps", async () => {
    const { model } = setup((q) => {
      if (q.known.length === 0) throw new Error("step limit of 10000000 exceeded (10000001)");
      return one("5");
    });
    await model.write("x+a");
    await model.solve("x");
    expect(model.getState().error).toMatch(/^It takes too long to solve this/);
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

describe("linked equations", () => {
  it("reads guesses as name=value items", () => {
    expect(guessesOf(" x=1, y = 2[m];\n")).toEqual([
      ["x", "1"],
      ["y", "2[m]"],
    ]);
    expect(guessesOf("")).toEqual([]);
    expect(() => guessesOf("1")).toThrow("name=value");
  });

  it("loads the sets with the library, and asks for neither twice", async () => {
    const { model, queries } = setup();
    await Promise.all([model.open(), model.open()]);
    await model.open();
    expect(queries.map((q) => q.op)).toEqual(["sets", "library"]);
    expect(model.getState().sets).toEqual([{ id: "line", title: "A line" }]);
  });

  it("sends the values of a ready set with their units", async () => {
    const { model, queries } = setup();
    await model.choose(`${SET_PREFIX}line`);
    expect(model.getState().setDetails?.equations).toEqual(["v=v0+a*t"]);
    model.setValue("v0", "3");
    model.setGuess("a=1");
    await model.solveSet();
    expect(queries.at(-1)).toEqual({
      op: "solve-set",
      source: "library",
      set: "line",
      known: [["v0", "3[m/s]"]],
      guesses: [["a", "1[m/s^2]"]],
    });
  });

  it("fills in the only solution, and works out what it found again", async () => {
    const { model, queries } = setup();
    await model.choose(SET_PREFIX);
    await model.writeSet("x+y=z\nx*y=w");
    model.setValue("z", "10");
    model.setValue("w", "21");
    await model.solveSet();
    expect(model.getState()).toMatchObject({
      values: { x: "7", y: "3", z: "10", w: "21" },
      found: ["x", "y"],
    });
    await model.solveSet();
    expect(queries.at(-1)).toMatchObject({
      source: "written",
      set: "x+y=z\nx*y=w",
      known: [
        ["z", "10"],
        ["w", "21"],
      ],
    });
    // A changed value takes what was found from the old ones with it.
    model.setValue("z", "11");
    expect(model.getState()).toMatchObject({ values: { z: "11", w: "21" }, found: [] });
    expect(model.getState().solutions).toBeNull();
  });

  it("a found value that the user changes is the user's", async () => {
    const { model } = setup();
    await model.choose(SET_PREFIX);
    await model.writeSet("x+y=z");
    await model.solveSet();
    model.setValue("x", "8");
    expect(model.getState()).toMatchObject({ values: { x: "8" }, found: [] });
  });

  it("leaves the choice among solutions to the user, and finds a value among all of them", async () => {
    const two = [all({ x: "7", y: "3" }), all({ x: "3", y: "7" })];
    const { model, act } = setup(undefined, two);
    await model.choose(SET_PREFIX);
    await model.writeSet("x+y=z");
    await model.solveSet();
    expect(model.getState()).toMatchObject({ values: {}, found: [] });
    model.useSolution(1);
    expect(model.getState().values).toEqual({ x: "3", y: "7" });
    model.useSolution(0);
    expect(model.getState().values).toEqual({ x: "7", y: "3" });
    await model.push(1, 0);
    expect(act).toHaveBeenLastCalledWith({ op: "answer", index: 2 });
    await model.store("B", 1, 0);
    expect(act).toHaveBeenLastCalledWith({ op: "store-answer", index: 2, name: "B" });
    act.mockClear();
    await model.push(1, 0);
    await model.push(1, 2);
    expect(act).toHaveBeenCalledTimes(1);
  });

  it("says what is wrong with a guess without asking", async () => {
    const { model, queries } = setup();
    await model.choose(SET_PREFIX);
    await model.writeSet("x+y=z");
    model.setGuess("3");
    const asked = queries.length;
    await model.solveSet();
    expect(model.getState().error).toContain("name=value");
    expect(queries).toHaveLength(asked);
  });
});
