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

import type { Recipe } from "@forge/recipe";
import type { BakeResult } from "@forge/worker";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  FailureAnnouncer,
  applyCompletion,
  columnsInfo,
  columnsText,
  isIdentifierChar,
  nextActive,
} from "./ext-columns.js";

const recipe = {
  forge: 1,
  steps: [
    { kind: "op", op: "csv:parse" },
    { kind: "op", op: "table:filter", params: { expr: "x" } },
    { kind: "op", op: "table:filter", params: { expr: "y" } },
  ],
} as unknown as Recipe;
const schema = [
  { name: "id", type: "int" },
  { name: "status", type: "str" },
];
const ok = (steps: unknown[]) => ({ ok: true, steps }) as unknown as BakeResult;
const failed = (steps: unknown[], path: string) =>
  ({ ok: false, steps, error: { path } }) as unknown as BakeResult;
const on = { stale: false, autoBake: true };

describe("columnsInfo", () => {
  test("run the recipe before any bake, with a Bake button only when auto-bake is off", () => {
    expect(columnsInfo(recipe, "/steps/1", null, on)).toEqual({ kind: "run", offerBake: false });
    expect(columnsInfo(recipe, "/steps/1", null, { ...on, autoBake: false })).toEqual({
      kind: "run",
      offerBake: true,
    });
    expect(columnsText({ kind: "run", offerBake: false })).toBe(
      "Run the recipe to see the columns.",
    );
  });

  test("the columns of the step that feeds this one, from the last bake", () => {
    const r = ok([{ path: "/steps/0", out: { tag: "ext", schema } }]);
    const info = columnsInfo(recipe, "/steps/1", r, on);
    expect(info).toEqual({ kind: "known", columns: schema, truncated: false, stale: false });
    expect(columnsText(info)).toBe("Columns: id int, status str");
  });

  test("a stale bake and a cut schema say so", () => {
    const r = ok([{ path: "/steps/0", out: { tag: "ext", schema, schemaTruncated: true } }]);
    expect(columnsText(columnsInfo(recipe, "/steps/1", r, { ...on, stale: true }))).toBe(
      "Columns: id int, status str The first 256 columns. Columns from the last run.",
    );
  });

  test("a long list is cut in the line, not in the list", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ name: `c${i}`, type: "int" }));
    const text = columnsText({ kind: "known", columns: many, truncated: false, stale: false });
    expect(text).toContain("c11 int, and 3 more");
    expect(text).not.toContain("c12");
  });

  test("a step after a failure has no columns, and the line names the step that failed", () => {
    const r = failed([{ path: "/steps/0", out: { tag: "ext", schema } }], "/steps/1");
    expect(columnsInfo(recipe, "/steps/2", r, on)).toEqual({ kind: "failed", step: "2" });
    expect(columnsText({ kind: "failed", step: "3" })).toBe(
      "Columns are not known: step 3 failed.",
    );
  });

  test("an error attributed to a parameter names its step", () => {
    const r = failed([{ path: "/steps/0", out: { tag: "ext", schema } }], "/steps/1/params/cond");
    expect(columnsInfo(recipe, "/steps/2", r, on)).toEqual({ kind: "failed", step: "2" });
  });

  test("no data source, and data that is not a table, say nothing", () => {
    expect(columnsInfo(recipe, "/steps/0", ok([]), on)).toEqual({ kind: "none" });
    const r = ok([{ path: "/steps/0", out: { tag: "bytes" } }]);
    expect(columnsInfo(recipe, "/steps/1", r, on)).toEqual({ kind: "none" });
    expect(columnsText({ kind: "none" })).toBe("");
  });

  test("a step the bake did not reach, without a failure, is the same as no bake", () => {
    expect(columnsInfo(recipe, "/steps/1", ok([]), on)).toEqual({ kind: "run", offerBake: false });
  });

  test("an empty schema is said to be empty", () => {
    expect(columnsText({ kind: "known", columns: [], truncated: false, stale: false })).toBe(
      "No columns.",
    );
  });
});

