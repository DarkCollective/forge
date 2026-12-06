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
 * R14, RELIX.md section 11.2, first row: "a clause that breaks out of its place". Every text that becomes Relix is hostile
 * here: the clauses of every operator, the rows of an inline table, the names of tables, tabs, columns and generators, the
 * text of `relix:parse`. The defence is three layers and each is held on its own, then all three together through the baker:
 *
 *  1. the tier-1 shape check (`checkShape`), which needs no engine;
 *  2. the engine's `checkFragment`, whose wrapper parse must end where the clause ends (`expectEnd`), when the engine is
 *     loaded as the node is built;
 *  3. the statement check of the printed script (`assertPlannedScript`: the engine's `decompose` must find exactly the
 *     declarations the printer wrote, then the one query), which holds when layer 2 had no engine to ask.
 *
 * The invariant of every test is the one of the section: no statement the pack did not write reaches the engine.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Baker } from "@forge/worker";
import type { RelixWeb } from "../../engine/relix-web.mjs";
import { loadEngine, resetEngineForTests } from "../../src/engine.js";
import { knownColumns } from "../../src/kinds/relation/columns.js";
import { makeNode } from "../../src/kinds/relation/node.js";
import type { RelationNode } from "../../src/kinds/relation/node.js";
import { planScript } from "../../src/kinds/relation/print.js";
import { checkShape } from "../../src/kinds/relix-expr/shape.js";
import { OPERATORS } from "../../src/operators.generated.js";
import type { OperatorSpec } from "../../src/operators.generated.js";
import { buildNode, primitives } from "../../src/prims/relix.js";
import * as session from "../../src/session.js";
import { csv, errorOf, makeBaker, op, recipeOf, rowsOf, toJson } from "./harness.js";

let engine: RelixWeb;
let baker: Baker;

beforeAll(async () => {
  baker = await makeBaker();
  engine = await loadEngine();
}, 120_000);

afterAll(async () => {
  await baker.dispose();
  resetEngineForTests();
});

/** The statements of a script as the engine's `decompose` reads them. */
function statementsOf(script: string): { kinds: string[]; refused: number } | { error: string } {
  const r = JSON.parse(engine.decompose(script)) as {
    ok: boolean;
    statements?: { kind: string }[];
    refused?: unknown[];
    error?: { message?: string };
  };
  if (!r.ok) return { error: r.error?.message ?? "" };
  return { kinds: (r.statements ?? []).map((s) => s.kind), refused: (r.refused ?? []).length };
}

/** Every statement of the script is one the printer planned: its declarations, then one query. */
function expectOnlyPlanned(root: RelationNode): void {
  const plan = planScript(root);
  const s = statementsOf(plan.script);
  // A script the engine cannot parse is no injection: the engine refuses it with its own message.
  if ("error" in s) return;
  expect(s.refused, plan.script).toBe(0);
  expect(s.kinds, plan.script).toHaveLength(plan.declarations.length + 1);
  expect(s.kinds.at(-1), plan.script).toBe("query");
}

// ---------------------------------------------------------------------------------------------
// The hostile texts
// ---------------------------------------------------------------------------------------------

/** What the statement `connection C from env {}` and its kind look like where they are not wanted. */
const STATEMENT = 'connection C from env { url: "x" }';

/** Clauses that try to close their place and write a statement of their own. Each is balanced or not, on purpose. */
const BREAKOUTS: readonly string[] = [
  `1=1 (T) }; ${STATEMENT}; query { PROJECT x (T`,
  `a > 1 ) ; ${STATEMENT} ; query { SELECT a (T`,
  `a > 1 } ; ${STATEMENT} ; query { UNIT } ; --`,
  `a > 1\n} ; ${STATEMENT} ; query { UNIT } ; --`,
  `a > 1 ; source X from http { url: "http://example.com" } ; query { X }`,
  `a > 1 ; import "x.relix" ; query { UNIT }`,
  `a > 1 ; namespace evil ; query { UNIT }`,
  `a > 1 ; relate "x" A.a -> B.b ; query { UNIT }`,
  `a > 1 ; def f(v: NUMBER) : RELATION := { UNIT } ; query { UNIT }`,
  `a > 1 ; env X = "y" ; query { UNIT }`,
  "'a' = a } ; source X from generator { name: \"Naturals\" } ; query { X ; --",
  `a > 1 /* ${STATEMENT}; query { UNIT } ; --`,
  `"a } ; ${STATEMENT} ; query { UNIT } ; -- "`,
  "`a } ; q",
];

