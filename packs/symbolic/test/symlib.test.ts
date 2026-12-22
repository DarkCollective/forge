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
 * The `symlib` kind (text grammar with offsets, canonical text, hash, equality, merge, limits at their edges) and its words
 * (`symlib:parse`, `merge`, `base`, `hash`, `sections`, `rules`, `match`, `rewrite-down`, `rewrite-up`, `rewrite`) over the
 * real loader.
 */
import { ForgeError, kindConformance } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import {
  MAX_ENTRIES,
  MAX_LINE,
  MAX_PATTERN_VARS,
  MAX_SECTIONS,
  MAX_TEXT,
} from "../src/kernel/types.js";
import { baseLibrary } from "../src/kinds/symlib/base.js";
import { symlibKind } from "../src/kinds/symlib/kind.js";
import { mergeSymlib } from "../src/kinds/symlib/merge.js";
import { parseSymlib } from "../src/kinds/symlib/parse.js";
import { loadRuntime, makeRunner } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let r: Runner;
beforeAll(async () => {
  await loadRuntime();
  r = await makeRunner();
});

const fail = (f: () => unknown): ForgeError => {
  try {
    f();
  } catch (e) {
    if (e instanceof ForgeError) return e;
    throw e;
  }
  throw new Error("expected an error");
};
const text = (s: string): string => parseSymlib(s).text;