describe("the list", () => {
  test("Down and Up wrap, an empty list has no active item", () => {
    expect(nextActive(-1, 3, "ArrowDown")).toBe(0);
    expect(nextActive(2, 3, "ArrowDown")).toBe(0);
    expect(nextActive(0, 3, "ArrowUp")).toBe(2);
    expect(nextActive(-1, 3, "ArrowUp")).toBe(2);
    expect(nextActive(1, 3, "ArrowUp")).toBe(0);
    expect(nextActive(1, 3, "Other")).toBe(1);
    expect(nextActive(0, 0, "ArrowDown")).toBe(-1);
  });

  test("an identifier character opens the list, an operator does not", () => {
    for (const c of ["a", "Z", "_", "7", ".", "é"]) expect(isIdentifierChar(c)).toBe(true);
    for (const c of [" ", "(", "=", "'", "`", ""]) expect(isIdentifierChar(c)).toBe(false);
  });

  test("a completion replaces the span it names, or the identifier before the caret", () => {
    expect(applyCompletion("a > to", 6, { insert: "total", from: 4, to: 6 })).toEqual({
      text: "a > total",
      caret: 9,
    });
    expect(applyCompletion("a > to", 6, { insert: "total" })).toEqual({
      text: "a > total",
      caret: 9,
    });
    expect(applyCompletion("a > `to` and b", 8, { insert: "`total`", from: 4, to: 8 })).toEqual({
      text: "a > `total` and b",
      caret: 11,
    });
    expect(applyCompletion("x", 1, { insert: "(", from: 1 })).toEqual({ text: "x(", caret: 2 });
  });
});

describe("FailureAnnouncer", () => {
  const setup = () => {
    vi.useFakeTimers();
    const said: string[] = [];
    return { said, a: new FailureAnnouncer((t) => said.push(t), 600) };
  };
  const bad = (message: string) => ({ phase: "invalid", message }) as const;
  afterEach(() => vi.useRealTimers());

  test("says a failure once, after 600 ms with no typing", () => {
    const { said, a } = setup();
    a.update(bad("m"));
    vi.advanceTimersByTime(599);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(said).toEqual(["Check: m"]);
  });

  test("typing restarts the wait, and the last message is the one said", () => {
    const { said, a } = setup();
    a.update(bad("one"));
    vi.advanceTimersByTime(400);
    a.update(bad("two"));
    vi.advanceTimersByTime(400);
    expect(said).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(said).toEqual(["Check: two"]);
  });

  test("says nothing more while it stays invalid, and clears and rearms when it passes", () => {
    const { said, a } = setup();
    a.update(bad("one"));
    vi.advanceTimersByTime(600);
    a.update(bad("two"));
    vi.advanceTimersByTime(2000);
    expect(said).toEqual(["Check: one"]);
    a.update({ phase: "valid" });
    expect(said).toEqual(["Check: one", ""]);
    a.update(bad("three"));
    vi.advanceTimersByTime(600);
    expect(said.at(-1)).toBe("Check: three");
  });

  test("a failure that is gone before the wait is over is never said", () => {
    const { said, a } = setup();
    a.update(bad("m"));
    vi.advanceTimersByTime(300);
    a.update({ phase: "valid" });
    vi.advanceTimersByTime(2000);
    expect(said).toEqual([]);
  });

  test("checking changes nothing: the wait goes on, and a failure that tier 2 gives is the same one", () => {
    const { said, a } = setup();
    a.update(bad("tier 1"));
    a.update({ phase: "checking" });
    vi.advanceTimersByTime(600);
    expect(said).toEqual(["Check: tier 1"]);
    a.update({ phase: "checking" });
    a.update(bad("tier 2"));
    vi.advanceTimersByTime(2000);
    expect(said).toEqual(["Check: tier 1"]);
  });

  test("dispose stops the wait", () => {
    const { said, a } = setup();
    a.update(bad("m"));
    a.dispose();
    vi.advanceTimersByTime(2000);
    expect(said).toEqual([]);
  });
});
