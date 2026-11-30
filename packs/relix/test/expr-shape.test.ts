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
 * Work package R5a: the tier-1 shape check of `relix-expr` (RELIX.md section 2.3; UI-TOOLKIT.md section 3). Every class of
 * error with its position, positions in code points over astral characters and newlines, the engine lexer's rules for
 * quotes and comments, the module's isolation (`parser-imports`, T20) and the helper the page builds on it.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { MAX_EXPR_CHARS, checkShape } from "../src/kinds/relix-expr/shape.js";
import page from "../src/page.js";

const bad = (text: string) => {
  const r = checkShape(text);
  if (r.ok) throw new Error(`expected a failure for ${JSON.stringify(text)}`);
  return r;
};

describe("the tier-1 shape check: valid clauses", () => {
  test.each([
    "age > 18",
    "name = 'O''Brien'",
    "f(a, [b], {c})",
    '`odd name` = "x"',
    "'it\\'s'",
    "a IN {1, 2}",
    "'(' = a",
    '")" = a',
    "`a``(` = 1",
    "a > 1 -- it's a comment",
    "a > 1 /* it's ( a comment */",
    "a /* x */ > 1",
    "'-- not a comment' = a",
    "'; not a separator' = a",
    "a >\n  1\n  AND b < 2",
    "'multi\nline string' = a",
    "'😀' = a",
    "a > 1 -- ünïcode ; ( '",
    "x".repeat(MAX_EXPR_CHARS),
    "😀".repeat(MAX_EXPR_CHARS),
  ])("%j", (t) => {
    expect(checkShape(t)).toEqual({ ok: true });
  });
});

describe("the tier-1 shape check: each class of error and its position", () => {
  test("empty, whitespace and comment-only text point at the start", () => {
    expect(bad("")).toMatchObject({
      message: "an expression is empty",
      line: 1,
      column: 1,
      offset: 0,
    });
    expect(bad(" \n\t ")).toMatchObject({ message: "an expression is empty", line: 1, column: 1 });
    expect(bad("-- nothing")).toMatchObject({
      message: "an expression is only a comment",
      line: 1,
      column: 1,
    });
    expect(bad("/* x */\n")).toMatchObject({ message: "an expression is only a comment" });
  });

  test("a NUL is found wherever it is, in a string too", () => {
    expect(bad("a\u0000b")).toMatchObject({ offset: 1, line: 1, column: 2 });
    expect(bad("'a\u0000'")).toMatchObject({ offset: 2, column: 3 });
    expect(bad("-- a\u0000")).toMatchObject({ offset: 4 });
  });

  test("a clause longer than the limit points at its first excess code point", () => {
    expect(bad("x".repeat(MAX_EXPR_CHARS + 1))).toMatchObject({
      offset: MAX_EXPR_CHARS,
      line: 1,
      column: MAX_EXPR_CHARS + 1,
      message: `an expression is at most ${MAX_EXPR_CHARS} characters long`,
    });
    // Astral characters are two units and one code point each.
    expect(bad("😀".repeat(MAX_EXPR_CHARS + 1))).toMatchObject({
      offset: 2 * MAX_EXPR_CHARS,
      column: MAX_EXPR_CHARS + 1,
    });
    expect(bad(`${"y\n".repeat(MAX_EXPR_CHARS / 2)}zz`)).toMatchObject({
      line: MAX_EXPR_CHARS / 2 + 1,
      column: 1,
    });
  });

  test("a statement separator outside strings, names and comments", () => {
    expect(bad("a > 1; query")).toMatchObject({ offset: 5, column: 6 });
    expect(bad("a > 1;")).toMatchObject({ offset: 5 });
    expect(bad("a > 1\n;")).toMatchObject({ line: 2, column: 1 });
  });

  test("a closing bracket with nothing to close, or the wrong opener", () => {
    expect(bad("a)")).toMatchObject({ offset: 1, message: "')' closes nothing" });
    expect(bad("}")).toMatchObject({ offset: 0, message: "'}' closes nothing" });
    const r = bad("f(a,\n  [b)");
    expect(r).toMatchObject({ line: 2, column: 5 });
    expect(r.message).toBe("')' does not match the '[' opened at line 2, column 3");
    expect(bad("(a]")).toMatchObject({ offset: 2 });
  });

  test("an unclosed bracket points at the opener, the innermost last", () => {
    expect(bad("f(a")).toMatchObject({
      offset: 1,
      line: 1,
      column: 2,
      message: "'(' is not closed",
    });
    expect(bad("a\nb = (")).toMatchObject({ line: 2, column: 5 });
    expect(bad("(a, [b")).toMatchObject({ offset: 4, message: "'[' is not closed" });
  });

  test("an unclosed string points at its opening quote", () => {
    expect(bad("a = 'x")).toMatchObject({ offset: 4, column: 5, message: "a ' is not closed" });
    expect(bad('a = "x\\"')).toMatchObject({ offset: 4, message: 'a " is not closed' });
    expect(bad("a = 'x''")).toMatchObject({ offset: 4 });
    expect(bad("x\n'abc\ndef")).toMatchObject({ line: 2, column: 1 });
  });

  test("a delimited name ends on its own line", () => {
    expect(bad("`a\nb`")).toMatchObject({ offset: 0, line: 1, column: 1 });
    expect(bad("x = `abc")).toMatchObject({ offset: 4, message: "a ` is not closed" });
    // A backslash is not an escape in a delimited name.
    expect(checkShape("`a\\`")).toEqual({ ok: true });
    expect(checkShape("`a\\` = 1")).toEqual({ ok: true });
  });

  test("an unclosed block comment points at its opener", () => {
    expect(bad("a > 1 /* x")).toMatchObject({
      offset: 6,
      column: 7,
      message: "a /* comment is not closed",
    });
    expect(bad("a\n/* x\ny")).toMatchObject({ line: 2, column: 1 });
  });

  test("a quote or bracket inside a comment or string is not read", () => {
    expect(checkShape("a > 1 -- )")).toEqual({ ok: true });
    expect(checkShape("a > 1 -- '\nb < 2")).toEqual({ ok: true });
    expect(bad("a > 1 -- '\nb < 2 )")).toMatchObject({ line: 2, column: 7 });
    expect(bad("/* ) */ )")).toMatchObject({ column: 9 });
    expect(checkShape("'-- (' = a")).toEqual({ ok: true });
    expect(bad("'a' -- x\n'b")).toMatchObject({ line: 2, column: 1 });
  });
});