/** Rows of an inline table that try to end the table and write statements after it. */
const TABLE_BREAKOUTS: readonly string[] = [
  `a\n1\n];\n${STATEMENT};\nZ := csv[\nb`,
  `a\n"1\n];\n${STATEMENT};\nZ := csv[\n"b`,
  `a\n'1\n];\n${STATEMENT};\nZ := csv[\n'b`,
  `a\n1\n/* ];\n${STATEMENT};\nZ := csv[\n*/`,
  `a\n1 -- ]\n];\n${STATEMENT};\nZ := csv[\nb`,
  `a\n1\n]; ${STATEMENT}; Z := csv[ b\n`,
  `| a |\n|---|\n| 1 |\n];\n${STATEMENT};\nZ := [\n| b |`,
  `a\n1\n];\nsource X from http { url: "http://example.com" };\nZ := csv[\nb`,
  `a\n1\n];\nimport "x.relix";\nZ := csv[\nb`,
];

/** The names that try to end their delimiters. */
const NAMES: readonly string[] = [
  `x\`; ${STATEMENT}; --`,
  `x\`\`; ${STATEMENT}; --`,
  `x'; ${STATEMENT}; --`,
  `x"; ${STATEMENT}; --`,
  `x\n${STATEMENT};\n--`,
  `x } ; ${STATEMENT} ; query { UNIT } ; --`,
  "x -- y",
  "x /* y",
  "\u0000",
  "x ; y",
];

// ---------------------------------------------------------------------------------------------
// Layer 1: the shape check
// ---------------------------------------------------------------------------------------------