describe("the text form", () => {
  test("canonical text: sections sorted by name, entries in order, expressions as the sym printer writes them", () => {
    const lib = parseSymlib(`
      # a comment
      [simplify]
      sin( ?u )^2 + cos(?u)^2   ->  1     # trailing comment
      ?a*?x + ?a*?y -> ?a*(?x+?y) if num?(?a)
      [d]
      sinc(?u) -> (?u*cos(?u) - sin(?u))/?u^2
      [fn]
      fn sinc(?u) = sin(?u)/?u
    `);
    expect(lib.text).toBe(
      [
        "[d]",
        "sinc(?u) -> (?u^2)^-1*(-sin(?u)+?u*cos(?u))",
        "[fn]",
        "fn sinc(?u) = ?u^-1*sin(?u)",
        "[simplify]",
        "cos(?u)^2+sin(?u)^2 -> 1",
        "?a*?x+?a*?y -> ?a*(?x+?y) if num?(?a)",
      ].join("\n"),
    );
    expect(lib.entries).toBe(4);
    expect(lib.sections.map((s) => s.name)).toEqual(["d", "fn", "simplify"]);
  });

  test("the text reads back to an equal library with the same hash", () => {
    const lib = parseSymlib(
      "[r]\nf(?a,?b) -> g(?b,?a) if not (num?(?a) or const?(?b)) and lt(?a, 3) or free(?a, ?b)\n?x -> ?x\n[fn]\nfn h(?p, ?q) = ?p+?q^2",
    );
    const back = symlibKind.fromText?.(lib.text) as typeof lib;
    expect(symlibKind.equals(lib, back)).toBe(true);
    expect(back.hash).toBe(lib.hash);
    expect(back.text).toBe(lib.text);
  });

  test("spaces, comments, blank lines, line endings, section order and header repeats do not change the library", () => {
    const a = parseSymlib("[b]\nx -> y\n[a]\nz -> w\n");
    const b = parseSymlib("# top\r\n\r\n[a]\r\n  z->w  # c\r\n[b]\r\nx   ->   y\r\n");
    const c = parseSymlib("[a]\nz -> w\n[b]\nx -> y\n[b]\n");
    expect(b.text).toBe(a.text);
    expect(c.text).toBe(a.text);
    expect(a.hash).toBe(b.hash);
    expect(symlibKind.equals(a, b)).toBe(true);
    // a section header may stand twice, the entries are appended in order
    expect(text("[a]\nx -> 1\n[b]\ny -> 2\n[a]\nz -> 3")).toBe("[a]\nx -> 1\nz -> 3\n[b]\ny -> 2");
    // order of entries matters
    expect(text("[a]\nx -> 1\ny -> 2")).not.toBe(text("[a]\ny -> 2\nx -> 1"));
    // the same entry twice is kept once
    expect(text("[a]\nx -> 1\ny -> 2\nx -> 1")).toBe("[a]\nx -> 1\ny -> 2");
    // an empty section is no section; the empty text is the empty library
    expect(text("[a]\n[b]\nx -> 1")).toBe("[b]\nx -> 1");
    expect(text("")).toBe("");
    expect(parseSymlib("# nothing").entries).toBe(0);
  });

  test("the hash is the SHA-256 of the canonical text and is pinned", () => {
    expect(parseSymlib("").hash).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    const lib = parseSymlib("[simplify]\nsin(?u)^2+cos(?u)^2 -> 1");
    expect(lib.text).toBe("[simplify]\ncos(?u)^2+sin(?u)^2 -> 1");
    expect(lib.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(lib.hash).toBe("a9c9860796b1edf9162b558f316e12928ff2a797cc01a71edbbc2cf261f39207");
  });

  test("the kind passes conformance", () => {
    const big = parseSymlib(
      `[r]\n${Array.from({ length: 2000 }, (_, i) => `f${i}(?x) -> ?x+${i}`).join("\n")}`,
    );
    const problems = kindConformance(symlibKind, {
      small: parseSymlib("[r]\nx -> 1"),
      large: big,
      other: parseSymlib("[r]\nx -> 2"),
      minBytes: (p) => p.text.length,
      text: "[r]\nf(?a) -> ?a",
    });
    expect(problems).toEqual([]);
  });

  test("the base library is the library its text names (the rules are tested in simplify.test.ts)", () => {
    expect(baseLibrary().entries).toBeGreaterThan(0);
    expect(parseSymlib(baseLibrary().text).hash).toBe(baseLibrary().hash);
  });
});

describe("errors carry the offset in the whole text and the line", () => {
  const at = (src: string): { offset: number; line: number; code: string } => {
    const e = fail(() => parseSymlib(src));
    return { offset: e.detail.offset as number, line: e.detail.line as number, code: e.code };
  };

  test("a bad expression: the offset is inside the line, not relative to the side", () => {
    const src = "[r]\nx -> 1\nsin(?u) -> cos(?u))";
    expect(at(src)).toEqual({ code: "E_COERCE", line: 3, offset: src.lastIndexOf(")") });
    expect(at("[r]\nx $ -> 1").offset).toBe(6);
    expect(at("[r]\n  ?x -> 1 +").line).toBe(2);
  });

  test("structure: no header, no arrow, a stray bracket, a bad section name", () => {
    expect(at("x -> 1")).toEqual({ code: "E_COERCE", line: 1, offset: 0 });
    expect(at("[r]\nx = 1")).toMatchObject({ code: "E_COERCE", line: 2, offset: 4 });
    expect(at("[r\nx -> 1")).toMatchObject({ code: "E_COERCE", line: 1 });
    expect(at("[r] junk")).toMatchObject({ offset: 4 });
    expect(at("[1x]\nx -> 1")).toMatchObject({ code: "E_COERCE", offset: 1 });
    expect(at("[]\nx -> 1")).toMatchObject({ code: "E_COERCE" });
    expect(fail(() => parseSymlib("[r]\n -> 1")).code).toBe("E_COERCE");
    expect(fail(() => parseSymlib("[r]\nx ->")).code).toBe("E_COERCE");
  });

  test("a pattern variable of the right side or the condition must occur in the left side", () => {
    const e = fail(() => parseSymlib("[r]\nf(?a) -> ?a+?b"));
    expect(e.code).toBe("E_COERCE");
    expect(e.detail).toMatchObject({
      reason: "unbound",
      name: "?b",
      offset: "[r]\nf(?a) -> ?a+?b".indexOf("?b"),
    });
    const c = fail(() => parseSymlib("[r]\nf(?a) -> ?a if num?(?z)"));
    expect(c.detail).toMatchObject({ reason: "unbound", name: "?z" });
  });

  test("conditions: unknown predicate, arity, free needs a variable, missing parts, depth", () => {
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if foo(?a)")).detail).toMatchObject({
      reason: "predicate",
      name: "foo",
    });
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if num?(?a, ?a)")).detail).toMatchObject({
      reason: "arity",
    });
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if lt(?a)")).detail).toMatchObject({
      reason: "arity",
    });
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if free(?a, 2)")).detail).toMatchObject({
      reason: "free",
    });
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if")).code).toBe("E_COERCE");
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if num?(?a) and")).code).toBe("E_COERCE");
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if (num?(?a)")).code).toBe("E_COERCE");
    expect(fail(() => parseSymlib("[r]\nf(?a) -> 1 if num?(?a) junk")).code).toBe("E_COERCE");
    const deep = `${"(".repeat(40)}num?(?a)${")".repeat(40)}`;
    expect(fail(() => parseSymlib(`[r]\nf(?a) -> 1 if ${deep}`)).code).toBe("E_LIMIT_VALUE");
    const ok = `${"(".repeat(20)}num?(?a)${")".repeat(20)}`;
    expect(parseSymlib(`[r]\nf(?a) -> 1 if ${ok}`).entries).toBe(1);
    // the offset of an error inside a predicate operand is in the whole text
    const src = "[r]\nf(?a) -> 1 if lt(?a, 1 +)";
    expect(fail(() => parseSymlib(src)).detail.offset as number).toBeGreaterThan(
      src.indexOf("lt("),
    );
  });

  test("an if that follows an operator is a variable, not the keyword", () => {
    expect(text("[r]\nf(?a) -> ?a+if")).toBe("[r]\nf(?a) -> ?a+if");
    expect(text("[r]\nf(?a) -> if")).toBe("[r]\nf(?a) -> if");
  });

  test("functions: grammar, parameters, body, section, reserved names, conflicts", () => {
    expect(text("[fn]\nfn f() = 7")).toBe("[fn]\nfn f() = 7");
    expect(text("[fn]\nfn sin(?x) = ?x")).toBe("[fn]\nfn sin(?x) = ?x"); // a built-in name may be defined in a library
    expect(fail(() => parseSymlib("[fn]\nfn f(?a, ?a) = ?a")).detail).toMatchObject({
      reason: "duplicate",
    });
    expect(fail(() => parseSymlib("[fn]\nfn f(a) = a")).detail).toMatchObject({ reason: "param" });
    expect(fail(() => parseSymlib("[fn]\nfn f(?a) = ?b")).detail).toMatchObject({
      reason: "unbound",
      name: "?b",
    });
    expect(fail(() => parseSymlib("[fn]\nfn pi(?a) = ?a")).detail).toMatchObject({
      reason: "reserved",
    });
    expect(fail(() => parseSymlib("[fn]\nfn d(?a) = ?a")).detail).toMatchObject({
      reason: "reserved",
    });
    expect(fail(() => parseSymlib("[fn]\nx -> 1")).detail).toMatchObject({ reason: "section" });
    expect(fail(() => parseSymlib("[r]\nfn f(?a) = ?a")).detail).toMatchObject({
      reason: "section",
    });
    expect(fail(() => parseSymlib("[fn]\nfn f(?a) = ?a\nfn f(?a) = ?a+1")).detail).toMatchObject({
      reason: "conflict",
      line: 3,
    });
    expect(text("[fn]\nfn f(?a) = ?a\nfn f(?a) = ?a")).toBe("[fn]\nfn f(?a) = ?a");
    const many = Array.from({ length: 17 }, (_, i) => `?p${i}`).join(", ");
    expect(fail(() => parseSymlib(`[fn]\nfn f(${many}) = 1`)).code).toBe("E_LIMIT_VALUE");
  });
});

