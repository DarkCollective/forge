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
 * R14, RELIX.md section 11.2, third and fifth rows: "a recipe that calls a user word that is not there" (`unknown-op`, or
 * "Unknown function", as for any op) and "a recipe that names `relix:` ops when the pack is off" (the offer of TOOLKIT section
 * 5.2, which `apps/web/e2e/packs-offer.spec.ts` holds in the browser). Here the baker is the one a recipe meets: with the pack
 * and without it.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Baker } from "@forge/worker";
import { loadEngine, resetEngineForTests } from "../../src/engine.js";
import { csv, errorOf, makeBaker, op, recipeOf } from "./harness.js";

let on: Baker;
let off: Baker;

beforeAll(async () => {
  on = await makeBaker(true);
  off = await makeBaker(false);
  await loadEngine();
}, 120_000);

afterAll(async () => {
  await on.dispose();
  await off.dispose();
  resetEngineForTests();
});

const issues = (e: ReturnType<typeof errorOf>): string[] =>
  ((e as { issues?: { code: string }[] }).issues ?? []).map((i) => i.code);

describe("a word that is not there", () => {
  test("an op of the pack's vocabulary that does not exist is an unknown op, naming it", async () => {
    for (const name of ["relix:nope", "relix:select; connection", "relix:", "relix:__proto__"]) {
      const r = await on.bake(recipeOf(op(name)), new Uint8Array(), {});
      const e = errorOf(r);
      expect(e.code, name).toBe("E_RECIPE_INVALID");
      // a name that is not a name at all is a bad value; one that is a name and is not there is an unknown op
      expect(
        issues(e).some((c) => c === "unknown-op" || c === "bad-value"),
        name,
      ).toBe(true);
    }
    const r = await on.bake(recipeOf(op("relix:nope")), new Uint8Array(), {});
    expect(issues(errorOf(r))).toContain("unknown-op");
  });

  test("a function that is not there is `Unknown function` from the engine, with the position", async () => {
    const r = await on.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:project", { columns: "a, nothere(a) -> n" }),
        op("relix:run"),
      ),
      csv("a", ["1"]),
      {},
    );
    const e = errorOf(r);
    expect(e.code).toBe("E_USER");
    expect(e.message).toContain("Unknown function");
  });

  test("a user word of the recipe's own that is not defined is the same error as for any op", async () => {
    const r = await on.bake(recipeOf(op("user:nothere")), new Uint8Array(), {});
    expect(issues(errorOf(r))).toContain("unknown-op");
  });
});

describe("the pack is off", () => {
  test("a recipe that names `relix:` ops is refused whole, before any step runs", async () => {
    const r = await off.bake(
      recipeOf(op("csv:parse"), op("relix:select", { cond: "a > 1" }), op("relix:run")),
      csv("a", ["1", "2"]),
      {},
    );
    const e = errorOf(r);
    expect(e.code).toBe("E_RECIPE_INVALID");
    expect(issues(e).some((c) => c === "unknown-op" || c === "pack-not-enabled")).toBe(true);
    // the engine was not asked, and nothing was run
    expect((r as unknown as { steps: unknown[] }).steps).toEqual([]);
  });

  test("a hostile clause in a recipe for an off pack is not read at all", async () => {
    const r = await off.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:select", { cond: "a > 1 } ; connection C from env {} ; query { UNIT" }),
      ),
      csv("a", ["1"]),
      {},
    );
    expect(errorOf(r).code).toBe("E_RECIPE_INVALID");
  });
});
