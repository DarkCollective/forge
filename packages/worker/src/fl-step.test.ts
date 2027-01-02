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

// The operation `fl:run`: code of the user's as a step (RECIPES.md section 4.5).
import { loadBundleNode } from "@forge/ops/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBakerCore } from "./core.js";
import type { BakeOptions, BakeResult, Baker } from "./types.js";

const USER = `IN: user
: twice ( n:number -- number ) n n + ;
: tip ( any -- num ) "A tip." doc "Mine" category drop "bill:num rate:num=15" ask:ask * 100 / ;
`;

let baker: Baker;
beforeAll(async () => {
  baker = createBakerCore({ loadBundle: loadBundleNode });
  await baker.init({ units: [{ name: "user", source: USER }] });
}, 60_000);
afterAll(() => baker.dispose());

const step = (code: string, takes = "text") => ({
  kind: "op",
  op: "fl:run",
  params: { code, takes },
});
const bake = (steps: readonly unknown[], input = "5", options: BakeOptions = {}) =>
  baker.bake({ forge: 1, steps } as never, new TextEncoder().encode(input), {
    trust: "trusted",
    ...options,
  });
const shown = (r: BakeResult): string => {
  if (!r.ok) return `${r.error.code}: ${r.error.message}`;
  const out = r.output as { text?: unknown; value?: unknown; repr?: unknown };
  return String(out.text ?? out.value ?? out.repr);
};
const run = async (code: string, takes?: string, input?: string): Promise<string> =>
  shown(await bake([step(code, takes)], input));

describe("what the code gets and leaves", () => {
  it.each([
    ["upper", "text", "abc", "ABC"],
    ["2 *", "number", "5", "10"],
    ["2 *", "number", " 2.25\n", "4.5"],
    ["type", "as-is", "5", "bytes"],
    ["type", "number", "-5", "int"],
    ["type", "number", "1e3", "num"],
    ["", "text", "as it was", "as it was"],
    ["dup *  \\ a comment at the end", "number", "7", "49"],
    ["2 *\n  1 +", "number", "5", "11"],
    ['3 > [ "more" ] [ "less" ] if', "number", "5", "more"],
    ["1 5 [ 2 * ] times nip", "number", "5", "32"],
  ])("%j takes %s", async (code, takes, input, expected) => {
    expect(await run(code, takes, input)).toBe(expected);
  });

  it("keeps a value of the step before as it is", async () => {
    const r = await bake([step("dup *", "number"), step("1 +"), step("1 +", "number")], "5");
    expect(shown(r)).toBe("27");
  });

  it("finds the words of the user, with and without the prefix", async () => {
    expect(await run("twice", "number", "4")).toBe("8");
    expect(await run("user:twice", "number", "4")).toBe("8");
  });

  it("is in order inside the other blocks", async () => {
    const r = await bake(
      [
        {
          kind: "fork",
          split: { value: ",", enc: "utf8" },
          join: { value: "+", enc: "utf8" },
          // a block works on text, so a number is written out
          steps: [step("dup * value:to-text", "number")],
        },
      ],
      "1,2,3",
    );
    expect(shown(r)).toBe("1+4+9");
  });
});

describe("what is refused, at the step and with the place", () => {
  it.each([
    ["nonsense", "E_UNDEFINED", "line 1, column 1:"],
    ["dup\n  nonsense", "E_UNDEFINED", "line 2, column 3:"],
    ["1 2", "E_RANGE", "the code left 3 values"],
    ["drop", "E_RANGE", "the code left no value"],
    ["drop drop", "E_STACK_UNDERFLOW", ""],
    ["1 ] drop [ 2", "E_SYNTAX", "line 1, column 3: this ] closes nothing"],
    ["[ 1", "E_SYNTAX", "a [ is not closed"],
    [": x ( -- ) ;", "E_SYNTAX", "define words under My words"],
    ["IN: core", "E_SYNTAX", "IN: cannot stand here"],
    [":> x x", "E_SYNTAX", "only inside a colon definition"],
    ['"open', "E_SYNTAX", "line 1, column 1:"],
  ])("%j", async (code, errorCode, message) => {
    const r = await bake([step("lower"), step(code)]);
    if (r.ok) throw new Error("it ran");
    expect(r.error.code).toBe(errorCode);
    expect(r.error.message).toContain(message);
    expect(r.error.path).toBe("/steps/1");
  });

  it("says that the data is no number", async () => {
    expect(await run("2 *", "number", "five")).toBe('E_COERCE: the data is not one number: "five"');
    expect(await run("2 *", "number", "5 6")).toMatch(/^E_COERCE/);
  });

  it("leaves nothing behind that a later run could find", async () => {
    await run("1 ] : leak ( -- int ) 1 ; [ 2");
    expect(await run("leak")).toMatch(/^E_UNDEFINED/);
  });

  it("cannot be asked for values", async () => {
    expect(await run('drop "x:num" ask')).toMatch(/nobody can answer here/);
  });
});

describe("a pipeline that nobody here wrote", () => {
  it("is stopped by the limits of an untrusted run", async () => {
    const r = await bake([step("[ true ] [ ] while")], "x", { trust: "untrusted" });
    if (r.ok) throw new Error("it ended");
    // the in-process baker cannot be killed, so it refuses code that might reach a regular expression
    expect(r.error.code).toBe("E_UNSAFE_HOST");
    const limited = await bake([step("[ true ] [ ] while")], "x", { limits: { maxSteps: 10_000 } });
    expect(shown(limited)).toMatch(/^E_LIMIT_STEPS/);
  });

  it("stores a variable only in what the run hands back", async () => {
    const r = await bake([step('dup "A" sto', "number")]);
    if (!r.ok) throw new Error(r.error.message);
    expect(r.variables?.set.map((v) => v.name)).toEqual(["A"]);
    const failed = await bake([step('dup "A" sto 1 0 div', "number")]);
    expect(failed.ok).toBe(false);
  });
});