describe("limits at their edge", () => {
  const entries = (n: number): string =>
    Array.from({ length: n }, (_, i) => `f${i}(?x) -> ?x`).join("\n");

  test("text: exactly 65536 code units is read, one more is E_LIMIT_VALUE", () => {
    // lines are capped at 1024, so the text is padded with comment lines
    const lines = (n: number): string => {
      let out = "[r]\nx -> 1";
      while (out.length < n) {
        const room = n - out.length; // "\n" and a comment of room - 1 code units
        out += room === 1 ? "\n" : `\n#${"-".repeat(Math.min(1000, room - 2))}`;
      }
      return out;
    };
    const exact = lines(MAX_TEXT);
    expect(exact.length).toBe(MAX_TEXT);
    expect(parseSymlib(exact).entries).toBe(1);
    const e = fail(() => parseSymlib(`${exact}x`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_TEXT, value: MAX_TEXT + 1 });
  });

  test("a line: 1024 code units is read, 1025 is E_LIMIT_VALUE with the offset of the line", () => {
    const pad = (n: number): string => `f(?x) -> ?x${" ".repeat(n - 11)}`;
    expect(parseSymlib(`[r]\n${pad(MAX_LINE)}`).entries).toBe(1);
    const e = fail(() => parseSymlib(`[r]\n${pad(MAX_LINE + 1)}`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_LINE, value: MAX_LINE + 1, offset: 4, line: 2 });
  });

  test("entries: 4096 is read, 4097 is E_LIMIT_VALUE", () => {
    expect(parseSymlib(`[r]\n${entries(MAX_ENTRIES)}`).entries).toBe(MAX_ENTRIES);
    const e = fail(() => parseSymlib(`[r]\n${entries(MAX_ENTRIES + 1)}`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_ENTRIES, what: "entries" });
  });

  test("sections: 64 are read, 65 are E_LIMIT_VALUE", () => {
    const secs = (n: number): string =>
      Array.from({ length: n }, (_, i) => `[s${i}]\nx -> ${i}`).join("\n");
    expect(parseSymlib(secs(MAX_SECTIONS)).sections).toHaveLength(MAX_SECTIONS);
    const e = fail(() => parseSymlib(secs(MAX_SECTIONS + 1)));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_SECTIONS, value: MAX_SECTIONS + 1 });
    // a header that repeats a section is not a new section
    expect(parseSymlib(`${secs(MAX_SECTIONS)}\n[s0]\ny -> 1`).sections).toHaveLength(MAX_SECTIONS);
  });

  test("pattern variables of a rule: 32 are read, 33 are E_LIMIT_VALUE", () => {
    const rule = (n: number): string =>
      `[r]\nf(${Array.from({ length: n }, (_, i) => `?v${i}`).join(",")}) -> 1`;
    expect(parseSymlib(rule(MAX_PATTERN_VARS)).entries).toBe(1);
    const e = fail(() => parseSymlib(rule(MAX_PATTERN_VARS + 1)));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_PATTERN_VARS, value: MAX_PATTERN_VARS + 1 });
  });

  test("hostile text: deep parentheses, a long name, a lone brace, binary junk, never a hang or a stack overflow", () => {
    const deep = `${"(".repeat(600)}?x${")".repeat(600)}`;
    expect(fail(() => parseSymlib(`[r]\n${deep} -> 1`)).code).toBe("E_LIMIT_VALUE");
    expect(fail(() => parseSymlib(`[${"a".repeat(65)}]\nx -> 1`)).code).toBe("E_LIMIT_VALUE");
    expect(fail(() => parseSymlib(`[r]\n?${"a".repeat(65)} -> 1`)).code).toBe("E_LIMIT_VALUE");
    for (const junk of [
      "{",
      "[[",
      "]]",
      "\u0000",
      "->",
      "[r]\n->->",
      "[r]\n?->?",
      "[r]\nif if if",
      "\ud800",
    ]) {
      expect(["E_COERCE", "E_LIMIT_VALUE"]).toContain(fail(() => parseSymlib(junk)).code);
    }
    const bad = fail(() => parseSymlib("[r]\n\u0001 -> 1"));
    expect(bad.detail.offset).toBe(4);
  });
});