describe("the tier-1 shape check: positions count code points", () => {
  test("an astral character before the error is one column, two offset units", () => {
    const r = bad("'😀' = ('x'");
    expect(r).toMatchObject({ offset: 7, line: 1, column: 7 });
    expect(r.message).toBe("'(' is not closed");
    expect(bad("😀😀 )")).toMatchObject({ offset: 5, column: 4 });
  });

  test("a line feed ends a line; the column restarts at 1", () => {
    expect(bad("😀\n😀 )")).toMatchObject({ line: 2, column: 3 });
    expect(bad("a\r\n(")).toMatchObject({ line: 2, column: 1 });
    expect(bad("a\n\n\n 😀(")).toMatchObject({ line: 4, column: 3 });
  });

  test("a backslash escape takes an astral character or a line feed whole", () => {
    expect(checkShape("'\\😀' = a")).toEqual({ ok: true });
    expect(checkShape("'a\\\nb' = a")).toEqual({ ok: true });
    expect(bad("'\\😀' = (")).toMatchObject({ offset: 8, column: 8 });
    expect(bad("'a\\\nb' = (")).toMatchObject({ line: 2, column: 6 });
    expect(bad("'\\\n\\😀\\\n' )")).toMatchObject({ line: 3, column: 3 });
  });

  test("a doubled quote is one quote", () => {
    expect(checkShape("'a''b' = 1")).toEqual({ ok: true });
    expect(bad("'a''b = 1")).toMatchObject({ offset: 0 });
    expect(bad("'a''b' = (")).toMatchObject({ column: 10 });
  });
});

describe("the tier-1 shape check: where it lives", () => {
  const dir = fileURLToPath(new URL("../src/kinds/relix-expr/", import.meta.url));

  test("shape.ts imports nothing (parser-imports, T20)", () => {
    const src = readFileSync(`${dir}shape.ts`, "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(|\bimport\(/);
  });

  test("it is fast: a long clause is one pass", () => {
    const text = "(a + b) * f('x', [1, 2], {3}) ".repeat(130);
    expect(text.length).toBeLessThanOrEqual(MAX_EXPR_CHARS);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) checkShape(text);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe("the helper the page builds on it", () => {
  const helper = page.helpers["relix-expr"]?.();
  const ctx = { op: "relix:select", param: "cond" };

  test("check returns the contract's shape, and nothing else, for a failure", () => {
    expect(helper?.check("a > 1", ctx)).toEqual({ ok: true });
    expect(helper?.check("😀 ( ", ctx)).toEqual({
      ok: false,
      message: "'(' is not closed",
      line: 1,
      column: 3,
    });
    expect(helper?.check("", ctx)).toEqual({
      ok: false,
      message: "an expression is empty",
      line: 1,
      column: 1,
    });
  });

  test("tidy cuts the whitespace at the ends", () => {
    expect(helper?.tidy?.("  a > 1 \n", ctx)).toBe("a > 1");
  });
});
