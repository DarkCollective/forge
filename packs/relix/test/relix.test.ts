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
 * Work package R3: the kinds `relation` and `relix-expr` (X1's conformance), the printer against the engine, the
 * primitives, and the vectors of RELIX.md section 12.3 for every source and terminal, run through the real pack loader and
 * baker core in node.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ForgeError, ext, extText, getExtKind, kindConformance } from "@forge/lang";
import { createPackLoader } from "@forge/packs";
import type { PackManifest } from "@forge/packs";
import type { WorkerPackEntry } from "@forge/packs";
import { assembleRuntime, buildCatalogue } from "@forge/ops";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore, runOpVectors } from "@forge/worker";
import type { OpTestVector } from "@forge/worker";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine } from "../src/engine.js";
import { relationKind } from "../src/kinds/relation/kind.js";
import { LEAF_OPS, MAX_NODES, makeNode } from "../src/kinds/relation/node.js";
import type { RelationNode } from "../src/kinds/relation/node.js";
import { ident, planScript, printers, toExpression } from "../src/kinds/relation/print.js";
import { relixExprKind } from "../src/kinds/relix-expr/kind.js";
import { MAX_EXPR_CHARS, checkShape } from "../src/kinds/relix-expr/shape.js";
import { OPERATORS } from "../src/operators.generated.js";
import type { OperatorSpec } from "../src/operators.generated.js";
import { buildNode } from "../src/prims/relix.js";
import { fromEngineResult, plainDecimal } from "../src/session.js";
import page from "../src/page.js";

const root = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
const manifest = JSON.parse(readFileSync(`${root}/manifest.json`, "utf8")) as PackManifest;
const coreRoot = fileURLToPath(new URL("../../../packages/ops", import.meta.url));

const entry: WorkerPackEntry = {
  requires: [],
  vocabularies: ["relix"],
  kinds: ["relation", "relix-expr"],
  effects: [],
  conversions: manifest.conversions ?? [],
  load: () => import("../src/worker.js"),
};

const fakeTable = { rows: 2, size: 120, columns: [{ name: "a", type: "int" }] };
const leaf = (name = "T", table: object = fakeTable): RelationNode =>
  makeNode({ op: "table", params: { name }, table: table as never, tableBytes: 120 });
const rel = (v: RelationNode) => ({ tag: "ext", kind: "relation", v });
const exprArg = (text: string) => ({ tag: "ext", kind: "relix-expr", v: { text } });

describe("X1 conformance of the kinds", () => {
  test("relix-expr", () => {
    expect(
      kindConformance(relixExprKind, {
        small: { text: "age > 18" },
        large: { text: "x".repeat(3000) },
        other: { text: "age > 19" },
        minBytes: (p) => 2 * p.text.length,
        text: "age > 18",
      }),
    ).toEqual([]);
  });

  test("relation", () => {
    const small = leaf();
    let big: RelationNode = leaf("Big", { rows: 1000, size: 90_000, columns: [] });
    for (let i = 0; i < 40; i++) {
      big = buildNode("select", [rel(big), exprArg(`a > ${i}`)]);
    }
    const other = buildNode("distinct", [rel(small)]);
    expect(
      kindConformance(relationKind, {
        small,
        large: big,
        other,
        // the leaf tables are held by the node's total
        minBytes: (p) => p.tableBytes,
        text: "SELECT a > 1 (T)",
      }),
    ).toEqual([]);
  });

  test("a relation is an ext value with a text form, and both kinds are registered by the primitives module", () => {
    expect(ext("relation", leaf()).tag).toBe("ext");
    expect(extText("relation", leaf())).toBe("T");
    expect(getExtKind("relation")).toBe(relationKind);
    expect(getExtKind("relix-expr")).toBe(relixExprKind);
  });
});