describe("merge", () => {
  const lib = parseSymlib;
  const m = (a: string, b: string): string => mergeSymlib(lib(a), lib(b)).text;

  test("in a section the entries of b come first, then those of a: the later library overrides", () => {
    expect(m("[s]\na -> 1\nb -> 2", "[s]\nc -> 3")).toBe("[s]\nc -> 3\na -> 1\nb -> 2");
    expect(m("[s]\nc -> 3", "[s]\na -> 1\nb -> 2")).toBe("[s]\na -> 1\nb -> 2\nc -> 3");
    // sections only one has are kept, the result is sorted by name
    expect(m("[z]\nx -> 1", "[a]\ny -> 2")).toBe("[a]\ny -> 2\n[z]\nx -> 1");
  });

  test("an entry both hold is kept once, at b's place; merge is idempotent, associative, with the empty library as identity", () => {
    expect(m("[s]\na -> 1\nb -> 2", "[s]\nb -> 2\nc -> 3")).toBe("[s]\nb -> 2\nc -> 3\na -> 1");
    const a = lib("[s]\na -> 1\n[t]\nq -> 9");
    const b = lib("[s]\nb -> 2\na -> 1");
    const c = lib("[s]\nc -> 3\n[u]\nw -> 0");
    expect(mergeSymlib(a, a).text).toBe(a.text);
    expect(mergeSymlib(mergeSymlib(a, b), c).text).toBe(mergeSymlib(a, mergeSymlib(b, c)).text);
    expect(mergeSymlib(mergeSymlib(a, b), c).hash).toBe(mergeSymlib(a, mergeSymlib(b, c)).hash);
    expect(mergeSymlib(a, lib("")).text).toBe(a.text);
    expect(mergeSymlib(lib(""), a).text).toBe(a.text);
    // it is not commutative
    expect(mergeSymlib(a, b).text).not.toBe(mergeSymlib(b, a).text);
  });

  test("functions: an identical definition is kept once, a different one is E_RANGE conflict with both texts", () => {
    expect(m("[fn]\nfn f(?a) = ?a", "[fn]\nfn f(?a) = ?a\nfn g(?a) = 1")).toBe(
      "[fn]\nfn f(?a) = ?a\nfn g(?a) = 1",
    );
    const e = fail(() => m("[fn]\nfn f(?a) = ?a", "[fn]\nfn f(?a) = ?a+1"));
    expect(e.code).toBe("E_RANGE");
    expect(e.detail).toMatchObject({
      reason: "conflict",
      conflict: "f",
      section: "fn",
      symbol: "f",
      left: "fn f(?a) = ?a",
      right: "fn f(?a) = 1+?a",
    });
    // a rule list has no conflict: order decides
    expect(m("[s]\nx -> 1", "[s]\nx -> 2")).toBe("[s]\nx -> 2\nx -> 1");
  });

  test("limits: more than 64 sections or 4096 entries in the result is E_LIMIT_VALUE; at the edge it is fine", () => {
    const secs = (from: number, n: number): string =>
      Array.from({ length: n }, (_, i) => `[s${from + i}]\nx -> ${i}`).join("\n");
    expect(mergeSymlib(lib(secs(0, 32)), lib(secs(32, 32))).sections).toHaveLength(64);
    expect(fail(() => mergeSymlib(lib(secs(0, 32)), lib(secs(32, 33)))).code).toBe("E_LIMIT_VALUE");
    const rules = (from: number, n: number): string =>
      `[r]\n${Array.from({ length: n }, (_, i) => `f${from + i}(?x) -> ?x`).join("\n")}`;
    expect(mergeSymlib(lib(rules(0, 2048)), lib(rules(2048, 2048))).entries).toBe(MAX_ENTRIES);
    const e = fail(() => mergeSymlib(lib(rules(0, 2048)), lib(rules(2048, 2049))));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(e.detail).toMatchObject({ limit: MAX_ENTRIES });
    // entries both hold count once
    expect(mergeSymlib(lib(rules(0, 4096)), lib(rules(0, 4096))).entries).toBe(MAX_ENTRIES);
  });
});

