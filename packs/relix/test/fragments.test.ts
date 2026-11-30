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
 * Work package R5a: the wrapper templates of the fragment kinds (RELIX.md section 4.2, RQ4; TOOLKIT T34). The templates of
 * every shape, the positions mapped back into the clause, and the real engine (`relix-web`, in node) parsing wrapped
 * samples: the valid ones pass and the invalid ones report the position the template-free text has.
 */
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../src/engine.js";
import type { RelixWeb } from "../engine/relix-web.mjs";
import { checkShape } from "../src/kinds/relix-expr/shape.js";
import { fragmentShapeOf } from "../src/fragments/lookup.js";
import {
  clausePosition,
  fromFragmentAnswer,
  fromScriptError,
  offsetAt,
  positionAt,
} from "../src/fragments/positions.js";
import {
  FRAGMENT_SHAPES,
  FRAGMENT_TEMPLATES,
  isFragmentShape,
  relationRef,
  wrapFragment,
} from "../src/fragments/templates.js";
import type { FragmentShape } from "../src/fragments/templates.js";
import { OPERATORS } from "../src/operators.generated.js";

describe("the templates", () => {
  test("every shape of the operator table has a template, and every template is used by the table or RELIX.md 4.2", () => {
    const used = new Set<string>();
    for (const o of OPERATORS)
      for (const p of o.params) if (p.shape !== undefined) used.add(p.shape);
    for (const s of used) expect(isFragmentShape(s), `shape ${s}`).toBe(true);
    expect([...FRAGMENT_SHAPES]).toEqual(Object.keys(FRAGMENT_TEMPLATES));
    expect(FRAGMENT_SHAPES.length).toBe(14);
  });

  // The statement form, one line per shape: text before the clause, then after it. The clause is `X`.
  const STATEMENT: Readonly<Record<FragmentShape, string>> = {
    cond: "SELECT X\n (R)",
    proj: "PROJECT X\n (R)",
    group: "GROUP X\n (R)",
    sort: "SORT X\n (R)",
    cols: "PROJECT X\n (R)",
    operand: "X",
    rename: "RENAME X\n (R)",
    equations: "SOLVE X\n (R)",
    starts: "SOLVE _y = _x START X\n (R)",
    "window-fn": "WINDOW X\n SORT _k AS _o (R)",
    "agg-call": "ROLLING X\n OVER 1 ROWS SORT _k AS _o (R)",
    frame: "ROLLING SUM(_x) OVER X\n SORT _k AS _o (R)",
    optimize: "OPTIMIZE X\n (R)",
    "inline-table": "_X := csv[\nX\n];",
  };

  test.each(FRAGMENT_SHAPES)("%s: the statement form, and where the clause sits in it", (shape) => {
    const w = wrapFragment(shape, "X");
    expect(w.source).toBe(STATEMENT[shape]);
    expect(w.source.slice(w.start, w.end)).toBe("X");
    expect(w.form).toBe("statement");
    expect(w.shape).toBe(shape);
    // The text after the clause starts on a line of its own, so that a `--` comment cannot swallow it.
    if (shape !== "operand") expect(w.source.slice(w.end, w.end + 1)).toBe("\n");
  });

  test.each(FRAGMENT_SHAPES)("%s: the script form is one statement the session takes", (shape) => {
    const w = wrapFragment(shape, "X", { form: "script", input: "T" });
    expect(w.source.slice(w.start, w.end)).toBe("X");
    if (shape === "inline-table") {
      expect(w.source).toBe(STATEMENT[shape]);
    } else {
      expect(w.source.startsWith("query { ")).toBe(true);
      expect(w.source.endsWith(" };")).toBe(true);
      expect(w.source).toContain("(`T`)");
    }
  });

  test("the operand's script form is a parenthesised projection, on a line of its own after the clause", () => {
    const w = wrapFragment("operand", "a -- c", { form: "script" });
    expect(w.source).toBe("query { PROJECT (a -- c\n) -> _o (R) };");
  });

  test("an inline table is Markdown when its first line starts with a bar, else CSV", () => {
    expect(wrapFragment("inline-table", "| a |\n|---|\n| 1 |").source.startsWith("_X := [\n")).toBe(
      true,
    );
    expect(wrapFragment("inline-table", "  | a |").source.startsWith("_X := [\n")).toBe(true);
    expect(wrapFragment("inline-table", "a,b\n1,2").source.startsWith("_X := csv[\n")).toBe(true);
  });

  test("a relation name is written between backticks, a backtick doubled", () => {
    expect(relationRef("T")).toBe("`T`");
    expect(relationRef("my`rel")).toBe("`my``rel`");
    expect(wrapFragment("cond", "a", { form: "script", input: "order" }).source).toContain(
      "(`order`)",
    );
  });

  test("the start of a clause counts UTF-16 units, so an astral clause ends where its length says", () => {
    const w = wrapFragment("cond", "'😀' = a");
    expect(w.end - w.start).toBe("'😀' = a".length);
    expect(w.source.slice(w.start, w.end)).toBe("'😀' = a");
  });

  test("the shape of a parameter is looked up by (op, param), as `relix:op` or the bare word", () => {
    expect(fragmentShapeOf("relix:select", "cond")).toBe("cond");
    expect(fragmentShapeOf("select", "cond")).toBe("cond");
    expect(fragmentShapeOf("relix:group", "spec")).toBe("group");
    expect(fragmentShapeOf("relix:rolling", "frame")).toBe("frame");
    expect(fragmentShapeOf("relix:top", "per")).toBe("cols");
    expect(fragmentShapeOf("relix:select", "nope")).toBeUndefined();
    expect(fragmentShapeOf("relix:limit", "count")).toBeUndefined();
    expect(fragmentShapeOf("csv:parse", "cond")).toBeUndefined();
    for (const o of OPERATORS) {
      for (const p of o.params) {
        if (p.type === "expr")
          expect(fragmentShapeOf(`relix:${o.word}`, p.name), `${o.word}.${p.name}`).toBe(p.shape);
      }
    }
  });
});