describe("relix-expr: the tier-1 shape check", () => {
  test("accepts a clause with balanced quotes and brackets", () => {
    for (const t of [
      "age > 18",
      "name = 'O''Brien'",
      "f(a, [b], {c})",
      '`odd name` = "x"',
      "'it\\'s'",
    ]) {
      expect(checkShape(t), t).toEqual({ ok: true });
    }
  });

  test("refuses empty, NUL, overlong, unbalanced and mismatched text, with the position", () => {
    expect(checkShape("  ")).toMatchObject({ ok: false, offset: 0 });
    expect(checkShape("a\u0000b")).toMatchObject({ ok: false, offset: 1 });
    expect(checkShape("x".repeat(MAX_EXPR_CHARS + 1))).toMatchObject({ ok: false });
    expect(checkShape("x".repeat(MAX_EXPR_CHARS))).toEqual({ ok: true });
    expect(checkShape("f(a")).toMatchObject({ ok: false, offset: 1, line: 1, column: 2 });
    expect(checkShape("a)")).toMatchObject({ ok: false, offset: 1 });
    expect(checkShape("(a]")).toMatchObject({ ok: false, offset: 2 });
    expect(checkShape("a = 'x")).toMatchObject({ ok: false, offset: 4 });
    expect(checkShape("a\nb = (")).toMatchObject({ ok: false, line: 2, column: 5 });
  });

  test("fromText is the same check and gives E_COERCE with the offset", () => {
    expect(relixExprKind.fromText?.("a > 1")).toEqual({ text: "a > 1" });
    let error: unknown;
    try {
      relixExprKind.fromText?.("f(a");
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ForgeError);
    expect((error as ForgeError).code).toBe("E_COERCE");
    expect((error as ForgeError).detail["offset"]).toBe(1);
  });
});

describe("the relation tree", () => {
  test("equality is structural, tables compare by identity, and ids do not matter", () => {
    const a = buildNode("select", [rel(leaf()), exprArg("a > 1")]);
    const sameTable = fakeTable;
    const b = buildNode("select", [rel(leaf("T", sameTable)), exprArg("a > 1")]);
    expect(relationKind.equals(a, b)).toBe(true);
    expect(relationKind.equals(a, buildNode("select", [rel(leaf()), exprArg("a > 1")]))).toBe(true);
    expect(relationKind.equals(a, buildNode("select", [rel(leaf()), exprArg("a > 2")]))).toBe(
      false,
    );
    expect(
      relationKind.equals(
        a,
        buildNode("select", [rel(leaf("T", { ...fakeTable })), exprArg("a > 1")]),
      ),
    ).toBe(false);
  });

  test("sizeOf follows RELIX.md section 2.2 and counts a table once for each leaf", () => {
    const l = leaf();
    const one = buildNode("select", [rel(l), exprArg("a > 1")]);
    expect(relationKind.sizeOf(one)).toBe(16 + 2 * one.chars + 48 * 2 + 120);
    const two = buildNode("cross", [rel(l), rel(l)]);
    expect(two.tableBytes).toBe(240);
    expect(relationKind.sizeOf(two)).toBeGreaterThan(relationKind.sizeOf(l));
  });

  test("more than 4096 nodes is E_LIMIT_VALUE", () => {
    let n = leaf();
    expect(() => {
      for (let i = 0; i <= MAX_NODES; i++) n = buildNode("distinct", [rel(n)]);
    }).toThrow(expect.objectContaining({ code: "E_LIMIT_VALUE" }));
  });

  test("two different tables with one name are E_PARAM_INVALID at the join", () => {
    const a = leaf("T", { ...fakeTable });
    const b = leaf("T", { ...fakeTable });
    expect(() => buildNode("cross", [rel(a), rel(b)])).toThrow(
      expect.objectContaining({ code: "E_PARAM_INVALID" }),
    );
    expect(() => buildNode("cross", [rel(a), rel(a)])).not.toThrow();
  });

  test("optimize and cover exact are refused at build, and a recur that no fix binds is refused", () => {
    expect(() => buildNode("optimize", [rel(leaf()), exprArg("MAXIMIZE a")])).toThrow(
      expect.objectContaining({ code: "E_USER" }),
    );
    expect(() =>
      buildNode(
        "cover",
        [rel(leaf()), 2, true].map((x, i) =>
          i === 0 ? rel(leaf()) : i === 1 ? { tag: "int", v: 2 } : { tag: "bool", v: true },
        ),
      ),
    ).toThrow(expect.objectContaining({ code: "E_PARAM_INVALID" }));
    const recur = makeNode({ op: "recur", params: { name: "R" } });
    expect(recur.recurs).toEqual(["R"]);
    const fix = buildNode("fix", [rel(leaf()), rel(recur), { tag: "str", v: "R" }]);
    expect(fix.recurs).toEqual([]);
    expect(() => buildNode("fix", [rel(leaf()), rel(recur), { tag: "str", v: "Other" }])).toThrow(
      expect.objectContaining({ code: "E_PARAM_INVALID" }),
    );
  });

  test("a node that is in the tree twice prints once, as a view", () => {
    const shared = buildNode("select", [rel(leaf()), exprArg("a > 1")]);
    const both = buildNode("union", [rel(shared), rel(shared)]);
    const plan = planScript(both);
    expect(plan.declarations).toEqual(["V1 := { SELECT a > 1 (T) };"]);
    expect(plan.script).toBe("V1 := { SELECT a > 1 (T) };\nquery { V1 UNION V1 };");
    expect(toExpression(both)).toBe("(SELECT a > 1 (T)) UNION (SELECT a > 1 (T))");
  });

  test("names that are keywords or not identifiers are delimited", () => {
    expect(ident("Orders")).toBe("Orders");
    expect(ident("select")).toBe("`select`");
    expect(ident("my table")).toBe("`my table`");
    expect(ident("a`b")).toBe("`a``b`");
  });
});

