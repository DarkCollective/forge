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
 * R14, RELIX.md section 11.2, second row: "a query that runs too long or uses too much memory". The defence is the limits of
 * section 8, the cancellation and the watchdog. The cancellation and the deadline against a nine-million-row query are held
 * by `test/cancel.test.ts` (R13, with the real engine in a thread); this file holds the limits a hostile recipe meets before
 * and while it runs: the size of a clause, of a relation and of a result, and an endless source.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Baker } from "@forge/worker";
import { loadEngine, resetEngineForTests } from "../../src/engine.js";
import { MAX_NODES, MAX_PARAM_CHARS, makeNode } from "../../src/kinds/relation/node.js";
import type { RelationNode } from "../../src/kinds/relation/node.js";
import { MAX_EXPR_CHARS } from "../../src/kinds/relix-expr/shape.js";
import { buildNode } from "../../src/prims/relix.js";
import { MAX_RESULT_ROWS } from "../../src/session.js";
import { errorOf, makeBaker, op, recipeOf } from "./harness.js";

let baker: Baker;

beforeAll(async () => {
  baker = await makeBaker();
  await loadEngine();
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

const rel = (v: RelationNode) => ({ tag: "ext", kind: "relation", v });
const expr = (text: string) => ({ tag: "ext", kind: "relix-expr", v: { text } });
const leaf = (): RelationNode =>
  makeNode({
    op: "table",
    params: { name: "T" },
    table: { rows: 1, size: 10, columns: [{ name: "a", type: "int" }] } as never,
    tableBytes: 10,
  });

describe("the size of what a recipe writes", () => {
  test("a clause is at most 4096 characters", () => {
    expect(() => buildNode("select", [rel(leaf()), expr("a".repeat(MAX_EXPR_CHARS + 1))])).toThrow(
      expect.objectContaining({ code: "E_COERCE" }),
    );
  });

  test("a relation is at most 4096 nodes: past it is E_LIMIT_VALUE, before anything runs", () => {
    let n = leaf();
    expect(() => {
      for (let i = 0; i <= MAX_NODES; i++) n = buildNode("distinct", [rel(n)]);
    }).toThrow(expect.objectContaining({ code: "E_LIMIT_VALUE" }));
  });

  test("the parameter text of a relation is at most 1 MiB, however it is spread over the nodes", () => {
    const clause = `a > 1${" ".repeat(MAX_EXPR_CHARS - 5)}`;
    const need = Math.ceil(MAX_PARAM_CHARS / MAX_EXPR_CHARS) + 1;
    let n = leaf();
    expect(() => {
      for (let i = 0; i < need; i++) n = buildNode("select", [rel(n), expr(clause)]);
    }).toThrow(expect.objectContaining({ code: "E_LIMIT_VALUE" }));
  });

  test("an inline table is held to the same limit as any parameter text", () => {
    expect(() =>
      makeNode({
        op: "inline",
        params: { table: { expr: "a\n" + "1\n".repeat(MAX_PARAM_CHARS) } },
      }),
    ).toThrow(expect.objectContaining({ code: "E_LIMIT_VALUE" }));
  });
});

describe("the size of what a query gives and what it reads", () => {
  test("a result past the pack's row limit is an error, not 100,001 rows", async () => {
    expect(MAX_RESULT_ROWS).toBe(100_000);
    const r = await baker.bake(
      recipeOf(op("relix:generate", { generator: "Range", lo: 1, hi: 150_000 }), op("relix:run")),
      new Uint8Array(),
      {},
    );
    expect(errorOf(r).code).toMatch(/^E_(LIMIT_[A-Z]+|USER)$/);
  }, 120_000);

  test("an endless generator under a blocking operator is refused at plan time, before it runs", async () => {
    const r = await baker.bake(
      recipeOf(
        op("relix:generate", { generator: "Naturals", lo: 0, hi: 0 }),
        op("relix:sort", { keys: "n DESC" }),
        op("relix:run"),
      ),
      new Uint8Array(),
      {},
    );
    expect(r.ok).toBe(false);
  }, 120_000);
});
