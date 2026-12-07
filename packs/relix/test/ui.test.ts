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
 * Work package R5b: tier 2 of the check of a `relix-expr` (the engine's parser and analyser, in the worker), the completion,
 * and the page helper that joins them. The engine is the real one, in node.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { ExtCheckRequest } from "@forge/ops";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import type { RelixWeb } from "../engine/relix-web.mjs";
import { createExprHelper } from "../src/page.js";
import type { CheckContext, ExtCheckAnswer } from "../src/page-types.js";
import { checkRelixExpr, engineTypeOfSchema } from "../src/ui/check.js";
import { columnInsert, completeRelixExpr, MAX_COMPLETIONS } from "../src/ui/complete.js";
import { ENGINE_FUNCTIONS } from "../src/ui/functions.js";

const SCHEMA = [
  { name: "id", type: "int" },
  { name: "status", type: "str" },
  { name: "total", type: "num" },
  { name: "paid?", type: "bool" },
] as const;

const req = (op: string, param: string, text: string, withSchema = true): ExtCheckRequest => ({
  kind: "relix-expr",
  text,
  op,
  param,
  ...(withSchema ? { inputs: [{ name: "/steps/0", schema: SCHEMA }] } : {}),
});

describe("tier 2 without the engine", () => {
  test("is unavailable for a parameter that has a shape, and fine for one that has none", () => {
    expect(checkRelixExpr(req("relix:select", "cond", "total >"), null)).toEqual({
      status: "unavailable",
      reason: "engine-not-loaded",
    });
    expect(checkRelixExpr(req("relix:limit", "count", "!!"), null)).toEqual({ status: "ok" });
    expect(checkRelixExpr(req("csv:parse", "cond", "!!"), null)).toEqual({ status: "ok" });
  });

  test("an engine type is the table column's", () => {
    expect(["int", "num", "str", "bool", "json", "DATE", "weird"].map(engineTypeOfSchema)).toEqual([
      "NUMBER",
      "NUMBER",
      "STRING",
      "BOOLEAN",
      "ANY",
      "DATE",
      "ANY",
    ]);
  });
});

describe("tier 2 with the engine", () => {
  let engine: RelixWeb;
  beforeAll(async () => {
    engine = await loadEngine();
  }, 120_000);
  afterAll(() => resetEngineForTests());

  test("a syntax error is reported at its position in code points", () => {
    expect(checkRelixExpr(req("relix:select", "cond", "total >"), engine)).toMatchObject({
      status: "invalid",
      line: 1,
      column: 8,
    });
    expect(checkRelixExpr(req("relix:select", "cond", "'😀' = = 1"), engine)).toMatchObject({
      status: "invalid",
      line: 1,
      column: 7,
    });
    expect(checkRelixExpr(req("relix:select", "cond", "a >\n  = 1"), engine)).toMatchObject({
      status: "invalid",
      line: 2,
      column: 3,
    });
  });

  test("a column list whose item is not a name has no position", () => {
    const a = checkRelixExpr(req("relix:top", "per", "id + 1, status"), engine);
    expect(a).toMatchObject({ status: "invalid" });
    expect(a).not.toHaveProperty("line");
    expect(a).not.toHaveProperty("column");
  });

  test("a clause that closes its template early is refused", () => {
    expect(checkRelixExpr(req("relix:select", "cond", "id > 1 (R) UNION R"), engine)).toMatchObject(
      {
        status: "invalid",
      },
    );
  });

  test("a valid clause passes, with and without the schema", () => {
    expect(
      checkRelixExpr(req("relix:select", "cond", "total > 10 AND status = 'paid'"), engine),
    ).toEqual({
      status: "ok",
    });
    expect(checkRelixExpr(req("relix:select", "cond", "zz > 1", false), engine)).toEqual({
      status: "ok",
    });
  });

  test("an unknown column is found with the schema, at its position", () => {
    expect(checkRelixExpr(req("relix:select", "cond", "zz > 1"), engine)).toMatchObject({
      status: "invalid",
      line: 1,
      column: 1,
    });
    const a = checkRelixExpr(req("relix:select", "cond", "id >\n  zz"), engine);
    expect(a).toMatchObject({ status: "invalid", line: 2, column: 3 });
  });

  test("a name that needs backticks is read, and a wrong type or an unknown function is reported", () => {
    expect(checkRelixExpr(req("relix:select", "cond", "`paid?` = TRUE"), engine)).toEqual({
      status: "ok",
    });
    expect(checkRelixExpr(req("relix:select", "cond", "total > 'x'"), engine)).toMatchObject({
      status: "invalid",
      line: 1,
      column: 7,
    });
    expect(checkRelixExpr(req("relix:select", "cond", "NoSuchFn(id) > 1"), engine)).toMatchObject({
      status: "invalid",
    });
  });

  test("the template's own names are not the clause's: a window function over the stand-in sort key passes", () => {
    expect(checkRelixExpr(req("relix:window", "fn", "ROW_NUMBER()"), engine)).toEqual({
      status: "ok",
    });
  });

  test("an operator with two inputs is checked for syntax only", () => {
    expect(checkRelixExpr(req("relix:theta-join", "on", "zz > 1"), engine)).toEqual({
      status: "ok",
    });
    expect(checkRelixExpr(req("relix:theta-join", "on", "zz >"), engine)).toMatchObject({
      status: "invalid",
    });
  });

  test("the list of functions is the catalogue of the pinned engine", () => {
    const r = JSON.parse(
      engine.run(
        (JSON.parse(engine.open()) as { session: number }).session,
        "query { relix.functions };",
        null,
      ),
    ) as { results: { rows: string[][] }[] };
    const live = (r.results[0]?.rows ?? []).map((x) => [x[0], x[1], Number(x[2]), Number(x[3])]);
    const kept = ENGINE_FUNCTIONS.map((f) => [...f]);
    const key = (x: unknown[]) => String(x[0]).toLowerCase();
    expect(kept.sort((a, b) => (key(a) < key(b) ? -1 : 1))).toEqual(
      live.sort((a, b) => (key(a) < key(b) ? -1 : 1)),
    );
  });
});

describe("completion", () => {
  const ctx = { op: "relix:select", param: "cond", inputs: [{ name: "/steps/0", schema: SCHEMA }] };
  const labels = (text: string, caret = text.length) =>
    completeRelixExpr(text, caret, ctx).map((c) => c.label);

  test("columns come first, with their type, and a prefix filters", () => {
    const all = completeRelixExpr("", 0, ctx);
    expect(all.slice(0, 4).map((c) => [c.label, c.detail])).toEqual([
      ["id", "int"],
      ["status", "str"],
      ["total", "num"],
      ["paid?", "bool"],
    ]);
    expect(all.length).toBeLessThanOrEqual(MAX_COMPLETIONS);
    expect(labels("to")[0]).toBe("total");
    expect(labels("total > 1 AND st")).toContain("status");
  });

  test("a function is offered with its opening parenthesis, case does not matter", () => {
    const u = completeRelixExpr("uca", 3, ctx).find((c) => c.label === "UCase()");
    expect(u).toMatchObject({ insert: "UCase(", from: 0, to: 3 });
    expect(u?.detail).toBe("string, 1 arg");
  });

  test("a name that is not an identifier is written in backticks, a backtick doubled", () => {
    expect(columnInsert("paid?")).toBe("`paid?`");
    expect(columnInsert("select")).toBe("`select`");
    expect(columnInsert("a`b")).toBe("`a``b`");
    expect(columnInsert("total")).toBe("total");
    const c = completeRelixExpr("x = pa", 6, ctx).find((i) => i.label === "paid?");
    expect(c).toMatchObject({ insert: "`paid?`", from: 4, to: 6 });
  });

  test("inside backticks only columns are offered, and a closing backtick that is there is replaced", () => {
    const text = "x = `pa`";
    const got = completeRelixExpr(text, 7, ctx);
    expect(got.map((c) => c.label)).toEqual(["paid?"]);
    expect(got[0]).toMatchObject({ insert: "`paid?`", from: 4, to: 8 });
  });

  test("nothing inside a string or a comment, and after the closed ones it works again", () => {
    expect(labels("status = 'to")).toEqual([]);
    expect(labels('status = "to')).toEqual([]);
    expect(labels("a -- to")).toEqual([]);
    expect(labels("a /* to")).toEqual([]);
    expect(labels("status = 'it''s to")).toEqual([]);
    expect(labels("status = 'x' AND to")[0]).toBe("total");
    expect(labels("/* c */ to")[0]).toBe("total");
    expect(labels("-- c\nto")[0]).toBe("total");
  });

  test("a prefix with no match gives nothing, and an astral letter is part of the prefix (a surrogate pair is read whole)", () => {
    expect(labels("qqqq")).toEqual([]);
    expect(completeRelixExpr("𐐀to", 4, ctx)).toEqual([]);
  });

  test("fl names come from the page when it has them, and are not invented", () => {
    expect(labels("fl.")).toEqual([]);
    const got = completeRelixExpr("fl.b", 4, { ...ctx, flFunctions: ["fl.base64.decode"] });
    expect(got.map((c) => c.insert)).toEqual(["fl.base64.decode("]);
  });

  test("a column in two inputs is listed under each, and the list names the input", () => {
    const two = {
      ...ctx,
      inputs: [
        { name: "Left: from step 2", schema: [{ name: "id", type: "int" }] },
        {
          name: "Right: customers.csv",
          schema: [
            { name: "id", type: "int" },
            { name: "x", type: "str" },
          ],
        },
        { name: "none" },
      ],
    };
    const ids = completeRelixExpr("id", 2, two).filter((c) => c.label === "id");
    expect(ids.map((c) => c.detail)).toEqual([
      "int, Left: from step 2",
      "int, Right: customers.csv",
    ]);
    // one input with a schema needs no name
    expect(
      completeRelixExpr("id", 2, { ...ctx, inputs: [two.inputs[0] as never, { name: "none" }] })[0]
        ?.detail,
    ).toBe("int");
  });
});

describe("the page helper", () => {
  const helper = createExprHelper();
  const ctx = (answer: ExtCheckAnswer | Error): CheckContext => ({
    op: "relix:select",
    param: "cond",
    inputs: [{ name: "/steps/0", schema: SCHEMA }, { name: "none" }],
    extCheck: (request) => {
      sent.push(request);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  });
  const sent: ExtCheckRequest[] = [];
  const signal = new AbortController().signal;

  test("asks the worker with the text, the step and the inputs that have a schema", async () => {
    await expect(helper.checkAsync?.("id > 1", ctx({ status: "ok" }), signal)).resolves.toEqual({
      ok: true,
    });
    expect(sent.at(-1)).toEqual({
      kind: "relix-expr",
      text: "id > 1",
      op: "relix:select",
      param: "cond",
      inputs: [{ name: "/steps/0", schema: SCHEMA }],
    });
  });

  test("a failure keeps its position, and the answers that are not one reject", async () => {
    await expect(
      helper.checkAsync?.(
        "id >",
        ctx({ status: "invalid", message: "Expected x", line: 1, column: 5 }),
        signal,
      ),
    ).resolves.toEqual({ ok: false, message: "Expected x", line: 1, column: 5 });
    await expect(
      helper.checkAsync?.("id >", ctx({ status: "invalid", message: "m" }), signal),
    ).resolves.toEqual({ ok: false, message: "m" });
    await expect(
      helper.checkAsync?.("id", ctx({ status: "unavailable", reason: "busy" }), signal),
    ).rejects.toThrow(/busy/);
    await expect(helper.checkAsync?.("id", ctx(new Error("x")), signal)).rejects.toThrow("x");
    await expect(
      helper.checkAsync?.("id", { op: "relix:select", param: "cond" }, signal),
    ).rejects.toThrow(/no channel/);
  });

  test("a parameter with no shape asks nothing", async () => {
    const before = sent.length;
    await expect(
      helper.checkAsync?.(
        "x",
        { ...ctx({ status: "ok" }), op: "relix:limit", param: "count" },
        signal,
      ),
    ).resolves.toEqual({ ok: true });
    expect(sent.length).toBe(before);
  });

  test("the helper completes through the same module", () => {
    expect(
      helper.complete?.("to", 2, {
        op: "relix:select",
        param: "cond",
        inputs: [{ name: "a", schema: SCHEMA }],
      })?.[0]?.label,
    ).toBe("total");
  });
});