describe("positions", () => {
  test("positionAt counts code points and treats a pair as one", () => {
    expect(positionAt("a😀b", 0)).toEqual({ offset: 0, line: 1, column: 1 });
    expect(positionAt("a😀b", 1)).toEqual({ offset: 1, line: 1, column: 2 });
    expect(positionAt("a😀b", 3)).toEqual({ offset: 3, line: 1, column: 3 });
    expect(positionAt("a😀b", 2)).toEqual({ offset: 1, line: 1, column: 2 });
    expect(positionAt("a\n😀b", 4)).toEqual({ offset: 4, line: 2, column: 2 });
    expect(positionAt("ab", 99)).toEqual({ offset: 2, line: 1, column: 3 });
    expect(positionAt("ab", -3)).toEqual({ offset: 0, line: 1, column: 1 });
  });

  test("offsetAt is the inverse, in code points or UTF-16 units, clamped to the line", () => {
    expect(offsetAt("a😀b", 1, 3)).toBe(3);
    expect(offsetAt("a😀b", 1, 3, "utf16")).toBe(2);
    expect(offsetAt("ab\n😀c", 2, 2)).toBe(5);
    expect(offsetAt("ab\ncd", 1, 99)).toBe(2);
    expect(offsetAt("ab\ncd", 1, 99, "utf16")).toBe(2);
    expect(offsetAt("ab\ncd", 9, 1)).toBe(5);
    for (const text of ["a😀b\n😀😀c", "x"]) {
      for (let i = 0; i <= text.length; i++) {
        const p = positionAt(text, i);
        expect(offsetAt(text, p.line, p.column)).toBe(p.offset);
      }
    }
  });

  test("a position in the wrapper maps into the clause; one in the template is before or after it", () => {
    const w = wrapFragment("cond", "a >\n  😀 = 1", { form: "script", input: "T" });
    // Line 1 of the script is `query { SELECT a >`: the clause starts at the 16th unit.
    expect(clausePosition(w, "a >\n  😀 = 1", 1, 16)).toMatchObject({
      line: 1,
      column: 1,
      region: "inside",
    });
    expect(clausePosition(w, "a >\n  😀 = 1", 1, 3)).toMatchObject({
      line: 1,
      column: 1,
      region: "before",
    });
    // Line 2 of the script is the clause's second line, and its columns are UTF-16 units: `  😀 = 1`, the `=` is unit 6.
    expect(clausePosition(w, "a >\n  😀 = 1", 2, 6)).toMatchObject({
      line: 2,
      column: 5,
      region: "inside",
    });
    expect(clausePosition(w, "a >\n  😀 = 1", 3, 1)).toMatchObject({
      line: 2,
      column: 8,
      region: "after",
    });
  });

  test("the answer of checkFragment is turned into the helper's result, offset to code points", () => {
    const text = "'😀' = = 1";
    expect(fromFragmentAnswer(text, { ok: true })).toEqual({ ok: true });
    expect(
      fromFragmentAnswer(text, {
        ok: false,
        error: { message: "Expected x", line: 1, column: 8, offset: 7 },
      }),
    ).toEqual({ ok: false, message: "Expected x", line: 1, column: 7 });
    expect(fromFragmentAnswer("a", { ok: false, error: { message: "m" } })).toEqual({
      ok: false,
      message: "m",
    });
    expect(fromFragmentAnswer("a", { ok: false, error: { message: "m", offset: -1 } })).toEqual({
      ok: false,
      message: "m",
    });
    expect(fromFragmentAnswer("a", { ok: false })).toEqual({
      ok: false,
      message: "the engine could not read the clause",
    });
  });

  test("a failure of the script form is mapped, and one in the template says the clause is incomplete", () => {
    const text = "a >";
    const w = wrapFragment("cond", text, { form: "script" });
    expect(fromScriptError(w, text, { message: "m", line: 1, column: w.start + 1 })).toEqual({
      ok: false,
      message: "m",
      line: 1,
      column: 1,
    });
    expect(fromScriptError(w, text, { message: "m", line: 2, column: 2 })).toEqual({
      ok: false,
      message: "the clause is incomplete: more was expected at its end",
      line: 1,
      column: 4,
    });
    expect(fromScriptError(w, text, { message: "m", line: 1, column: 2 })).toEqual({
      ok: false,
      message: "m",
    });
    expect(fromScriptError(w, text, { message: "m" })).toEqual({ ok: false, message: "m" });
  });
});

