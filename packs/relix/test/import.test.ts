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
 * R7b: import of a `.relix` script (RELIX.md section 9.2), over the real engine. The round trip of the section is held on a
 * golden list: the recipes of "View as Relix" (R7a), one recipe for every operator vector of the reference, the same with the
 * data above feeding the right side, and recursions, views, generators and inline tables. For each, `import(view(r))` equals
 * `r` in the normal form of `test/import-helpers.ts`, and a second pass is a fixed point (so the exact text of every clause
 * is held, not only its meaning). The statement check, the binding and the refusals are tested on scripts.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { loadEngine } from "../src/engine.js";
import { analyseScript, buildScript } from "../src/import/index.js";
import type { DecomposeFn } from "../src/import/index.js";
import { answerImportWith } from "../src/import/worker-import.js";
import { normalise, roundTrip } from "./import-helpers.js";

type Step = Record<string, unknown>;

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

let decompose: DecomposeFn;
beforeAll(async () => {
  const engine = await loadEngine();
  decompose = (t) => engine.decompose(t);
}, 120_000);

const op = (
  name: string,
  params: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Step => ({
  kind: "op",
  op: name,
  params,
  ...extra,
});
const lane = (...steps: Step[]) => ({ steps });

/** The golden recipes that R7a prints, with the byte steps (outside the identity) taken off. */
const R7A: readonly (readonly [string, Step[]])[] = [
  [
    "tab-join-group",
    [
      op("relix:input", { tab: "orders" }),
      op("relix:select", { cond: 'status = "paid"' }),
      op(
        "relix:theta-join",
        { on: "customer = id" },
        {
          right: lane(
            op("relix:input", { tab: "customers" }),
            op("relix:select", { cond: 'country = "NZ"' }),
          ),
        },
      ),
      op("relix:group", { spec: "region, SUM(total) -> revenue" }),
      op("relix:sort", { keys: "revenue DESC" }),
    ],
  ],
  [
    "chain",
    [
      op("relix:input", { tab: "orders" }),
      op("relix:select", { cond: "total > 5" }),
      op("relix:project", { columns: "id, total" }),
      op("relix:sort", { keys: "total DESC" }),
      op("relix:limit", { count: 10, offset: 0 }),
    ],
  ],
  [
    "fix-mirrored",
    [
      op("relix:input", { tab: "edges" }),
      op(
        "relix:fix",
        { name: "R" },
        {
          pipe: "base",
          step: lane(
            op("relix:recur", { name: "R" }),
            op(
              "relix:join",
              {},
              { pipe: "right", left: lane(op("relix:input", { tab: "edges" })) },
            ),
            op("relix:project", { columns: "src, dst" }),
          ),
        },
      ),
    ],
  ],
];

const table = (head: string, ...rows: string[]): string =>
  [
    `| ${head} |`,
    `|${head
      .split("|")
      .map(() => "---")
      .join("|")}|`,
    ...rows.map((r) => `| ${r} |`),
  ].join("\n");

/** Recursions, generators, sources and views that the vectors have none of. */
const EXTRA: readonly (readonly [string, Step[]])[] = [
  [
    "iterate-rounds",
    [
      op("relix:inline", { table: table("src | dst", "1 | 2", "2 | 3") }),
      op(
        "relix:iterate",
        { name: "R", rounds: "3" },
        {
          pipe: "base",
          step: lane(
            op("relix:recur", { name: "R" }),
            op("relix:join", {}, { pipe: "left", right: lane(op("relix:input", { tab: "e" })) }),
          ),
        },
      ),
    ],
  ],
  [
    "iterate-stable",
    [
      op("relix:input", { tab: "e" }),
      op(
        "relix:iterate",
        { name: "R", until: "stable", max: "9" },
        { pipe: "base", step: lane(op("relix:recur", { name: "R" }), op("relix:distinct")) },
      ),
    ],
  ],
  [
    "generate-range",
    [
      op("relix:generate", { generator: "Range", lo: 1, hi: 9, step: 2 }),
      op("relix:limit", { count: 3 }),
    ],
  ],
  [
    "generate-naturals",
    [
      op("relix:generate", { generator: "Naturals", lo: 0, hi: 0 }),
      op("relix:limit", { count: 3 }),
    ],
  ],
  [
    "unit-empty",
    [op("relix:unit"), op("relix:union", {}, { pipe: "left", right: lane(op("relix:empty")) })],
  ],
  [
    "cross-of-two-inputs",
    [
      op("relix:input", { tab: "a" }),
      op("relix:cross", {}, { pipe: "left", right: lane(op("relix:input", { tab: "b" })) }),
      op("relix:distinct"),
    ],
  ],
  [
    "nested-right-lane",
    [
      op("relix:input", { tab: "a" }),
      op(
        "relix:union",
        {},
        {
          pipe: "left",
          right: lane(
            op("relix:input", { tab: "b" }),
            op(
              "relix:intersect",
              {},
              { pipe: "left", right: lane(op("relix:input", { tab: "c" })) },
            ),
          ),
        },
      ),
    ],
  ],
];

interface Vector {
  readonly name: string;
  readonly op: string;
  readonly params: Record<string, unknown>;
  readonly setup?: Step[];
  readonly pipe?: string;
  readonly right?: { steps: Step[] };
}

const vectors = JSON.parse(readFileSync(`${root}/vocab/relix-ops.test.json`, "utf8")) as Vector[];

function recipeOf(v: Vector): Step[] {
  const step: Step = { kind: "op", op: v.op, params: v.params };
  if (v.pipe !== undefined) step["pipe"] = v.pipe;
  if (v.right !== undefined) step["right"] = v.right;
  return [...(v.setup ?? []), step];
}

/** The same recipe with the data above feeding the right side: the lanes trade places and `pipe` flips. */
function mirrorOf(v: Vector): Step[] | null {
  if (v.right === undefined) return null;
  return [
    ...v.right.steps,
    { kind: "op", op: v.op, params: v.params, pipe: "right", left: { steps: v.setup ?? [] } },
  ];
}

describe("the round trip of section 9.2: import(view(r)) is r", () => {
  test.each([...R7A, ...EXTRA])("%s", async (_name, steps) => {
    const r = await roundTrip(steps, decompose);
    expect(r.actual).toEqual(r.expected);
    // the second pass: the text of every clause is the engine's own, so it does not change again
    const again = await roundTrip(r.imported, decompose);
    expect(again.imported).toEqual(r.imported);
    expect(again.text).toBe(r.text);
  });

  test.each(vectors.map((v) => [v.name, v] as const))("operator vector: %s", async (_name, v) => {
    const r = await roundTrip(recipeOf(v), decompose);
    expect(r.actual).toEqual(r.expected);
    const again = await roundTrip(r.imported, decompose);
    expect(again.imported).toEqual(r.imported);
  });

  test.each(
    vectors.flatMap((v) => {
      const m = mirrorOf(v);
      return m === null ? [] : [[v.name, m] as const];
    }),
  )("mirrored operator vector: %s", async (_name, steps) => {
    const r = await roundTrip(steps, decompose);
    expect(r.actual).toEqual(r.expected);
    // the import is piped on the left: the steps that were above are the right side
    const last = r.imported.at(-1) as Step;
    expect(last["pipe"]).toBe("left");
  });

  test("a clause in another spelling comes back in the engine's", async () => {
    const r = await roundTrip(
      [op("relix:input", { tab: "t" }), op("relix:select", { cond: "status = 'paid'  AND  n>1" })],
      decompose,
    );
    const sel = r.imported[1] as { params: { cond: string } };
    expect(sel.params.cond).toBe('(status = "paid") AND (n > 1)');
    expect(r.imported.map((s) => s["op"])).toEqual(["relix:input", "relix:select"]);
    // the second pass is a fixed point: the text is the engine's from then on
    expect((await roundTrip(r.imported, decompose)).imported).toEqual(r.imported);
  });

  test("the glyph spelling imports to the same steps as the keywords", async () => {
    const k = await roundTrip(R7A[0]?.[1] ?? [], decompose, { spelling: "keywords" });
    const g = await roundTrip(R7A[0]?.[1] ?? [], decompose, { spelling: "glyphs" });
    expect(g.text).not.toBe(k.text);
    expect(g.imported).toEqual(k.imported);
  });

  test("a recipe with data written as inline tables imports the tables as relix:inline", async () => {
    const r = await roundTrip(R7A[1]?.[1] ?? [], decompose, {
      includeData: true,
      tabs: [{ name: "orders", bytes: new TextEncoder().encode("id,total\n1,10\n2,7\n") }],
    }).catch((e: unknown) => e);
    // inline data is a CSV table: it imports as an inline step (its first step) and the rest of the chain follows
    expect(r).not.toBeInstanceOf(Error);
    const { imported } = r as { imported: Step[] };
    expect(imported[0]?.["op"]).toBe("relix:inline");
    expect(imported.slice(1).map((s) => s["op"])).toEqual(
      (R7A[1]?.[1] ?? []).slice(1).map((s) => s["op"]),
    );
  });

  test("a csv inline table keeps its CSV form through View, Import and View", async () => {
    const recipe = [
      op("relix:inline", { table: 'a, b\n1, x\n2, "y, z"' }),
      op("relix:select", { cond: "a > 1" }),
    ];
    const first = await roundTrip(recipe, decompose);
    expect(first.text).toContain("csv[");
    expect(first.imported[0]).toMatchObject({ op: "relix:inline" });
    const second = await roundTrip(first.imported, decompose);
    expect(second.text).toBe(first.text);
    expect(second.imported).toEqual(first.imported);
  });

  test("normalise swaps a mirror back and leaves a left-piped step as it is", () => {
    const a = normalise([
      op("relix:input", { tab: "a" }),
      op("relix:join", {}, { pipe: "right", left: lane(op("relix:input", { tab: "b" })) }),
    ]);
    const b = normalise([
      op("relix:input", { tab: "b" }),
      op("relix:join", {}, { pipe: "left", right: lane(op("relix:input", { tab: "a" })) }),
    ]);
    expect(a).toEqual(b);
  });
});

describe("the statement check (section 9.2, step 3)", () => {
  const script = [
    'connection shop from database { url: "jdbc:h2:mem:shop" };',
    'source Orders from csv("o.csv") { header: true };',
    'source P from json("p.json");',
    'import "other.relix";',
    "def f(v: NUMBER) : RELATION := { σ a = v (Orders) };",
    'relate "x" Orders.a -> P.b;',
    "query { Orders JOIN P };",
  ].join("\n");

  test("every refused statement is listed with its position, in script order", () => {
    const a = analyseScript(script, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused.map((r) => [r.kind, r.line, r.column])).toEqual([
      ["connection", 1, 1],
      ["source", 2, 1],
      ["source", 3, 1],
      ["import", 4, 1],
      ["def-relation", 5, 1],
      ["relate", 6, 1],
    ]);
    expect(a.refused[1]?.message).toContain("bind 'Orders' to an input tab");
  });

  test("a source the browser cannot read is offered for binding, never bound", () => {
    const a = analyseScript(script, decompose);
    if (!a.ok) throw new Error(a.message);
    const q = a.queries[0];
    expect(q?.names.map((n) => [n.name, n.source])).toEqual([
      ["Orders", true],
      ["P", true],
    ]);
    // with no binding the build says what the spec says: relix:input of the tab of that name
    const b = buildScript({ request: "build", text: script, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    expect(b.steps).toEqual([
      { kind: "op", op: "relix:input", params: { tab: "Orders" } },
      {
        kind: "op",
        op: "relix:join",
        pipe: "left",
        right: { steps: [{ kind: "op", op: "relix:input", params: { tab: "P" } }] },
      },
    ]);
  });

  test("a name that the script does not define is a free name, and a bound one reads its tab or saved relation", () => {
    const text = "query { SELECT a > 1 (T) JOIN U };".replace("(T) JOIN U", "(T JOIN U)");
    const a = analyseScript(text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.queries[0]?.names).toEqual([
      { name: "T", source: false, detail: "The script does not define it." },
      { name: "U", source: false, detail: "The script does not define it." },
    ]);
    const b = buildScript(
      {
        request: "build",
        text,
        query: "q1",
        bindings: {
          T: { kind: "tab", tab: "Input 1", format: "tsv", header: false },
          U: { kind: "saved", op: "user:customers" },
        },
      },
      decompose,
    );
    if (!b.ok) throw new Error(b.message);
    expect(b.steps).toEqual([
      { kind: "op", op: "relix:input", params: { tab: "Input 1", format: "tsv", header: false } },
      {
        kind: "op",
        op: "relix:join",
        pipe: "left",
        right: { steps: [{ kind: "op", op: "user:customers", params: {} }] },
      },
      { kind: "op", op: "relix:select", params: { cond: "a > 1" } },
    ]);
  });

  test("a syntax error is shown with its position and nothing is imported", () => {
    const a = analyseScript("query { SELECT a = 1 (T)", decompose);
    expect(a).toMatchObject({ ok: false, line: 1, column: 8 });
    const b = buildScript(
      { request: "build", text: "query { SELECT", query: "q1", bindings: {} },
      decompose,
    );
    expect(b.ok).toBe(false);
  });

  test("a namespace is refused with a position", () => {
    const a = analyseScript("namespace foo; query { X };", decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused).toMatchObject([{ kind: "namespace", line: 1, column: 1 }]);
  });

  test("an expression with no step blocks its query, with the position of the node", () => {
    const text = "def f(v: NUMBER) : RELATION := { σ a = v (T) };\nquery { LATERAL_PLACEHOLDER };";
    void text;
    const a = analyseScript(
      "def f(v: NUMBER) : RELATION := { σ a = v (T) };\nquery { T LATERAL f(1) };",
      decompose,
    );
    if (!a.ok) throw new Error(a.message);
    expect(a.refused.map((r) => r.kind)).toEqual(["def-relation"]);
    const q = a.queries[0];
    expect(q?.blocked.length).toBeGreaterThan(0);
    expect(q?.blocked[0]).toMatchObject({ kind: "expression", line: 2 });
    const b = buildScript(
      {
        request: "build",
        text: "def f(v: NUMBER) : RELATION := { σ a = v (T) };\nquery { T LATERAL f(1) };",
        query: "q1",
        bindings: {},
      },
      decompose,
    );
    expect(b.ok).toBe(false);
  });

  test("a script with no query has nothing to import", () => {
    const a = analyseScript("V := { SELECT a > 1 (T) };", decompose);
    expect(a).toMatchObject({ ok: true, queries: [], defaultQuery: null });
  });

  test("the last query is the default, and each is offered by its line", () => {
    const a = analyseScript("query { DISTINCT (A) };\nquery { DISTINCT (B) };", decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.defaultQuery).toBe("q2");
    expect(a.queries.map((q) => [q.id, q.label])).toEqual([
      ["q1", "query at line 1"],
      ["q2", "query at line 2"],
    ]);
    const b = buildScript(
      {
        request: "build",
        text: "query { DISTINCT (A) };\nquery { DISTINCT (B) };",
        query: "q1",
        bindings: {},
      },
      decompose,
    );
    if (!b.ok) throw new Error(b.message);
    expect(JSON.stringify(b.steps)).toContain('"tab":"A"');
  });
});

describe("named relations, inline tables, generators and unsupported nodes", () => {
  test("a named relation used once is inlined, and one used twice is written out in each place", () => {
    const text = "V := { SELECT a > 1 (T) };\nquery { V UNION V };";
    const a = analyseScript(text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.queries[0]?.notes).toEqual(["V is used 2 times, so it is written out in each place."]);
    expect(a.queries[0]?.names.map((n) => n.name)).toEqual(["T"]);
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    expect(b.steps).toHaveLength(3);
    const once = analyseScript("V := { SELECT a > 1 (T) };\nquery { DISTINCT (V) };", decompose);
    if (!once.ok) throw new Error(once.message);
    expect(once.queries[0]?.notes).toEqual([]);
  });

  test("a query that names a relation imports that relation", () => {
    const text = "V := { DISTINCT (T) };\nquery V;";
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    expect(b.steps.map((s) => (s as Step)["op"])).toEqual(["relix:input", "relix:distinct"]);
  });

  test("inline tables and generator sources are defined by the script and need no binding", () => {
    const text = [
      'source G from generator { name: "Range", lo: "1", hi: "5" };',
      "I := [",
      "| a | b |",
      "|---|---|",
      "| 1 | x |",
      "];",
      "query { I JOIN G };",
    ].join("\n");
    const a = analyseScript(text, decompose);
    if (!a.ok) throw new Error(a.message);
    expect(a.refused).toEqual([]);
    expect(a.queries[0]?.names).toEqual([]);
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    expect(b.steps[0]).toMatchObject({ op: "relix:inline" });
    expect(b.steps[1]).toMatchObject({
      op: "relix:join",
      right: { steps: [{ op: "relix:generate", params: { generator: "Range", lo: 1, hi: 5 } }] },
    });
  });

  test("optimize and cover exact import as steps, with a note that they fail when baked", () => {
    const text = "query { COVER EXACT 2 (T) };";
    const b = buildScript({ request: "build", text, query: "q1", bindings: {} }, decompose);
    if (!b.ok) throw new Error(b.message);
    expect(b.steps.at(-1)).toMatchObject({
      op: "relix:cover",
      params: { strength: 2, exact: true },
    });
    expect(b.notes[0]?.message).toContain("COVER EXACT needs a solver");
  });

  test("a script that is too large is refused before the engine reads it", () => {
    const a = analyseScript(`query { ${"A".repeat(1_000_001)} };`, () => {
      throw new Error("the engine must not be asked");
    });
    expect(a).toMatchObject({ ok: false, message: expect.stringContaining("longer than") });
  });
});

describe("the reference corpus", () => {
  // Every valid example of the engine's reference (388 scripts, `test/corpus/reference-corpus.json`) is read by the importer
  // as a user's script would be. Those that import must read back to themselves: view(import(s)) imports to the same steps.
  interface Example {
    readonly id: string;
    readonly valid: boolean;
    readonly script: string;
  }
  const corpus = JSON.parse(
    readFileSync(`${root}/test/corpus/reference-corpus.json`, "utf8"),
  ) as Example[];

  test("every valid example is read, and what imports is a fixed point of view and import", async () => {
    let imported = 0;
    let withBinding = 0;
    let blocked = 0;
    let refused = 0;
    const unstable: string[] = [];
    for (const ex of corpus.filter((e) => e.valid)) {
      const a = analyseScript(ex.script, decompose);
      if (!a.ok) continue;
      if (a.refused.length > 0) refused += 1;
      const q = a.queries.at(-1);
      if (q === undefined) continue;
      if (q.blocked.length > 0) {
        blocked += 1;
        continue;
      }
      const b = buildScript(
        { request: "build", text: ex.script, query: q.id, bindings: {} },
        decompose,
      );
      if (!b.ok) continue;
      imported += 1;
      if (q.names.length > 0) withBinding += 1;
      try {
        const again = await roundTrip(b.steps as Step[], decompose);
        if (JSON.stringify(again.imported) !== JSON.stringify(b.steps)) unstable.push(ex.id);
      } catch (e) {
        unstable.push(`${ex.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    expect(unstable).toEqual([]);
    // the bounds of the corpus today; a drop means the importer lost an example it read before
    expect(imported).toBeGreaterThan(300);
    expect(refused + blocked).toBeGreaterThan(0);
    expect(withBinding).toBeGreaterThan(0);
  }, 300_000);
});

describe("the Worker's handler", () => {
  test("answers an analysis and a build as JSON text, and a bad request as failed", async () => {
    const analyse = answerImportWith(
      {
        kind: "relix-import",
        payload: JSON.stringify({ request: "analyse", text: "query { T };" }),
      },
      decompose,
    );
    expect(analyse.status).toBe("ok");
    const a = JSON.parse((analyse as { text: string }).text) as {
      ok: boolean;
      defaultQuery: string;
    };
    expect(a).toMatchObject({ ok: true, defaultQuery: "q1" });
    const build = answerImportWith(
      {
        kind: "relix-import",
        payload: JSON.stringify({
          request: "build",
          text: "query { T };",
          query: "q1",
          bindings: { T: { kind: "tab", tab: "x" } },
        }),
      },
      decompose,
    );
    const b = JSON.parse((build as { text: string }).text) as { ok: boolean; steps: unknown[] };
    expect(b.steps).toEqual([{ kind: "op", op: "relix:input", params: { tab: "x" } }]);
    for (const payload of [
      "not json",
      "{}",
      JSON.stringify({
        request: "build",
        text: "x",
        query: "q1",
        bindings: { T: { kind: "other" } },
      }),
      JSON.stringify({ request: "run", text: "x" }),
    ]) {
      expect(answerImportWith({ kind: "relix-import", payload }, decompose)).toMatchObject({
        status: "failed",
      });
    }
  });
});
