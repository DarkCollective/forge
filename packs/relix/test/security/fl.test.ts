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
 * R14, RELIX.md section 11.1 and the `fl.*` names and arguments of section 11.2: the `fl` library reaches only catalogue ops
 * under the bake's own limits, never an op with a `key` parameter and never one with a `+random` or `+time` effect. A name
 * that is not exposed is an unknown function. An argument is a value handed to FL, never text that is read as Relix; a name is
 * read from the script by a pattern that cannot take a statement with it.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Baker } from "@forge/worker";
import { loadEngine, resetEngineForTests } from "../../src/engine.js";
import { flNamesIn } from "../../src/fl-bridge/batch.js";
import { FL_FUNCTION_NAMES } from "../../src/fl-bridge/names.generated.js";
import { csv, errorOf, makeBaker, op, recipeOf, root, rowsOf, toJson } from "./harness.js";

interface Report {
  readonly excluded: readonly { qname: string; reasons: readonly { code: string }[] }[];
  readonly exposed: readonly { name: string; qname: string }[];
}
const report = JSON.parse(readFileSync(`${root}/gen/fl-exposure.json`, "utf8")) as Report;

/** The Relix name of an op (RELIX.md section 6.2). */
const nameOf = (qname: string): string => {
  const [vocab = "", word = ""] = qname.split(":");
  return `fl.${vocab}.${word}`.toLowerCase().replace(/-/g, "_");
};

let baker: Baker;

beforeAll(async () => {
  baker = await makeBaker();
  await loadEngine();
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

describe("what the `fl` library reaches", () => {
  const WITHHELD = ["param-key", "effect-random", "effect-time"];

  test("no op with a key parameter, a +random effect or a +time effect is exposed", () => {
    const withheld = report.excluded.filter((e) =>
      e.reasons.some((r) => WITHHELD.includes(r.code)),
    );
    expect(withheld.length).toBeGreaterThan(50);
    const exposed = new Set(report.exposed.map((f) => f.qname));
    const names = new Set(FL_FUNCTION_NAMES);
    for (const e of withheld) {
      expect(exposed.has(e.qname), e.qname).toBe(false);
      expect(names.has(nameOf(e.qname)), e.qname).toBe(false);
    }
  });

  test("the pack's own words are not callable from a Relix expression", () => {
    const names = FL_FUNCTION_NAMES.filter((n) => n.startsWith("fl.relix."));
    expect(names).toEqual([]);
  });

  test("every exposed name is lower case and made of letters, digits, underscores and two dots", () => {
    for (const n of FL_FUNCTION_NAMES) expect(n).toMatch(/^fl\.[a-z0-9_]+\.[a-z0-9_]+$/);
  });

  test.each([
    ["a key", "fl.aes.decrypt(s)"],
    ["a +random effect", "fl.bcrypt.hash(s)"],
    ["a +time effect", "fl.clock.get_time(s)"],
    ["a word of the pack", "fl.relix.select(s)"],
    ["a name that is not an op", "fl.nope.nothing(s)"],
  ])(
    "a call of an op with %s is an unknown function, and runs nothing",
    async (_why, call) => {
      const r = await baker.bake(
        recipeOf(
          op("csv:parse"),
          op("relix:project", { columns: `s, ${call} -> u` }),
          op("relix:run"),
        ),
        csv("s", ["x"]),
        {},
      );
      const e = errorOf(r);
      expect(e.code).toBe("E_USER");
      expect(e.message.toLowerCase()).toContain("unknown function");
    },
    60_000,
  );
});

describe("names and arguments", () => {
  test("a name is read from the script with a pattern that takes no statement with it", () => {
    expect(flNamesIn("query { π fl.text.upper(s) (T) };")).toEqual(["fl.text.upper"]);
    expect(flNamesIn("FL.Text.Upper(s)")).toEqual(["fl.text.upper"]);
    // a name that is not followed by a bracket, or has a character the pattern does not take, is not a call
    expect(flNamesIn("fl.text.upper")).toEqual([]);
    expect(flNamesIn("xfl.text.upper(s)")).toEqual([]);
    expect(flNamesIn("fl.text.up-per(s)")).toEqual([]);
    expect(flNamesIn("fl.text.upper; connection C from env {} (s)")).toEqual([]);
  });

  test("an argument that is Relix text is text: it goes to FL as a value and comes back as one", async () => {
    const hostile = `x'); connection C from env { url: "x" }; query { UNIT } --`;
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:project", {
          columns: `s, fl.text.upper('${hostile.replace(/'/g, "''")}') -> u`,
        }),
        op("relix:run"),
        toJson,
      ),
      csv("s", ["a"]),
      {},
    );
    expect(rowsOf(r)).toEqual([{ s: "a", u: hostile.toUpperCase() }]);
  }, 60_000);

  test("a column value that is Relix text is data to FL, and the result of FL is data to the query", async () => {
    const hostile = `a'); connection C from env { url: "x" }; --`;
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:project", { columns: "fl.text.upper(s) -> u" }),
        op("relix:select", { cond: `u = '${hostile.toUpperCase().replace(/'/g, "''")}'` }),
        op("relix:run"),
        toJson,
      ),
      csv("s", [`"${hostile.replace(/"/g, '""')}"`, "b"]),
      {},
    );
    expect(rowsOf(r)).toEqual([{ u: hostile.toUpperCase() }]);
  }, 60_000);
});
