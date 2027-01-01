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

/*
 * algebra:fill-in: the variables of the browser in place of the letters of a formula (MATH.md section 6.3), in a run with a
 * host of variables, as the console's worker has one, and in a pipeline.
 */
import { createVariableSession, provideVariableHost } from "@forge/ops";
import { beforeAll, describe, expect, test } from "vitest";
import { loadRuntime, stackText } from "./helpers/runtime.js";

let rt: Awaited<ReturnType<typeof loadRuntime>>;
beforeAll(async () => {
  rt = await loadRuntime();
}, 60_000);

const saved = {
  A: ["int", "2"],
  B: ["str", " C+1\n"],
  C: ["ext", "sym", "A+x"],
  D: ["num", "0.5"],
  b: ["b64", "MTI"], // the bytes of "12", as a pipeline stores its data
  half: ["ext", "rat", "1/2"],
  len: ["ext", "qty", "3[m]"],
  words: ["str", "not a formula"],
  list: ["list", [["int", "1"]]],
  "old-name": ["int", "7"],
} as const;

async function fill(source: string): Promise<string> {
  const session = createVariableSession();
  const all = Object.entries(saved).map(([name, v]) => ({ name, data: JSON.stringify(v) }));
  session.sync(all, [], true);
  const { signal } = new AbortController();
  const withdraw = provideVariableHost(signal, session);
  try {
    return stackText(await rt.run(source, { signal }));
  } finally {
    withdraw();
  }
}

describe("algebra:fill-in", () => {
  test.each([
    ["A*x^2", "2*x^2"],
    [" A*x\n", "2*x"],
    ["a*x", "a*x"], // capitals count
    ["half+D", "1.0"],
    ["b*x", "12*x"],
    ["len*A", "6[m]"],
    ["old-name", "old-name"], // a difference, not that variable
    ["y=A*x", "y=2*x"],
  ])("%s gives %s", async (x, y) => {
    expect(await fill(`${JSON.stringify(x)} algebra:fill-in`)).toBe(`str:${y}`);
  });

  test("replaces once: a letter inside a stored expression stays", async () => {
    expect(await fill('"B" algebra:fill-in')).toBe("str:1+C");
    expect(await fill('"B" algebra:fill-in algebra:fill-in')).toBe("str:1+A+x");
  });

  test("applies no function", async () => {
    expect(await fill('"sqrt(2*A)" algebra:fill-in')).toBe("str:sqrt(4)");
    expect(await fill('"sqrt(2*A)" algebra:fill-in "" algebra:eval')).toBe("str:2");
  });

  test("names the variable that cannot go in, and only when the formula names it", async () => {
    for (const name of ["words", "list"]) {
      expect(await fill(`"${name}+1" algebra:fill-in`)).toBe(
        `error E_RANGE: the variable ${name} holds neither a number nor an expression, so it cannot go into this one`,
      );
    }
  });

  test("a run without variables leaves the formula", async () => {
    expect(stackText(await rt.run('"A*x" algebra:fill-in'))).toBe("str:A*x");
  });

  test("takes an expression from the stack", async () => {
    expect(await fill('"A*x" sym:parse algebra:fill-in')).toBe("str:2*x");
  });
});

describe("algebra:reveal", () => {
  const show = (x: string, names: string, others = "keep") =>
    fill(`${[x, names, others].map((t) => JSON.stringify(t)).join(" ")} algebra:reveal`);

  test.each([
    ["A+C", "x", "keep", "A+A+x"],
    ["A+C", "x", "fill-in", "4+x"],
    ["B*half", "x", "keep", "half*(1+A+x)"],
    ["B*half", "x", "fill-in", "1/2*(3+x)"],
    ["B*A", "C", "keep", "A*(1+C)"],
    ["B*A", "C, A", "fill-in", "A*(1+C)"],
    ["A+x", "x", "keep", "A+x"],
    ["q+1", "x", "fill-in", "1+q"],
  ])("%s, showing %s (others: %s), gives %s", async (x, names, others, want) => {
    expect(await show(x, names, others)).toBe(`str:${want}`);
  });

  test("variables that go round in a circle are refused", async () => {
    const circle = (x: string, others: string) =>
      fill(
        `"Q+1" "P" var:sto "P+2" "Q" var:sto ${JSON.stringify(x)} "x" "${others}" algebra:reveal`,
      );
    expect(await circle("P", "keep")).toMatch(/^error E_RANGE: the variables go round in a circle/);
    expect(await circle("P", "fill-in")).toMatch(/^error E_RANGE: the variables go round/);
    expect(await fill('"R+x" "R" var:sto "R" "x" "keep" algebra:reveal')).toMatch(
      /^error E_RANGE: the variables go round/,
    );
  });

  test("needs a letter to show", async () => {
    expect(await show("A", " ")).toMatch(/^error E_RANGE: give the letters to show/);
  });
});