// ---- the real engine ---------------------------------------------------------------------------------------------------

interface Valid {
  readonly shape: FragmentShape;
  readonly text: string;
}
interface Invalid {
  readonly shape: FragmentShape;
  readonly text: string;
  /** Where the engine points, in code points: 1-based. */
  readonly line: number;
  readonly column: number;
}

const VALID: readonly Valid[] = [
  { shape: "cond", text: 'a > 1 AND k = "x"' },
  { shape: "cond", text: 'a IN {1, 2} OR NOT (k LIKE "x%")' },
  { shape: "cond", text: "a >\n  1 -- a comment, with an apostrophe's tail" },
  { shape: "cond", text: "k = '😀'" },
  { shape: "proj", text: "a, b -> c, UCase(k) -> y" },
  { shape: "proj", text: "a + b → s, `k`" },
  { shape: "group", text: "k, SUM(a) → total" },
  { shape: "group", text: "COUNT(*) → n" },
  { shape: "group", text: "ROLLUP(k), SUM(a) → s" },
  { shape: "sort", text: "a DESC NULLS FIRST, b" },
  { shape: "sort", text: "k" },
  { shape: "cols", text: "a, b" },
  { shape: "cols", text: "`a`" },
  { shape: "operand", text: "a + 1" },
  { shape: "operand", text: "UCase(k)" },
  { shape: "rename", text: "(a → z, b → y)" },
  { shape: "rename", text: "T2 (a → z)" },
  { shape: "rename", text: "T2" },
  { shape: "equations", text: "a = b + 1" },
  { shape: "starts", text: "_x = 0" },
  { shape: "window-fn", text: "ROW_NUMBER()" },
  { shape: "window-fn", text: "LAG(a, 1)" },
  { shape: "agg-call", text: "SUM(a)" },
  { shape: "agg-call", text: "AVG(a)" },
  { shape: "frame", text: "3 ROWS" },
  { shape: "frame", text: "ALL ROWS" },
  { shape: "frame", text: "PARTITION" },
  { shape: "optimize", text: "MAXIMIZE SUM(a) SUBJECT TO SUM(b) <= 10" },
  { shape: "inline-table", text: "| a | b |\n|---|---|\n| 1 | 2 |" },
  { shape: "inline-table", text: "a,b\n1,2" },
];