describe("the words", () => {
  const LIB = `symlib"
    [simplify]
    sin(?u)^2+cos(?u)^2 -> 1
    ?a*?x+?a*?y -> ?a*(?x+?y) if num?(?a)
    [fn]
    fn sinc(?u) = sin(?u)/?u
  "`;
  const S = (e: string): string => `sym"${e}"`;

  test("the literal, parse, hash, sections and the text of a library", async () => {
    expect(await r.text(`${LIB} symlib:sections`)).toBe("[str:fn str:simplify]");
    expect(await r.text(`${LIB} symlib:hash`)).toMatch(/^str:[0-9a-f]{64}$/);
    expect(await r.text(`${LIB} symlib:hash`)).toBe(
      await r.text(
        `"[fn]\nfn sinc(?u) = sin(?u)/?u\n[simplify]\nsin(?u)^2+cos(?u)^2 -> 1\n?a*?x+?a*?y->?a*(?x+?y)   if  num?(?a)" symlib:parse symlib:hash`,
      ),
    );
    expect(await r.text(`"[r]\nx -> 1" symlib:parse`)).toBe("symlib:[r]\nx -> 1");
    expect((await r.fail(`"[r]\nx = 1" symlib:parse`)).error.code).toBe("E_COERCE");
    expect(await r.text(`symlib:base symlib:sections`)).toBe("[str:expand str:fn str:simplify]");
  });

  test("rules gives the entries as records; a missing section is empty", async () => {
    const out = await r.run(`${LIB} "simplify" symlib:rules`);
    expect(out.ok).toBe(true);
    expect(await r.text(`${LIB} "simplify" symlib:rules len`)).toBe("int:2");
    expect(await r.text(`${LIB} "none" symlib:rules len`)).toBe("int:0");
    expect(await r.text(`${LIB} "simplify" symlib:rules 0 nth "cond" get`)).toBe("str:");
    expect(await r.text(`${LIB} "simplify" symlib:rules 1 nth "cond" get`)).toBe("str:num?(?a)");
    expect(await r.text(`${LIB} "simplify" symlib:rules 1 nth "lhs" get sym:>str`)).toBe(
      "str:?a*?x+?a*?y",
    );
    expect(await r.text(`${LIB} "fn" symlib:rules 0 nth "name" get`)).toBe("str:sinc");
    expect(await r.text(`${LIB} "fn" symlib:rules 0 nth "params" get`)).toBe("[str:?u]");
  });

  test("merge: the later library overrides, a conflicting function is E_RANGE", async () => {
    expect(
      await r.text(
        `symlib"[s]\na -> 1" symlib"[s]\nb -> 2" symlib:merge "s" symlib:rules 0 nth "text" get`,
      ),
    ).toBe("str:b -> 2");
    const e = await r.fail(`symlib"[fn]\nfn f(?a) = 1" symlib"[fn]\nfn f(?a) = 2" symlib:merge`);
    expect(e.error.code).toBe("E_RANGE");
    expect(e.error.detail).toMatchObject({ reason: "conflict", conflict: "f" });
    expect((await r.fail(`1 2 symlib:merge`)).error.code).toBe("E_TYPE");
  });

  test("match: every binding, in a fixed order, as records of expressions", async () => {
    expect(await r.text(`${S("x+a+b")} "x+?y" symlib:match len`)).toBe("int:1");
    expect(await r.text(`${S("x+a+b")} "x+?y" symlib:match 0 nth "?y" get`)).toBe("sym:a+b");
    expect(await r.text(`${S("p+q")} "?a+?b" symlib:match len`)).toBe("int:2");
    expect(await r.text(`${S("p+q")} "?a+?b" symlib:match 0 nth "?a" get`)).toBe("sym:p");
    expect(
      await r.text(
        `${S("sin(x)^2+cos(x)^2+y")} "sin(?u)^2+cos(?u)^2" symlib:match 0 nth "rest" get`,
      ),
    ).toBe("sym:y");
    expect(await r.text(`${S("sin(x)")} "cos(?u)" symlib:match`)).toBe("[]");
    // an expression as the pattern: no variables, matches itself
    expect(await r.text(`${S("x+y")} ${S("y+x")} symlib:match len`)).toBe("int:1");
    // a number is lifted
    expect(await r.text(`3 "?n" symlib:match 0 nth "?n" get`)).toBe("sym:3");
    expect((await r.fail(`${S("x")} "?a+" symlib:match`)).error.code).toBe("E_COERCE");
  });

  test("match: more than 256 bindings is E_LIMIT_VALUE", async () => {
    const terms = "a+b+c+d+e+f+g+h+i";
    const e = await r.fail(`${S(terms)} "?a+?b" symlib:match`);
    expect(e.error.code).toBe("E_LIMIT_VALUE");
    expect(e.error.detail).toMatchObject({ limit: 256, value: 257, what: "matches" });
  });

  test("rewrite-down, rewrite-up and rewrite", async () => {
    expect(await r.text(`${S("sin(t)^2+cos(t)^2+y")} ${LIB} "simplify" symlib:rewrite-down`)).toBe(
      "sym:1+y",
    );
    expect(await r.text(`${S("f(sin(t)^2+cos(t)^2)")} ${LIB} "simplify" symlib:rewrite-up`)).toBe(
      "sym:f(1)",
    );
    expect(await r.text(`${S("f(sin(t)^2+cos(t)^2)")} ${LIB} "simplify" symlib:rewrite`)).toBe(
      "sym:f(1)",
    );
    expect(await r.text(`${S("2*p+2*q")} ${LIB} "simplify" symlib:rewrite`)).toBe("sym:2*(p+q)");
    expect(await r.text(`${S("p+q")} ${LIB} "simplify" symlib:rewrite`)).toBe("sym:p+q");
    expect(await r.text(`${S("f(f(f(x)))")} symlib"[r]\nf(?a) -> ?a" "r" symlib:rewrite`)).toBe(
      "sym:x",
    );
    expect(
      await r.text(`${S("f(f(f(x)))")} symlib"[r]\nf(?a) -> ?a" "r" symlib:rewrite-down`),
    ).toBe("sym:f(f(x))");
    // a number operand is lifted; the result is an expression
    expect(await r.text(`7 symlib"[r]\n7 -> 8" "r" symlib:rewrite`)).toBe("sym:8");
  });

  test("a section the library does not have is E_RANGE naming the sections; a non-library is E_TYPE", async () => {
    const e = await r.fail(`${S("x")} ${LIB} "d" symlib:rewrite`);
    expect(e.error.code).toBe("E_RANGE");
    expect(e.error.detail).toMatchObject({
      reason: "section",
      section: "d",
      sections: ["fn", "simplify"],
    });
    expect((await r.fail(`${S("x")} 1 "d" symlib:rewrite`)).error.code).toBe("E_TYPE");
    // the fn section holds no rules: rewriting with it changes nothing
    expect(await r.text(`${S("sinc(x)")} ${LIB} "fn" symlib:rewrite`)).toBe("sym:sinc(x)");
  });

  test("a rule set that does not terminate reports the cycle; one that grows ends at a limit", async () => {
    const e = await r.fail(`${S("x")} symlib"[r]\nx -> y\ny -> x" "r" symlib:rewrite`);
    expect(e.error.code).toBe("E_RANGE");
    expect(e.error.detail).toMatchObject({ reason: "cycle", cycle: ["x", "y"], period: 2 });
    // a rewrite that grows without bound ends at the depth cap, a limit, not a hang
    const g = await r.fail(`${S("x")} symlib"[r]\nx -> f(x)" "r" symlib:rewrite`);
    expect(g.error.code).toBe("E_LIMIT_VALUE");
  });

  test("the budget: a heavy match runs out of steps (E_LIMIT_STEPS, where sym) and is charged", async () => {
    const terms = Array.from({ length: 22 }, (_, i) => `t${i}`).join("+");
    const lib = `symlib"[r]\n?a+?b+?c -> 0 if lt(1, 0)"`;
    const e = await r.fail(`${S(terms)} ${lib} "r" symlib:rewrite`, undefined, {
      maxSteps: 50_000,
    });
    expect(e.error.code).toBe("E_LIMIT_STEPS");
    const ok = await r.run(`${S("a+b")} ${lib} "r" symlib:rewrite`, undefined, {
      maxSteps: 50_000,
    });
    expect(ok.ok).toBe(true);
  });

  test("the node cap of the run applies to the operand", async () => {
    const big = Array.from({ length: 10_001 }, (_, i) => `v${i}`).join("+");
    const lib = `symlib"[r]\nx -> 1"`;
    const e = await r.fail(`"${big}" sym:parse ${lib} "r" symlib:rewrite`, undefined, {
      maxValueBytes: 65_536,
    });
    expect(["E_LIMIT_VALUE"]).toContain(e.error.code);
  });

  test("the same inputs give the same results run after run (and in either order of the operand's terms)", async () => {
    const run = (e: string): Promise<string> =>
      r.text(`${S(e)} ${LIB} "simplify" symlib:rewrite sym:>str`);
    const a = await run("2*p+2*q+sin(t)^2+cos(t)^2");
    expect(await run("cos(t)^2+2*q+sin(t)^2+2*p")).toBe(a);
    expect(await run("2*p+2*q+sin(t)^2+cos(t)^2")).toBe(a);
  });
});