describe("layer 1: the tier-1 shape check refuses a breakout that is not balanced", () => {
  test("a clause that closes a bracket it did not open, or opens one it does not close, is refused", () => {
    for (const t of [BREAKOUTS[0], BREAKOUTS[1], BREAKOUTS[2], BREAKOUTS[3], BREAKOUTS[10]]) {
      expect(checkShape(t as string), t).toMatchObject({ ok: false });
    }
  });

  test("a quote or a backtick that is not closed is refused, so a clause cannot swallow its template", () => {
    expect(checkShape("a = 'x")).toMatchObject({ ok: false });
    expect(checkShape("a = `x")).toMatchObject({ ok: false });
    expect(checkShape(BREAKOUTS[13] as string)).toMatchObject({ ok: false });
    expect(checkShape("a /* x")).toMatchObject({ ok: false });
  });

  test("a NUL character is refused (the text of a clause crosses a Worker and the engine)", () => {
    expect(checkShape("a\u0000 = 1")).toMatchObject({ ok: false });
  });

  test("a statement separator inside a string literal is data, and is accepted", () => {
    expect(checkShape(`name = '${STATEMENT}; query { UNIT }'`)).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------------------------------------
// Layer 2: the engine's fragment check
// ---------------------------------------------------------------------------------------------

describe("layer 2: the engine's fragment check refuses a clause that does not end where its wrapper does", () => {
  const SHAPES = [...new Set(OPERATORS.flatMap((o) => o.params.map((p) => p.shape)))].filter(
    (s): s is string => s !== undefined && s !== "inline-table",
  );

  test("every shape of the operator table refuses every breakout, or the engine would have run it", () => {
    expect(SHAPES.length).toBeGreaterThanOrEqual(13);
    for (const shape of SHAPES) {
      for (const text of BREAKOUTS) {
        const r = JSON.parse(engine.checkFragment(shape, text)) as { ok: boolean };
        expect(r.ok, `${shape}: ${text}`).toBe(false);
      }
    }
  });

  test("an inline table refuses every body that ends the table, whatever the quote or comment before it", () => {
    for (const text of TABLE_BREAKOUTS) {
      const r = JSON.parse(engine.checkFragment("inline-table", text)) as { ok: boolean };
      expect(r.ok, text).toBe(false);
    }
  });

  test("a `--` comment at the end of a clause does not swallow the template after it", async () => {
    const r = JSON.parse(engine.checkFragment("cond", "a > 1 -- ) ; q")) as { ok: boolean };
    expect(r.ok).toBe(true);
    // and the same clause runs as the condition it is, in a recipe
    const out = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:select", { cond: "a > 1 -- ) ; query ( UNIT ) ; --" }),
        op("relix:run"),
        toJson,
      ),
      csv("a", ["1", "2", "3"]),
      {},
    );
    expect(rowsOf(out)).toEqual([{ a: 2 }, { a: 3 }]);
  });

  test("buildNode refuses a breakout in every expression parameter of every operator, when the engine is loaded", () => {
    let tried = 0;
    for (const spec of OPERATORS.filter((o) => o.browser !== "no")) {
      spec.params.forEach((p, i) => {
        if (p.type !== "expr") return;
        for (const text of BREAKOUTS) {
          const args = sampleArgs(spec);
          args[(spec.arity === "unary" ? 1 : 2) + i] = {
            tag: "ext",
            kind: "relix-expr",
            v: { text },
          };
          expect(() => buildNode(spec.word, args), `${spec.word}.${p.name}: ${text}`).toThrow(
            expect.objectContaining({ code: "E_COERCE" }),
          );
          tried++;
        }
      });
    }
    expect(tried).toBeGreaterThan(500);
  });

  test("the inline table primitive refuses every table body that ends the table", () => {
    const inline = primitives.find((p) => p.name === "_inline");
    for (const text of TABLE_BREAKOUTS) {
      expect(() => inline?.fn({ text }), text).toThrow(
        expect.objectContaining({ code: "E_COERCE" }),
      );
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Layer 3: the statement check of the printed script
// ---------------------------------------------------------------------------------------------

describe("layer 3: the printed script holds only the statements the printer wrote", () => {
  const leaf = (name = "T"): RelationNode =>
    makeNode({
      op: "table",
      params: { name },
      table: { rows: 1, size: 10, columns: [{ name: "a", type: "int" }] } as never,
      tableBytes: 10,
    });

  /** A node built as it is when the engine is not loaded yet: only the shape check has been made of its text. */
  const select = (cond: string): RelationNode =>
    makeNode({ op: "select", params: { cond: { expr: cond } }, children: [leaf()] });
  const inline = (body: string): RelationNode =>
    makeNode({ op: "inline", params: { table: { expr: body } } });

  test("a table body that passed the shape check is refused by every terminal before anything runs", async () => {
    const bodies = TABLE_BREAKOUTS.filter((t) => checkShape(t).ok);
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    for (const body of bodies) {
      const node = inline(body);
      const calls: [string, () => Promise<unknown>][] = [
        ["run", () => session.run(node, 0)],
        ["schema", () => session.schema(node)],
        ["optimized", () => session.optimized(node, false)],
        ["explain", () => session.explain(node, "text", false)],
        ["text", () => session.text(node, "keywords")],
      ];
      for (const [name, call] of calls) {
        await expect(call(), `${name}: ${body}`).rejects.toMatchObject({
          detail: { source: "relix" },
        });
      }
    }
  });

  test("the tables that pass the shape check are refused by the statement check, not by the table's own parse", async () => {
    // `'1 ] ; ...` and `/* ] ...` are one balanced run to the shape check and a table that ends early to the engine
    const body = TABLE_BREAKOUTS[2] as string;
    expect(checkShape(body)).toEqual({ ok: true });
    await loadEngine();
    await expect(session.run(inline(body), 0)).rejects.toMatchObject({
      code: "E_PARAM_INVALID",
      message: expect.stringContaining("holds more than the relation"),
    });
    const comment = TABLE_BREAKOUTS[3] as string;
    expect(checkShape(comment)).toEqual({ ok: true });
    await expect(session.schema(inline(comment))).rejects.toMatchObject({
      code: "E_PARAM_INVALID",
    });
  });

  test("a node of an inline table with a good body is run, so the check is not a refusal of everything", async () => {
    const r = (await session.run(inline("a, b\n1, x\n2, y"), 0)) as { rows: number };
    expect(r).toBeDefined();
  });

  test("the analysis of a step (R8) keeps no columns for a script that holds more than the relation", async () => {
    const bad = inline(TABLE_BREAKOUTS[2] as string);
    await session.prepareColumns(bad);
    expect(knownColumns(bad)).toBeNull();
    const good = inline("a\n1");
    await session.prepareColumns(good);
    expect(knownColumns(good)?.map((c) => c.name)).toEqual(["a"]);
  });

  test("no hostile condition that the shape check lets through is ever more than a condition", () => {
    // `select` over a table, with each breakout that passes layer 1 on its own terms
    for (const text of BREAKOUTS.filter((t) => checkShape(t).ok)) expectOnlyPlanned(select(text));
  });

  test("assertPlannedScript counts the statements: a declaration the printer did not plan is refused", async () => {
    engine = await loadEngine();
    const plan = planScript(select("a > 1"));
    expect(() => session.assertPlannedScript(engine, plan)).not.toThrow();
    const extra = {
      ...plan,
      script: `${STATEMENT};\n${plan.script}`,
    };
    expect(() => session.assertPlannedScript(engine, extra)).toThrow(
      expect.objectContaining({ code: "E_PARAM_INVALID" }),
    );
    for (const stmt of [
      'source X from http { url: "http://example.com" };',
      'import "x.relix";',
      "namespace evil;",
      'relate "x" A.a -> B.b;',
      "def f(v: NUMBER) : RELATION := { UNIT };",
      'source G from generator { name: "Naturals" };',
      "Q := csv[\na\n1\n];",
    ]) {
      const s = { ...plan, script: `${stmt}\n${plan.script}` };
      expect(() => session.assertPlannedScript(engine, s), stmt).toThrow(
        expect.objectContaining({ code: "E_PARAM_INVALID" }),
      );
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Names, delimiters and the other texts of the printer
// ---------------------------------------------------------------------------------------------

describe("names and delimited texts cannot end their delimiter", () => {
  const leafOf = (name: string): RelationNode =>
    makeNode({
      op: "table",
      params: { name },
      table: { rows: 1, size: 10, columns: [{ name: "a", type: "int" }] } as never,
      tableBytes: 10,
    });

  test("a table name is written between backticks with its backticks doubled, and nothing follows it", () => {
    for (const name of NAMES) expectOnlyPlanned(leafOf(name));
  });

  test("an input tab name is written the same way", () => {
    for (const name of NAMES) expectOnlyPlanned(makeNode({ op: "tab", params: { name } }));
  });

  test("a recursion name, in a fix and in its recur, is written the same way", () => {
    for (const name of NAMES) {
      const recur = makeNode({ op: "recur", params: { name } });
      const fix = makeNode({
        op: "fix",
        params: { name },
        children: [leafOf("T"), recur],
      });
      expectOnlyPlanned(fix);
    }
  });

  test("every text, choice and name parameter of every operator, with every hostile name, adds no statement", () => {
    let tried = 0;
    for (const spec of OPERATORS.filter((o) => o.browser !== "no")) {
      spec.params.forEach((p, i) => {
        if (p.type === "expr" || p.type === "int" || p.type === "num" || p.type === "bool") return;
        for (const text of NAMES) {
          const args = sampleArgs(spec);
          args[(spec.arity === "unary" ? 1 : 2) + i] = { tag: "str", v: text };
          let node: RelationNode;
          try {
            node = buildNode(spec.word, args);
          } catch {
            continue; // refused at build: nothing to print
          }
          expectOnlyPlanned(node);
          tried++;
        }
      });
    }
    expect(tried).toBeGreaterThan(100);
  });

  test("a choice parameter holds one of its choices, or the node is not built", () => {
    for (const spec of OPERATORS.filter((o) => o.browser !== "no")) {
      spec.params.forEach((p, i) => {
        if (p.type !== "choice") return;
        const args = sampleArgs(spec);
        args[(spec.arity === "unary" ? 1 : 2) + i] = {
          tag: "str",
          v: `${p.choices?.[0] ?? "x"} } ; ${STATEMENT} ; query { UNIT } ; --`,
        };
        expect(() => buildNode(spec.word, args), `${spec.word}.${p.name}`).toThrow(
          expect.objectContaining({ code: "E_PARAM_INVALID" }),
        );
      });
    }
  });

  test("a generator name that is not a bare word is refused, and the arguments of Range are numbers", () => {
    const gen = primitives.find((p) => p.name === "_generate");
    for (const name of NAMES.concat([
      `Naturals" }; ${STATEMENT}; source G2 from generator { name: "Primes`,
    ])) {
      expect(() => gen?.fn(name, 1, 3, 1), name).toThrow(
        expect.objectContaining({ code: "E_PARAM_INVALID" }),
      );
    }
    const hostileNode = makeNode({
      op: "generator",
      params: {
        generator: "Range",
        lo: `1" }; ${STATEMENT}; source G2 from generator { name: "Range`,
        hi: "3",
      },
    });
    expect(() => planScript(hostileNode)).toThrow();
  });

  test("an interval is a quoted text: a quote in it is doubled and ends nothing", () => {
    const args = sampleArgs(OPERATORS.find((o) => o.word === "downsample") as OperatorSpec);
    const spec = OPERATORS.find((o) => o.word === "downsample") as OperatorSpec;
    const at = spec.params.findIndex((p) => p.name === "interval");
    args[1 + at] = { tag: "str", v: `5m'; ${STATEMENT}; --` };
    expectOnlyPlanned(buildNode("downsample", args));
  });
});

// ---------------------------------------------------------------------------------------------
// The words a recipe has, through the baker
// ---------------------------------------------------------------------------------------------

describe("through the baker: a hostile recipe ends in an error and runs nothing it did not write", () => {
  const input = csv("a,b", ["1,x", "2,y"]);
  const COMMON = ["E_COERCE", "E_PARAM_INVALID", "E_USER"];

  test("every breakout in a condition, a projection and a sort is an error with a position or a message", async () => {
    for (const [word, param] of [
      ["select", "cond"],
      ["project", "columns"],
      ["sort", "keys"],
      ["group", "spec"],
    ] as const) {
      for (const text of BREAKOUTS) {
        const r = await baker.bake(
          recipeOf(op("csv:parse"), op(`relix:${word}`, { [param]: text }), op("relix:run")),
          input,
          {},
        );
        const e = errorOf(r);
        expect(COMMON, `${word}: ${text}: ${e.code}`).toContain(e.code);
      }
    }
  }, 120_000);

  test("every table body that ends the table is an error, and the table the recipe has is not read", async () => {
    for (const body of TABLE_BREAKOUTS) {
      const r = await baker.bake(
        recipeOf(op("relix:inline", { table: body }), op("relix:run")),
        new Uint8Array(),
        {},
      );
      expect(COMMON, body).toContain(errorOf(r).code);
    }
  }, 120_000);

  test("an input tab named like a statement is one name, in backticks, and finds no tab", async () => {
    const r = await baker.bake(
      recipeOf(op("relix:input", { tab: `x\`; ${STATEMENT}; --` }), op("relix:run")),
      new Uint8Array(),
      {},
    );
    expect(r.ok).toBe(false);
  });

  test("a column named like a statement, in the data, is data: it is shown and ends nothing", async () => {
    const header = `a\`; ${STATEMENT}; --`;
    const r = await baker.bake(
      recipeOf(op("csv:parse"), op("relix:distinct"), op("relix:run"), toJson),
      csv(`"${header.replace(/"/g, '""')}"`, ["1", "2"]),
      {},
    );
    const rows = rowsOf(r);
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0] as object)).toEqual([header]);
  });

  test("a string literal with quotes, comment marks and separators is a string in a condition", async () => {
    const value = `it's -- /* ; } ) ${STATEMENT}`;
    const r = await baker.bake(
      recipeOf(
        op("csv:parse"),
        op("relix:select", { cond: `b = '${value.replace(/'/g, "''")}'` }),
        op("relix:run"),
        toJson,
      ),
      csv("a,b", [`1,"${value.replace(/"/g, '""')}"`, "2,y"]),
      {},
    );
    expect(rowsOf(r)).toEqual([{ a: 1, b: value }]);
  });
});

// ---------------------------------------------------------------------------------------------
// The sample arguments of an operator
// ---------------------------------------------------------------------------------------------

type Arg = { tag: string; kind?: string; v: unknown };

/** Valid arguments for an operator row: leaf tables for its relations, then a plain value for each parameter. */
function sampleArgs(spec: OperatorSpec): Arg[] {
  const table = (name: string): Arg => ({
    tag: "ext",
    kind: "relation",
    v: makeNode({
      op: "table",
      params: { name },
      table: { rows: 2, size: 120, columns: [{ name: "a", type: "int" }] } as never,
      tableBytes: 120,
    }),
  });
  const exprs: Record<string, string> = {
    cond: "a > 1",
    proj: "a, b",
    group: "a, COUNT(*) → n",
    sort: "a DESC",
    cols: "a, b",
    operand: "a + 1",
    rename: "R2 (a → x)",
    equations: "a = b * 2",
    starts: "b = 1",
    "window-fn": "ROW_NUMBER()",
    "agg-call": "SUM(a)",
    frame: "3 ROWS",
    optimize: "MAXIMIZE a",
  };
  const kids = spec.arity === "unary" ? 1 : 2;
  const args: Arg[] = [];
  for (let i = 0; i < kids; i++) args.push(table(i === 0 ? "T" : "U"));
  for (const p of spec.params) {
    switch (p.type) {
      case "expr":
        args.push({
          tag: "ext",
          kind: "relix-expr",
          v: {
            text:
              spec.word === "sessionize" && p.shape === "operand"
                ? "DURATION 'PT30M'"
                : (exprs[p.shape ?? ""] ?? "a"),
          },
        });
        break;
      case "int":
        args.push({ tag: "int", v: 2 });
        break;
      case "num":
        args.push({ tag: "num", v: 0.5 });
        break;
      case "bool":
        args.push({ tag: "bool", v: false });
        break;
      case "choice":
        args.push({
          tag: "str",
          v: p.default !== undefined ? String(p.default) : (p.choices?.[0] as string),
        });
        break;
      default:
        args.push({
          tag: "str",
          v:
            p.name === "interval"
              ? "5m"
              : p.name === "name" && (spec.word === "fix" || spec.word === "iterate")
                ? "R"
                : "a",
        });
    }
  }
  return args;
}