/** A sample argument list for an operator row: valid syntax, no claim that it makes sense. */
function sample(op: OperatorSpec): { tag: string; kind?: string; v: unknown }[] {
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
  const kids = op.arity === "unary" ? 1 : 2;
  const args: { tag: string; kind?: string; v: unknown }[] = [];
  for (let i = 0; i < kids; i++) args.push(rel(leaf(i === 0 ? "T" : "U")));
  for (const p of op.params) {
    switch (p.type) {
      case "expr":
        args.push(
          exprArg(
            op.word === "sessionize" && p.shape === "operand"
              ? "DURATION 'PT30M'"
              : op.word === "window" && p.shape === "frame"
                ? ""
                : (exprs[p.shape ?? ""] ?? "a"),
          ),
        );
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
              : p.name === "name" && op.word === "fix"
                ? "R"
                : p.name === "name" && op.word === "iterate"
                  ? "R"
                  : "a",
        });
    }
  }
  return args;
}

describe("the printer against the engine", () => {
  test("every row of the operator table has a writer, and no writer has no row", () => {
    expect(Object.keys(printers).sort()).toEqual(OPERATORS.map((o) => o.word).sort());
    expect(LEAF_OPS).toHaveLength(8);
  });

  const available = OPERATORS.filter((o) => o.browser !== "no");
  test.each(available.map((o) => [o.word, o] as const))(
    "%s prints text that the engine reads back",
    async (_word, op) => {
      const engine = await loadEngine();
      const node = buildNode(op.word, sample(op));
      const text = toExpression(node);
      const r = JSON.parse(engine.print(text, { mode: "expression" })) as {
        ok: boolean;
        error?: { message: string };
      };
      expect(r.error?.message ?? "", text).toBe("");
      expect(r.ok, text).toBe(true);
    },
    30_000,
  );

  test("optimize is the one row the browser does not have", () => {
    expect(OPERATORS.filter((o) => o.browser === "no").map((o) => o.word)).toEqual(["optimize"]);
  });
});

