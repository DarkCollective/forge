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
// RX3: the columns and rows line of a Tree node (UI-TOOLKIT.md section 4.6.1).
import type { BakeResult } from "@forge/worker";
import { describe, expect, it } from "vitest";
import { columnsLine, columnsView, knownRows, knownRowsText, nodeColumns } from "./schema-line.js";

type Out = { tag: string; kind?: string; schema?: { name: string; type: string }[] };
const baked = (
  steps: { path: string; out?: Out }[],
  rest: Record<string, unknown> = { ok: true },
): BakeResult => ({ steps, ...rest }) as unknown as BakeResult;

const cols = (...names: string[]) => names.map((name) => ({ name, type: "str" }));

describe("nodeColumns", () => {
  const result = baked([
    { path: "/steps/0", out: { tag: "ext", kind: "table", schema: cols("id", "name") } },
    { path: "/steps/1", out: { tag: "ext", kind: "relation" } },
    { path: "/steps/2", out: { tag: "bytes" } },
  ]);

  it("gives the columns of what the step left", () => {
    expect(nodeColumns(result, false, "/steps/0")).toEqual({
      kind: "known",
      columns: cols("id", "name"),
      truncated: false,
      stale: false,
    });
  });

  it("marks columns from an older bake as stale", () => {
    expect(nodeColumns(result, true, "/steps/0")).toMatchObject({ kind: "known", stale: true });
  });

  it("does not know the columns of a query that could not be analysed, and has none for bytes", () => {
    expect(nodeColumns(result, false, "/steps/1")).toEqual({ kind: "unknown" });
    expect(nodeColumns(result, false, "/steps/2")).toEqual({ kind: "none" });
  });

  it("asks for a run before the first bake", () => {
    expect(nodeColumns(null, false, "/steps/0")).toEqual({ kind: "run", offerBake: false });
  });

  it("names the step that failed for itself and for the steps after it", () => {
    const failed = baked([{ path: "/steps/0", out: { tag: "bytes" } }], {
      ok: false,
      error: { path: "/steps/1/params/cond" },
    });
    expect(nodeColumns(failed, false, "/steps/1")).toEqual({ kind: "failed", step: "2" });
    expect(nodeColumns(failed, false, "/steps/2")).toEqual({ kind: "failed", step: "2" });
    expect(nodeColumns(failed, false, "/steps/0")).toEqual({ kind: "none" });
  });

  it("has nothing to say about a step that never ran in a bake that worked", () => {
    expect(nodeColumns(result, false, "/steps/9")).toEqual({ kind: "none" });
  });
});

describe("columnsLine", () => {
  it("shows every name that fits", () => {
    expect(columnsLine(["id", "status", "total"])).toMatchObject({
      text: "id, status, total",
      shown: 3,
      more: 0,
    });
  });

  it("cuts to fit with a +N more tail, and the tail is counted in the width", () => {
    const names = ["customer_id", "order_id", "status", "total", "created_at", "region"];
    const line = columnsLine(names, false, 30);
    expect(line.text).toBe("customer_id, order_id, +4 more");
    expect(line.text.length).toBeLessThanOrEqual(30);
    expect(line.shown + line.more).toBe(names.length);
  });

  it("always shows the first name, however long, and says there is no column when there is none", () => {
    expect(columnsLine(["a_very_long_column_name_indeed", "b"], false, 5).text).toBe(
      "a_very_long_column_name_indeed, +1 more",
    );
    expect(columnsLine([]).text).toBe("No columns.");
  });

  it("says the rest is a lower bound when the schema itself was cut", () => {
    expect(columnsLine(["a", "b"], true).text).toBe("a, b, +1+ more");
  });
});

describe("columnsView", () => {
  it("is the line, with the field's words in full for the title", () => {
    const v = columnsView({
      kind: "known",
      columns: cols("a", "b"),
      truncated: false,
      stale: false,
    });
    expect(v).toEqual({ text: "a, b", full: "Columns: a str, b str", stale: false });
  });

  it("says that stale columns are from the last run", () => {
    const v = columnsView({ kind: "known", columns: cols("a"), truncated: false, stale: true });
    expect(v?.text).toBe("From the last run: a");
    expect(v?.full).toBe("Columns: a str Columns from the last run.");
  });

  it("uses the wording of UI-TOOLKIT.md section 3.4 for the states that are not known", () => {
    expect(columnsView({ kind: "run", offerBake: false })?.text).toBe(
      "Run the recipe to see the columns.",
    );
    expect(columnsView({ kind: "failed", step: "3" })?.text).toBe(
      "Columns are not known: step 3 failed.",
    );
    expect(columnsView({ kind: "unknown" })?.text).toBe(
      "Columns are not known: the query could not be analysed.",
    );
    expect(columnsView({ kind: "none" })).toBeNull();
  });
});

describe("knownRows", () => {
  const table = baked([{ path: "/steps/1", out: { tag: "ext", kind: "table" } }], {
    ok: true,
    output: { kind: "ext", extKind: "table", view: { total: 1204 } },
  });

  it("is the total of the table the recipe ended with, at the root only", () => {
    expect(knownRows(table, "/steps/1", true)).toBe(1204);
    expect(knownRows(table, "/steps/1", false)).toBeNull();
  });

  it("is unknown after a failed bake, before a bake, and for a result that is not a table", () => {
    expect(knownRows(null, "/steps/1", true)).toBeNull();
    expect(knownRows(baked([], { ok: false, error: { path: null } }), "/steps/1", true)).toBeNull();
    const str = baked([{ path: "/steps/1", out: { tag: "str" } }], {
      ok: true,
      output: { kind: "str", text: "x" },
    });
    expect(knownRows(str, "/steps/1", true)).toBeNull();
  });

  it("is worded like a count, and says when it is from the last run", () => {
    expect(knownRowsText(1204, false)).toBe("1,204 rows.");
    expect(knownRowsText(1, false)).toBe("1 row.");
    expect(knownRowsText(3, true)).toBe("3 rows, from the last run.");
  });
});