// Each is refused at the position given, in code points, whichever way it is reached.
const INVALID: readonly Invalid[] = [
  { shape: "cond", text: "a >", line: 1, column: 4 },
  { shape: "cond", text: "a > > 1", line: 1, column: 5 },
  { shape: "cond", text: "a >\n  = 1", line: 2, column: 3 },
  { shape: "cond", text: "'😀' = = 1", line: 1, column: 7 },
  { shape: "cond", text: "😀 = 1", line: 1, column: 1 },
  { shape: "cond", text: "k = '😀' AND AND", line: 1, column: 16 },
  { shape: "proj", text: "a, , b", line: 1, column: 4 },
  { shape: "proj", text: "a ->", line: 1, column: 5 },
  { shape: "group", text: "k, SUM(a) →", line: 1, column: 12 },
  { shape: "sort", text: "a DESC DESC", line: 1, column: 8 },
  { shape: "operand", text: "1 +", line: 1, column: 4 },
  { shape: "operand", text: "a, b", line: 1, column: 2 },
  { shape: "operand", text: "a +\n  *", line: 2, column: 3 },
  { shape: "rename", text: "(a → )", line: 1, column: 1 },
  { shape: "equations", text: "a = ", line: 1, column: 5 },
  { shape: "window-fn", text: "LAG(a,)", line: 1, column: 7 },
  { shape: "agg-call", text: "SUM()", line: 1, column: 5 },
  { shape: "frame", text: "ROWS 3", line: 1, column: 7 },
  { shape: "optimize", text: "MAXIMIZE", line: 1, column: 9 },
];

const COLUMNS = ["a", "b", "k", "x", "_x", "_y", "_k", "_o"] as const;

