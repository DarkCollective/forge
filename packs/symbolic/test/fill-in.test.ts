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
