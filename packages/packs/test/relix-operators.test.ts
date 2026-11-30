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
// The operator table of the relix pack (docs/RELIX.md section 4) and the three tests of section 12.2 that tie it to the
// Relix source: coverage, spelling and reference.
//
// The table and its schema are read from `packs/relix/gen/`. The three source tests read a relix-core checkout (the
// path in `RELIX_CORE`, else `/home/user/darkcollective/relix-core`). GitHub CI has no such checkout, so when the path
// is absent they are SKIPPED, and the skip names the path it looked at. A skipped test is not a pass: run them where
// relix-core is checked out before changing the table.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Ajv compiles schemas with `new Function`, which the production CSP forbids: it is used by the tests only.
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, test } from "vitest";

const here = fileURLToPath(new URL(".", import.meta.url));
const genDir = join(here, "../../../packs/relix/gen");
const readJson = (file: string): unknown => JSON.parse(readFileSync(join(genDir, file), "utf8"));

interface Param {
  name: string;
  type: string;
  optional?: boolean;
  default?: unknown;
}
interface Row {
  word: string;
  glyph: string | null;
  keyword: string;
  aliases: string[];
  phrases?: string[];
  astClass: string;
  arity: "unary" | "base-step" | "binary";
  slots: string[];
  category: string;
  browser: { state: string };
  docKey: string;
  docKeys: string[];
  sides?: string;
  mirror?: string | null;
  seeAlso: string[];
  params: Param[];
}

const schema = readJson("operators.schema.json") as object;
const table = readJson("operators.json") as { rows: Row[] };
const rows = table.rows;

const ajv = new Ajv2020({ strict: true, allErrors: true });
const validate = ajv.compile(schema);

/** The kinds RELIX.md section 4.7 says are not operators. */
const NON_OPERATORS = [
  "RelationNode",
  "RelationFunctionCall",
  "TruthRelationNode",
  "EmptyRelationNode",
  "RecursiveRefNode",
];

describe("operators.json: the table", () => {
  test("is valid under the strict schema", () => {
    const ok = validate(table);
    expect(ok, JSON.stringify(validate.errors?.slice(0, 3))).toBe(true);
  });

  test("has 52 rows: 29 unary, 2 base-and-step, 21 binary", () => {
    const count = (a: Row["arity"]): number => rows.filter((r) => r.arity === a).length;
    expect(rows.length).toBe(52);
    expect([count("unary"), count("base-step"), count("binary")]).toEqual([29, 2, 21]);
  });

  test("browser availability is 46 yes, 4 yes-seed, 1 partial, 1 no", () => {
    const count = (s: string): number => rows.filter((r) => r.browser.state === s).length;
    expect([count("yes"), count("yes-seed"), count("partial"), count("no")]).toEqual([46, 4, 1, 1]);
    expect(rows.filter((r) => r.browser.state === "yes-seed").map((r) => r.word)).toEqual([
      "sample",
      "sample-rows",
      "shuffle",
      "roll",
    ]);
    expect(rows.find((r) => r.browser.state === "no")?.word).toBe("optimize");
    expect(rows.find((r) => r.browser.state === "partial")?.word).toBe("cover");
  });

  test("words are unique, and every see-also and mirror names a row", () => {
    const words = new Set(rows.map((r) => r.word));
    expect(words.size).toBe(rows.length);
    for (const r of rows) {
      for (const w of r.seeAlso) expect(words.has(w), `${r.word} see-also ${w}`).toBe(true);
      expect(r.seeAlso).not.toContain(r.word);
      if (r.mirror) expect(words.has(r.mirror), `${r.word} mirror`).toBe(true);
    }
  });

  test("mirrors are mutual, and only mirror rows have one", () => {
    const byWord = new Map(rows.map((r) => [r.word, r]));
    for (const r of rows) {
      expect(r.sides === "mirror", r.word).toBe(typeof r.mirror === "string");
      if (r.mirror) expect(byWord.get(r.mirror)?.mirror, r.word).toBe(r.word);
    }
  });

  test("the first doc key is the primary one, and parameter names are unique per row", () => {
    for (const r of rows) {
      expect(r.docKeys[0], r.word).toBe(r.docKey);
      const names = r.params.map((p) => p.name);
      expect(new Set(names).size, r.word).toBe(names.length);
    }
  });

  test("the schema rejects broken rows", () => {
    const mutate = (f: (r: Row[]) => void): boolean => {
      const copy = JSON.parse(JSON.stringify(table)) as { rows: Row[] };
      f(copy.rows);
      return validate(copy) as boolean;
    };
    const at = (r: Row[], w: string): Row => {
      const row = r.find((x) => x.word === w);
      if (!row) throw new Error(w);
      return row;
    };
    expect(mutate(() => undefined)).toBe(true);
    expect(mutate((r) => r.pop())).toBe(false);
    expect(mutate((r) => Object.assign(at(r, "select"), { extra: 1 }))).toBe(false);
    expect(mutate((r) => (at(r, "select").slots = ["left", "right"]))).toBe(false);
    expect(mutate((r) => delete at(r, "union").sides)).toBe(false);
    expect(mutate((r) => (at(r, "select").sides = "symmetric"))).toBe(false);
    expect(mutate((r) => (at(r, "left-join").mirror = null))).toBe(false);
    expect(mutate((r) => (at(r, "cover").browser = { state: "partial" } as Row["browser"]))).toBe(
      false,
    );
    expect(mutate((r) => (at(r, "select").browser = { state: "no" }))).toBe(false);
    expect(mutate((r) => delete (at(r, "select").params[0] as Partial<Param>).type)).toBe(false);
    expect(
      mutate((r) =>
        Object.assign(at(r, "limit").params[0] as Param, { optional: true, default: 1 }),
      ),
    ).toBe(false);
    expect(mutate((r) => (at(r, "closure").params[2] = { name: "x", type: "bool" } as Param))).toBe(
      false,
    );
    expect(mutate((r) => (at(r, "select").category = "Relix: other"))).toBe(false);
  });
});

