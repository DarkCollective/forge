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
 * R14, RELIX.md section 11.2, first row (the third layer) and section 11.1: the statements the pack does not write
 * (`connection`, `source` from anything but a generator, `import`, `def`, `relate`, `namespace`, `env`) cannot reach the
 * engine from any path the pack has: a fragment, `relix:parse`, an inline table, an import, View as Relix. And if one did
 * reach the engine, the browser build has no connector to act on it (no file, no network, no database).
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Baker } from "@forge/worker";
import type { RelixWeb } from "../../engine/relix-web.mjs";
import { loadEngine, resetEngineForTests } from "../../src/engine.js";
import { analyseScript, buildScript } from "../../src/import/index.js";
import type { DecomposeFn } from "../../src/import/index.js";
import { relationKind } from "../../src/kinds/relation/kind.js";
import { viewAsRelix } from "../../src/view/index.js";
import type { ViewRecipe } from "../../src/view/index.js";
import { csv, errorOf, makeBaker, op, recipeOf } from "./harness.js";

let engine: RelixWeb;
let decompose: DecomposeFn;
let baker: Baker;

beforeAll(async () => {
  baker = await makeBaker();
  engine = await loadEngine();
  decompose = (t) => engine.decompose(t);
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

/** One statement of every kind the pack does not write, each as the engine's grammar has it. */
const REFUSED: readonly (readonly [string, string])[] = [
  ["connection", 'connection shop from database { url: "jdbc:h2:mem:shop" };'],
  ["source csv", 'source Orders from csv("o.csv") { header: true };'],
  ["source json", 'source P from json("p.json");'],
  ["source http", 'source H from http { url: "http://example.com/x.json" };'],
  ["import", 'import "other.relix";'],
  ["def", "def f(v: NUMBER) : RELATION := { σ a = v (T) };"],
  ["relate", 'relate "x" T.a -> U.b;'],
  ["namespace", "namespace evil;"],
  ["env", 'env X = "y";'],
];

describe("import: the statements the pack does not write are listed or refused, never read into a step", () => {
  test.each(REFUSED)("%s", (_name, statement) => {
    const text = `${statement}\nquery { UNIT };`;
    const a = analyseScript(text, decompose);
    if (!a.ok) {
      // not in the browser's grammar at all: a syntax error with a position, and nothing is imported
      expect(a.message.length).toBeGreaterThan(0);
      expect(a.line).toBeGreaterThanOrEqual(1);
      return;
    }
    expect(a.refused.length, text).toBeGreaterThanOrEqual(1);
    expect(a.refused[0]).toMatchObject({ line: 1, column: 1 });
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    // the steps are the query's own: the refused statement left no step
    expect(b.steps).toEqual([{ kind: "op", op: "relix:unit" }]);
  });

  test("a source the browser cannot open is bound to a tab by the person, never by the script", () => {
    const text = 'source Orders from csv("/etc/passwd") { header: true };\nquery { Orders };';
    const a = analyseScript(text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused.map((r) => r.kind)).toEqual(["source"]);
    expect(a.queries[0]?.names).toMatchObject([{ name: "Orders", source: true }]);
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    // the only step reads the input tab of that name; no path of the script is in it
    expect(b.steps).toEqual([{ kind: "op", op: "relix:input", params: { tab: "Orders" } }]);
    expect(JSON.stringify(b.steps)).not.toContain("passwd");
  });

  test("all kinds in one script are all listed, in script order, with positions", () => {
    const text = `namespace evil;\n${REFUSED.filter(([n]) => n !== "env" && n !== "namespace")
      .map(([, s]) => s)
      .join("\n")}\nquery { UNIT };`;
    const a = analyseScript(text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused.length).toBeGreaterThanOrEqual(8);
    const lines = a.refused.map((r) => r.line);
    expect([...lines].sort((x, y) => x - y)).toEqual(lines);
  });

  test("a hostile name in a script is one name: it comes back as the tab it is bound to, and adds no statement", () => {
    const name = "x`y connection C";
    const text = `query { \`${name.replace(/`/g, "``")}\` };`;
    const a = analyseScript(text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused).toEqual([]);
    expect(a.queries[0]?.names.map((n) => n.name)).toEqual([name]);
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    expect(b.steps).toEqual([{ kind: "op", op: "relix:input", params: { tab: name } }]);
  });
});

describe("relix:parse: Relix text that is a statement is not an expression", () => {
  test.each(REFUSED)("%s, with the engine loaded", (_name, statement) => {
    expect(() => relationKind.fromText?.(statement)).toThrow(
      expect.objectContaining({ code: "E_COERCE" }),
    );
  });

  test("an expression followed by a statement is refused too", () => {
    for (const [, statement] of REFUSED) {
      expect(() => relationKind.fromText?.(`UNIT; ${statement}`), statement).toThrow(
        expect.objectContaining({ code: "E_COERCE" }),
      );
    }
  });
});