describe("the engine parses the wrapped samples", () => {
  let engine: RelixWeb;
  let session: number;

  beforeAll(async () => {
    engine = await loadEngine();
    session = (JSON.parse(engine.open()) as { session: number }).session;
    const registered = JSON.parse(
      engine.registerTable(session, "R", {
        columns: COLUMNS.map((name) => ({ name, type: name === "k" ? "STRING" : "NUMBER" })),
        rows: [[1, 2, "x", 4, 5, 6, 7, 8]],
      }),
    ) as { ok: boolean };
    expect(registered.ok).toBe(true);
  }, 120_000);
  afterAll(() => resetEngineForTests());

  const fragment = (shape: string, text: string) =>
    JSON.parse(engine.checkFragment(shape, text)) as {
      ok: boolean;
      error?: { message: string; line?: number; column?: number; offset?: number; kind?: string };
    };

  /** The failure of `schema` on the script form, or null when the engine read the script (an analysis error is not one). */
  const scriptParse = (shape: FragmentShape, text: string) => {
    const w = wrapFragment(shape, text, { form: "script", input: "R" });
    const r = JSON.parse(engine.schema(session, w.source)) as {
      ok: boolean;
      error?: { kind: string; message: string; line?: number; column?: number };
    };
    return { w, r, parse: !r.ok && r.error?.kind === "parse" ? r.error : null };
  };

  test.each(VALID.map((v) => [v.shape, v.text] as const))(
    "%s: %j is valid, tier 1 and the engine agree",
    (shape, text) => {
      expect(checkShape(text)).toEqual({ ok: true });
      expect(fragment(shape, text)).toEqual({ ok: true, shape });
      expect(fromFragmentAnswer(text, fragment(shape, text))).toEqual({ ok: true });
      // The script form reads too (a column the sample names but R lacks is an analysis error, not a parse error).
      expect(scriptParse(shape, text).parse).toBeNull();
    },
  );

  test.each(INVALID.map((v) => [v.shape, v.text, v] as const))(
    "%s: %j is refused at the mapped position, by the fragment check and by the script form",
    (shape, text, want) => {
      expect(checkShape(text)).toEqual({ ok: true });
      const answer = fragment(shape, text);
      expect(answer.ok).toBe(false);
      const result = fromFragmentAnswer(text, answer);
      expect(result).toMatchObject({ ok: false, line: want.line, column: want.column });

      const { w, parse } = scriptParse(shape, text);
      expect(parse, "the script form is a parse error too").not.toBeNull();
      const mapped = fromScriptError(w, text, parse ?? {});
      expect(mapped).toMatchObject({ ok: false, line: want.line, column: want.column });
    },
  );

  test("a clause that closes its template early is refused by the fragment check, and tier 1 cannot see it", () => {
    const text = "a > 1 (R) UNION R";
    expect(checkShape(text)).toEqual({ ok: true });
    const a = fragment("cond", text);
    expect(a.ok).toBe(false);
    expect(a.error?.message).toMatch(/not one condition/);
    // A clause that is unbalanced is tier 1's.
    expect(checkShape("a > 1 (R) }; query { (R")).toMatchObject({ ok: false });
    expect(checkShape("a > 1 (R)\n};")).toMatchObject({ ok: false });
  });

  test("tier 1 refuses what the engine would refuse for a separator or an open comment, at the same place", () => {
    for (const [shape, text] of [
      ["cond", "a > 1; query"],
      ["cond", "a > 1 /* x"],
      ["proj", "a, 'b"],
      ["proj", "a, `b"],
      ["cond", "(a > 1"],
    ] as const) {
      const tier1 = checkShape(text);
      expect(tier1.ok, text).toBe(false);
      expect(fragment(shape, text).ok, text).toBe(false);
    }
    // And where the two point at the same character: the separator.
    const r = checkShape("a > 1; query");
    const e = fromFragmentAnswer("a > 1; query", fragment("cond", "a > 1; query"));
    expect(r).toMatchObject({ line: 1, column: 6 });
    expect(e).toMatchObject({ line: 1, column: 6 });
  });

  test("tier 1 never refuses a sample the engine accepts", () => {
    for (const v of VALID) expect(checkShape(v.text).ok, v.text).toBe(true);
    for (const text of [
      "a > 1 -- it's",
      "a > 1 /* ) */",
      "k = 'a''b'",
      'k = "a""b"',
      "k = 'a\\'b'",
      "`a``b` > 1",
      "k = '; ('",
      "k = 'a\nb'",
    ]) {
      expect(checkShape(text).ok, text).toBe(true);
      expect(fragment("cond", text).error?.message ?? "", text).not.toMatch(
        /Unterminated|Unexpected character/,
      );
    }
  });

  test("a column list holds bare names: the engine says so, with no position", () => {
    const a = fragment("cols", "a + 1");
    expect(a.ok).toBe(false);
    expect(a.error?.message).toBe("every item of a column list must be a column name");
    expect(fromFragmentAnswer("a + 1", a)).toEqual({
      ok: false,
      message: "every item of a column list must be a column name",
    });
    expect(FRAGMENT_TEMPLATES.cols.extra).toBe("bare-names");
  });

  test("an unknown shape is the engine's error", () => {
    expect(fragment("nope", "a").ok).toBe(false);
  });

  test("an analysis error in the script form is mapped into the clause too", () => {
    const text = "a >\n  nope";
    const { w, r } = scriptParse("cond", text);
    expect(r.ok).toBe(false);
    expect(r.error?.kind).toBe("analysis");
    const mapped = fromScriptError(w, text, r.error ?? {});
    expect(mapped.ok).toBe(false);
    if (!mapped.ok) expect(mapped.line === undefined || mapped.line >= 1).toBe(true);
  });
});