describe("the engine's results as tables", () => {
  const textOf = (t: unknown): string => getExtKind("table")?.toText(t, Infinity) ?? "";

  beforeAll(async () => {
    await loadEngine();
    // the table kind registers when its vocabulary loads
    const loader = createPackLoader({
      core: createNodeProvider(coreRoot),
      packs: { relix: entry },
    });
    await loader.loadBundle("all", ["relix"]);
  });

  test("plain decimals", () => {
    expect(plainDecimal("1.50")).toBe("1.5");
    expect(plainDecimal("-0.0")).toBe("0");
    expect(plainDecimal("1E+3")).toBe("1000");
    expect(plainDecimal("12")).toBe("12");
    expect(plainDecimal("0.000")).toBe("0");
  });

  test("numbers: int, num, or exact text; nulls stay null", () => {
    const t = fromEngineResult(
      [
        { name: "i", type: "NUMBER" },
        { name: "big", type: "NUMBER" },
        { name: "d", type: "NUMBER" },
        { name: "long", type: "NUMBER" },
      ],
      [
        ["1", "9007199254740993", "0.5", "0.3333333333333333333333333333333333"],
        [null, "3", null, null],
      ],
    );
    expect(JSON.parse(textOf(t))).toEqual({
      columns: [
        { name: "i", type: "int" },
        { name: "big", type: "int" },
        { name: "d", type: "num" },
        { name: "long", type: "str", origin: "NUMBER" },
      ],
      rows: [
        [1, "9007199254740993", 0.5, "0.3333333333333333333333333333333333"],
        [null, 3, null, null],
      ],
    });
  });

  test("every type: booleans, text, temporal text, structs, arrays and tagged ANY cells", () => {
    const t = fromEngineResult(
      [
        { name: "b", type: "BOOLEAN" },
        { name: "s", type: "STRING" },
        { name: "d", type: "DATE" },
        { name: "du", type: "DURATION" },
        { name: "st", type: "STRUCT" },
        { name: "ar", type: "ARRAY" },
        { name: "any1", type: "ANY" },
        { name: "any2", type: "ANY" },
      ],
      [
        [
          true,
          "x",
          "2026-01-02",
          "P1Y",
          { a: 1 },
          [1, 2],
          { k: "NUMBER", v: "3.25" },
          { k: "NUMBER", v: "1" },
        ],
        [null, "", null, null, null, null, null, { k: "STRING", v: "z" }],
      ],
    );
    expect(JSON.parse(textOf(t))).toEqual({
      columns: [
        { name: "b", type: "bool" },
        { name: "s", type: "str" },
        { name: "d", type: "str", origin: "DATE" },
        { name: "du", type: "str", origin: "DURATION" },
        { name: "st", type: "json", origin: "STRUCT" },
        { name: "ar", type: "json", origin: "ARRAY" },
        { name: "any1", type: "num" },
        { name: "any2", type: "json", origin: "ANY" },
      ],
      rows: [
        [true, "x", "2026-01-02", "P1Y", '{"a":1}', "[1,2]", 3.25, "1"],
        [null, "", null, null, null, null, null, '"z"'],
      ],
    });
  });
});

describe("the page entry", () => {
  test("the helper checks with the worker's module, and the viewer is for relation", () => {
    const helper = page.helpers["relix-expr"]?.();
    expect(helper?.check("a > 1", { op: "relix:select", param: "cond" })).toEqual({ ok: true });
    expect(helper?.check("f(", { op: "relix:select", param: "cond" })).toMatchObject({
      ok: false,
      line: 1,
      column: 2,
    });
    expect(page.viewers["relation"]?.().kind).toBe("relation");
    expect(relationKind.view?.(leaf(), { maxRows: 5 })).toEqual({
      text: "T",
      nodes: 1,
      tables: [{ name: "T", rows: 2, columns: ["a"] }],
    });
  });
});

describe("the vectors of RELIX.md section 12.3", () => {
  let baker: Awaited<ReturnType<typeof createBakerCore>>;
  afterAll(async () => baker?.dispose());

  test("every vector passes, and every source and terminal has vectors", async () => {
    const loader = createPackLoader({
      core: createNodeProvider(coreRoot),
      packs: { relix: entry },
    });
    const bundle = await loader.loadBundle("all", ["relix"]);
    const catalogue = buildCatalogue(assembleRuntime(bundle), {
      onlyVocabs: ["relix"],
      warn: () => undefined,
    });
    baker = createBakerCore({ packLoader: loader });
    await baker.init({ packs: ["relix"] });
    const vectors = JSON.parse(
      readFileSync(`${root}/vocab/relix.test.json`, "utf8"),
    ) as OpTestVector[];
    const report = await runOpVectors({ baker, catalogue, files: { "relix.test.json": vectors } });
    expect(report.failures).toEqual([]);
    expect(report.passed).toBe(report.total);

    const hand = [
      "input",
      "from",
      "inline",
      "generate",
      "unit",
      "empty",
      "run",
      "explain",
      "optimized",
      "schema",
      ">text",
      "parse",
    ];
    const counts = new Map<string, number>();
    for (const v of vectors) counts.set(v.op, (counts.get(v.op) ?? 0) + 1);
    for (const w of hand) expect(counts.get(`relix:${w}`) ?? 0, w).toBeGreaterThanOrEqual(1);
    // `recur` is valid only in a step slot (the recipe validator reports it anywhere else), so no vector can start from it.
    const operatorWords = new Set(OPERATORS.map((o) => `relix:${o.word}`));
    expect(report.uncovered.filter((q) => !operatorWords.has(q))).toEqual(["relix:recur"]);
    expect(vectors.every((v) => v.op.startsWith("relix:"))).toBe(true);
    expect(vectors.some((v) => "error" in v.expect)).toBe(true);
  }, 120_000);
});