describe("a recipe that bakes text with a statement in it fails, whatever the order of loading", () => {
  test.each(REFUSED)("%s, through relix:parse and relix:run", async (_name, statement) => {
    const r = await baker.bake(
      recipeOf(op("relix:parse"), op("relix:run")),
      new TextEncoder().encode(`UNIT; ${statement}`),
      {},
    );
    expect(["E_COERCE", "E_PARAM_INVALID", "E_USER"]).toContain(errorOf(r).code);
  });

  test.each(REFUSED)("%s, as the rows of an inline table", async (_name, statement) => {
    const r = await baker.bake(
      recipeOf(
        op("relix:inline", { table: `a\n1\n];\n${statement}\nZ := csv[\nb` }),
        op("relix:run"),
      ),
      new Uint8Array(),
      {},
    );
    expect(["E_COERCE", "E_PARAM_INVALID"]).toContain(errorOf(r).code);
  });

  test.each(REFUSED)("%s, as the clause of a step", async (_name, statement) => {
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:select", { cond: `a > 1 ; ${statement}` }),
        op("relix:run"),
      ),
      csv("a", ["1", "2"]),
      {},
    );
    expect(["E_COERCE", "E_PARAM_INVALID"]).toContain(errorOf(r).code);
  });
});

describe("View as Relix: a hostile recipe is shown as text, and the text imports as no more than it was", () => {
  const view = async (steps: unknown[]) => viewAsRelix({ steps } as unknown as ViewRecipe);

  test("a clause with a statement in it is not printed as one", async () => {
    for (const [, statement] of REFUSED) {
      const r = await view([
        op("relix:input", { tab: "T" }),
        op("relix:select", { cond: `a > 1 ; ${statement}` }),
      ]);
      if (!r.ok) continue; // the engine refused to print it: nothing is shown
      const a = analyseScript(r.text, decompose);
      if (!a.ok) continue;
      expect(a.refused, r.text).toEqual([]);
    }
  });

  test("a tab named like a statement is written as one name and read back as the same name", async () => {
    const tab = "x`y connection C";
    const r = await view([op("relix:input", { tab }), op("relix:distinct")]);
    if (!r.ok) throw new Error(r.message);
    // and one that holds a separator and a brace, which the engine's own reader does not take as a name
    const hostile = 'x`; connection C from env { url: "x" }; --';
    const h = await view([op("relix:input", { tab: hostile }), op("relix:distinct")]);
    if (h.ok) {
      const ha = analyseScript(h.text, decompose);
      if (ha.ok) expect(ha.refused).toEqual([]);
    }
    const a = analyseScript(r.text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused).toEqual([]);
    expect(a.queries[0]?.names.map((n) => n.name)).toEqual([tab]);
  });

  test("an inline table that ends early is not printed as a table and a statement", async () => {
    const body = `a\n'1\n];\nconnection C from env { url: "x" };\nZ := csv[\n'b`;
    const r = await view([op("relix:inline", { table: body }), op("relix:distinct")]);
    if (!r.ok) return;
    const a = analyseScript(r.text, decompose);
    if (!a.ok) return;
    expect(a.refused, r.text).toEqual([]);
  });
});

describe("no ambient capabilities (section 11.1): a statement that did reach the engine could not act", () => {
  const run = (script: string): { ok: boolean; error?: { message?: string } } => {
    const opened = JSON.parse(engine.open({})) as { session: number };
    try {
      return JSON.parse(engine.run(opened.session, script, null)) as {
        ok: boolean;
        error?: { message?: string };
      };
    } finally {
      engine.close(opened.session);
    }
  };

  test("a source other than a generator is not read", () => {
    for (const script of [
      'source X from http { url: "http://example.com/" };\nquery { X };',
      'source X from database { url: "jdbc:h2:mem:x" };\nquery { X };',
      'connection C from database { url: "jdbc:h2:mem:x" };\nquery { UNIT };\n',
    ]) {
      const r = run(script);
      // either the engine refuses to read it, or the statement has nothing to act on
      if (script.startsWith("connection")) expect(r.ok).toBe(true);
      else expect(r.ok, script).toBe(false);
    }
  });

  test("a file source is a syntax error or refused: there are no files", () => {
    for (const script of [
      'source X from csv("/etc/passwd");\nquery { X };',
      'source X from json("/etc/passwd");\nquery { X };',
      'import "/etc/passwd";\nquery { UNIT };',
    ]) {
      expect(run(script).ok, script).toBe(false);
    }
  });
});