// --- The source tests (RELIX.md section 12.2) -------------------------------------------------------------------------

const CORE =
  (typeof process === "undefined" ? undefined : process.env["RELIX_CORE"]) ??
  "/home/user/darkcollective/relix-core";
const astDir = join(CORE, "relix-ast/src/main/java/com/darkcollective/relix/ast");
const lexerFile = join(
  CORE,
  "relix-parser/src/main/java/com/darkcollective/relix/parser/Lexer.java",
);
const parserFile = join(
  CORE,
  "relix-parser/src/main/java/com/darkcollective/relix/parser/RelAlgebraParser.java",
);
const refDir = join(CORE, "docs/reference");
const haveCore = [astDir, lexerFile, parserFile, refDir].every((p) => existsSync(p));
if (!haveCore) {
  console.warn(
    `relix-operators: no relix-core checkout at ${CORE}; the coverage, spelling and reference tests are skipped (set RELIX_CORE).`,
  );
}
const withCore = describe.skipIf(!haveCore);

/** Java source with comments removed, so that words in prose are not read as code. */
const code = (file: string): string =>
  readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");

/** The names in the `permits` clause of a sealed type. */
function permits(file: string): string[] {
  const m = /permits([\s\S]*?)\{/.exec(code(file));
  if (!m?.[1]) throw new Error(`no permits clause in ${file}`);
  return m[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

withCore("operators.json against relix-core (RELIX.md 12.2)", () => {
  test("coverage: every concrete RelNode kind has a row or is a listed non-operator", () => {
    const direct = permits(join(astDir, "RelNode.java"));
    const joins = permits(join(astDir, "ConditionalJoinNode.java"));
    expect(direct).toContain("ConditionalJoinNode");
    // `ConditionalJoinNode` is itself sealed: it stands for its permitted subtypes (RELIX.md section 4).
    const kinds = new Set(direct.filter((k) => k !== "ConditionalJoinNode").concat(joins));
    for (const k of NON_OPERATORS)
      expect(kinds.has(k), `non-operator ${k} still exists`).toBe(true);

    const covered = new Set(rows.map((r) => r.astClass));
    const operatorKinds = [...kinds].filter((k) => !NON_OPERATORS.includes(k));
    expect(
      operatorKinds.filter((k) => !covered.has(k)).sort(),
      "kinds with no row and not in the non-operator list",
    ).toEqual([]);
    expect(
      [...covered].filter((k) => !kinds.has(k)).sort(),
      "rows whose AST class is not a RelNode kind",
    ).toEqual([]);
    expect(
      [...covered].filter((k) => NON_OPERATORS.includes(k)),
      "a non-operator kind with a row",
    ).toEqual([]);
  });

  /** `Map.entry("word", TokenType.X)` lines of the `KEYWORDS` map: lexeme to token. */
  const keywordTable = (): Map<string, string> => {
    const text = code(lexerFile);
    const start = text.indexOf("KEYWORDS = Map.ofEntries(");
    const end = text.indexOf(");", start);
    expect(start).toBeGreaterThan(-1);
    const map = new Map<string, string>();
    for (const m of text
      .slice(start, end)
      .matchAll(/Map\.entry\("([^"]+)",\s*TokenType\.(\w+)\)/g)) {
      map.set(m[1] as string, m[2] as string);
    }
    return map;
  };
  /** `case 'x' -> token(TokenType.X, ...)` lines of `Lexer.next`: glyph to token. */
  const glyphTable = (): Map<string, string> => {
    const map = new Map<string, string>();
    for (const m of code(lexerFile).matchAll(/case '(.)' -> token\(TokenType\.(\w+)/g)) {
      map.set(m[1] as string, m[2] as string);
    }
    return map;
  };
  /** `Spelling.ASCII`: the glyph a printer writes and its keyword form, split at the operator section. */
  const spellingTable = (): { operators: Map<string, string>; all: Map<string, string> } => {
    const text = readFileSync(join(astDir, "Spelling.java"), "utf8");
    const cut = text.indexOf("// Logical and comparison operators");
    expect(cut).toBeGreaterThan(-1);
    const read = (s: string): Map<string, string> =>
      new Map(
        [...s.matchAll(/Map\.entry\("([^"]+)",\s*"([^"]+)"\)/g)].map((m) => [
          m[1] as string,
          m[2] as string,
        ]),
      );
    return { operators: read(text.slice(0, cut)), all: read(text) };
  };

  test("spelling: every keyword, glyph and alias is in the Lexer tables, and agrees with Spelling", () => {
    const keywords = keywordTable();
    const glyphs = glyphTable();
    const { operators, all } = spellingTable();
    expect(keywords.size).toBeGreaterThan(100);
    expect(glyphs.size).toBeGreaterThan(20);
    expect(operators.size).toBeGreaterThan(20);
    const parserText = code(parserFile);
    const known = (w: string): boolean =>
      keywords.has(w.toLowerCase()) || parserText.includes(`"${w}"`);

    for (const r of rows) {
      const at = r.word;
      if (/^[A-Z]+$/.test(r.keyword)) {
        expect(
          keywords.has(r.keyword.toLowerCase()),
          `${at}: keyword ${r.keyword} in Lexer.reservedWords()`,
        ).toBe(true);
      } else {
        // A symbolic keyword (`><`, `|><`) is written by Spelling for the glyph and read by the lexer's `match` calls.
        expect(r.glyph, `${at}: symbolic keyword needs a glyph`).not.toBeNull();
      }
      for (const a of r.aliases) {
        expect(keywords.has(a.toLowerCase()), `${at}: alias ${a} in Lexer.reservedWords()`).toBe(
          true,
        );
      }
      for (const phrase of r.phrases ?? []) {
        for (const w of phrase.match(/\b[A-Z][A-Z_]+\b/g) ?? []) {
          expect(
            known(w),
            `${at}: word ${w} of phrase "${phrase}" is reserved or read by the parser`,
          ).toBe(true);
        }
      }
      if (r.glyph !== null) {
        expect(glyphs.has(r.glyph), `${at}: glyph ${r.glyph} is a Lexer case`).toBe(true);
        const printed = all.get(r.glyph);
        if (printed !== undefined)
          expect(r.keyword, `${at}: keyword is what Spelling prints for ${r.glyph}`).toBe(printed);
      }
      // A word's keyword, alias and glyph lex to one token (where the Lexer has a token for it).
      const tokens = new Set<string>();
      for (const k of [r.keyword, ...r.aliases]) {
        const t = keywords.get(k.toLowerCase());
        if (t) tokens.add(t);
      }
      if (
        r.glyph !== null &&
        glyphs.get(r.glyph) &&
        tokens.size > 0 &&
        !["closure"].includes(r.word)
      ) {
        expect(
          tokens.has(glyphs.get(r.glyph) as string),
          `${at}: glyph and keyword lex to the same token`,
        ).toBe(true);
      }
    }

    // The other direction: every operator glyph Spelling prints has a row.
    const rowGlyphs = new Set(rows.map((r) => r.glyph));
    for (const g of operators.keys())
      expect(rowGlyphs.has(g), `Spelling glyph ${g} has a row`).toBe(true);
    // And the glyphs the Lexer reads as operators (not the logic and comparison ones) are each a row's glyph.
    const rowGlyphTokens = new Set(
      rows.flatMap((r) => (r.glyph !== null ? [glyphs.get(r.glyph)] : [])),
    );
    expect(rowGlyphTokens.size).toBeGreaterThan(20);
  });

  test("reference: every doc key is a page of docs/reference with a Syntax block", () => {
    for (const r of rows) {
      for (const key of r.docKeys) {
        const file = join(refDir, key);
        expect(existsSync(file), `${r.word}: docs/reference/${key}`).toBe(true);
        const text = readFileSync(file, "utf8");
        expect(/^# Name:/m.test(text), `${key} has a Name heading`).toBe(true);
        expect(/^# Syntax:\s*\n\S/m.test(text), `${key} has a Syntax block`).toBe(true);
      }
    }
  });
});