describe("functions of your own", () => {
  /** Runs a source that starts with the definitions given. */
  const withDefs = (defs: readonly string[], source: string) =>
    fill([...defs.map((d) => `${JSON.stringify(d)} algebra:define`), source].join(" "));
  const filled = (defs: readonly string[], x: string) =>
    withDefs(defs, `${JSON.stringify(x)} algebra:fill-in`);

  test.each<[readonly string[], string, string]>([
    [["F(t)=t^2+1"], "F(3)", "10"],
    [["F(t)=t^2+1"], "F(a+1)", "1+(1+a)^2"],
    [["F(t)=t^2+1"], "y=2*F(z)", "y=2*(1+z^2)"],
    [["F(t)=t^2+1"], "F(F(1))", "5"],
    [["F(s,t)=s-t"], "F(t,s)", "t-s"], // the arguments go in at the same time
    [["G(t)=t+1", "F(t)=2*G(t)"], "F(3)", "8"],
    [["F(t)=sqrt(t)"], "F(4)", "sqrt(4)"], // no built-in function is applied
    [["F(x)=A*x"], "F(3)", "3*A"], // a letter in a definition stays, as one in a stored expression
    [["F(x)=x+1"], "F(A)", "3"], // and one in the formula is put in
    [["F(t)=t"], "H(3)+F(1)", "1+H(3)"],
    [["F(t)=t+1", "F(t)=t+2"], "F(1)", "3"],
  ])("with %j, %s gives %s", async (defs, x, want) => {
    expect(await filled(defs, x)).toBe(`str:${want}`);
  });

  test("a text stored under the name, as by a Variable block, is a definition too", async () => {
    expect(await fill('"F(t)=t^2" str>bytes "F" var:sto "F(3)" algebra:fill-in')).toBe("str:9");
    expect(await fill('"F(t)=t^2" "F" var:sto "F(3)" algebra:fill-in')).toBe("str:9");
  });

  test("define with a letter on the left stores the value", async () => {
    expect(await withDefs(["v=3+4"], '"v" var:rcl')).toBe("int:7");
    expect(await withDefs(["v=sqrt(A+2)*w"], '"v" algebra:fill-in')).toBe("str:2*w");
    expect(await withDefs(["F(t)=t+1", "v=F(A)"], '"v" var:rcl')).toBe("int:3");
  });

  test("a definition is stored as the equation it is", async () => {
    expect(await withDefs(["F(t)=t+w"], '"F" var:rcl')).toBe("sym:F(t)=t+w");
  });

  test("reveal looks inside functions", async () => {
    expect(await withDefs(["F(t)=t*q", "K=F(2)"], '"K+1" "q" "keep" algebra:reveal')).toBe(
      "str:1+2*q",
    );
    expect(await withDefs(["F(t)=B*t"], '"F(5)" "C" "keep" algebra:reveal')).toBe("str:5*(1+C)");
  });

  test("what cannot be a definition is refused", async () => {
    for (const d of ["x^2+1", "sin(x)=x", "F(x,x)=x", "F(2)=x", "2=x", "pi=3", "F(x)=F(x-1)"])
      expect(await withDefs([d], "1"), d).toMatch(/^error E_RANGE/);
  });

  test("a circle, a wrong number of arguments and a function used as a letter are errors", async () => {
    expect(await filled(["F(t)=G(t)", "G(t)=F(t)"], "F(1)")).toMatch(
      /^error E_RANGE: the functions go round in a circle: F -> G -> F/,
    );
    expect(await filled(["F(t)=t"], "F(1,2)")).toMatch(
      /^error E_COERCE: F takes 1 argument, got 2/,
    );
    expect(await filled(["F(t)=t"], "F+1")).toMatch(/^error E_RANGE: F is a function/);
  });
});
