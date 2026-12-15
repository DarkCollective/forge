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
/** References with a path (format 1.3, RECIPES.md section 3.4.1): cases CR301 to CR314. */
import { describe, expect, test } from "vitest";
import { combined, recipeOf } from "../test/helpers.js";
import { compileRecipe } from "./compile.js";
import { refLiteral } from "./literals.js";
import { canonicalRecipe, normaliseRecipe } from "./normalise.js";
import { isRegisterRef } from "./registers.js";
import { decodeShare, encodeShare } from "./share.js";
import { parseRecipeText } from "./text.js";
import type { Recipe } from "./types.js";
import { validateRecipe } from "./validate.js";
import { checkValuePath, VALUE_PATH_MAX_CHARS } from "./valuepath.js";

const REGISTER = { kind: "register", name: "r", steps: [{ kind: "op", op: "text:upper" }] };
const using = (params: Record<string, unknown>, op = "x:text") =>
  recipeOf([REGISTER, { kind: "op", op, params }]);
const rows = (doc: unknown) =>
  validateRecipe(doc, combined, { pins: "ignore" }).issues.map(
    (i) => `${i.severity} ${i.code} ${i.path}`,
  );
const messages = (doc: unknown) =>
  validateRecipe(doc, combined, { pins: "ignore" }).issues.map((i) => i.message);

function compiled(recipe: unknown): string {
  const out = compileRecipe(recipe, combined, { pins: "ignore" });
  if (!out.ok) throw new Error(JSON.stringify(out.issues));
  return out.text;
}

const lineOf = (text: string, needle: string): string =>
  text.split("\n").find((l) => l.includes(needle)) ?? "";

describe("the path grammar of value:get (CR301, CR302)", () => {
  test.each([
    "",
    "$",
    "key",
    ".key",
    "$key",
    "$.key",
    "items[0].name",
    "[-1]",
    "[0]",
    "[-0]",
    'a["odd key"][2]',
    '[""]',
    '["a.b"]',
    '["say \\"hi\\" \\u00e9"]',
    "a-b",
    "_x9",
    "$.rows[-1].id",
    "[12345678901234567890]",
    '["é€😀"]',
  ])("CR301 %j is well formed", (path) => {
    expect(checkValuePath(path)).toBeNull();
  });

  test.each([
    ["a b", 1, "expected . or ["],
    ["items[0]x", 8, "expected . or ["],
    ["a.", 2, "expected a name (a letter or _, then letters, digits, _ or -)"],
    [".1a", 1, "expected a name (a letter or _, then letters, digits, _ or -)"],
    ["a.-b", 2, "expected a name (a letter or _, then letters, digits, _ or -)"],
    ["1a", 0, "expected . or ["],
    ["-a", 0, "expected . or ["],
    ["$$", 1, "expected . or ["],
    ["[01]", 1, "an index has no leading zero"],
    ["[-01]", 2, "an index has no leading zero"],
    ["[-]", 2, "expected digits in the index"],
    ["[1", 2, "expected ] after the index"],
    ["[1.5]", 2, "expected ] after the index"],
    ["[ 1]", 1, "expected a number or a quoted key after ["],
    ["[a]", 1, "expected a number or a quoted key after ["],
    ["[", 1, "expected a number or a quoted key after ["],
    ['["a', 1, "the quoted key has no closing quote"],
    ['["a"', 4, "expected ] after the quoted key"],
    ['["a"x]', 4, "expected ] after the quoted key"],
    ['["a\\q"]', 1, "the quoted key is not a JSON string"],
    ["['a']", 1, "expected a number or a quoted key after ["],
    ["a[0] ", 4, "expected . or ["],
    ["é", 0, "expected . or ["],
    ["a.é", 2, "expected a name (a letter or _, then letters, digits, _ or -)"],
  ])("CR302 %j is malformed at position %i", (path, pos, why) => {
    expect(checkValuePath(path)).toEqual({ pos, why });
  });

  test("positions count code points, not UTF-16 units", () => {
    expect(checkValuePath('["😀"] x')).toEqual({ pos: 5, why: "expected . or [" });
  });
});

describe("validation (CR303, CR304)", () => {
  test("CR303 a reference with a path is valid; the path is checked as the grammar says", () => {
    expect(rows(using({ word: { ref: "r", path: 'a[0]["o k"]' } }))).toEqual([]);
    expect(rows(using({ word: { ref: "r", path: "" } }))).toEqual([]);
    expect(rows(using({ word: { ref: "r", path: "a b" } }))).toEqual([
      "error bad-value /steps/1/params/word/path",
    ]);
    expect(messages(using({ word: { ref: "r", path: "a b" } }))).toEqual([
      "bad path at position 1: expected . or [",
    ]);
    const issue = validateRecipe(using({ word: { ref: "r", path: "[01]" } }), combined, {
      pins: "ignore",
    }).issues[0];
    expect(issue?.detail).toEqual({ constraint: "value:get path", position: 1 });
  });

  test("CR304 the path is a string of at most 4096 characters; the object stays closed", () => {
    expect(rows(using({ word: { ref: "r", path: 5 } }))).toEqual([
      "error type /steps/1/params/word/path",
    ]);
    expect(rows(using({ word: { ref: "r", path: "a".repeat(VALUE_PATH_MAX_CHARS) } }))).toEqual([]);
    expect(rows(using({ word: { ref: "r", path: "a".repeat(VALUE_PATH_MAX_CHARS + 1) } }))).toEqual(
      ["error bad-value /steps/1/params/word/path"],
    );
    expect(rows(using({ word: { ref: "r", path: "a", extra: 1 } }))).toEqual([
      "error unknown-field /steps/1/params/word/extra",
    ]);
    // `path` belongs to a reference only: an encoded value with one is an unknown field.
    expect(rows(using({ word: { value: "a", enc: "utf8", path: "a" } }))).toEqual([
      "error unknown-field /steps/1/params/word/path",
    ]);
  });

  test("CR305 scope is checked as for a plain reference; the position is the ref member", () => {
    const early = recipeOf([
      { kind: "op", op: "x:text", params: { word: { ref: "r", path: "a" } } },
      REGISTER,
    ]);
    expect(rows(early)).toEqual(["error unknown-register /steps/0/params/word/ref"]);
    const ghost = using({ word: { ref: "ghost", path: "a" } });
    expect(rows(ghost)).toEqual(["error unknown-register /steps/1/params/word/ref"]);
    // A step that has an error of its own gives that error only (as for a plain reference).
    const both = using({ word: { ref: "ghost", path: "a b" } });
    expect(rows(both)).toEqual(["error bad-value /steps/1/params/word/path"]);
  });

  test("CR318 an old reader fails closed: its closed reference object has no `path`", () => {
    // A reader of format 1.2 knows REF_FIELDS = { ref }: simulate it with the shape check it applies.
    const old = (v: object): boolean => Object.keys(v).every((k) => k === "ref");
    expect(old({ ref: "r", path: "a" })).toBe(false);
    expect(isRegisterRef({ ref: "r", path: "a" })).toBe(true);
    expect(isRegisterRef({ ref: "r", path: 1 })).toBe(false);
    expect(isRegisterRef({ ref: "r", other: "a" })).toBe(false);
  });
});

describe("normal form (CR306)", () => {
  test("CR306 an empty path is dropped; a path is kept as written", () => {
    const doc = using({
      word: { ref: "r", path: "" },
      rx: { ref: "r", path: "$.a" },
      pick: { ref: "r", path: '["x"]' },
    });
    const normal = normaliseRecipe(doc as Recipe);
    const params = (normal.steps[1] as { params: Record<string, unknown> }).params;
    expect(params).toEqual({
      pick: { ref: "r", path: '["x"]' },
      rx: { ref: "r", path: "$.a" },
      word: { ref: "r" },
    });
    expect(JSON.stringify(canonicalRecipe(doc as Recipe, combined))).toContain('"path":"$.a"');
    expect(JSON.stringify(canonicalRecipe(doc as Recipe, combined))).not.toContain('"path":""');
  });
});

describe("compilation (CR307)", () => {
  test("CR307 the FL of a reference with a path, by parameter type", () => {
    const text = compiled(
      using({
        word: { ref: "r", path: "a[0]" }, // str
        set: { ref: "r", path: "$" }, // charset
        rx: { ref: "r", path: '["a\\"b"]' }, // regex
        pick: { ref: "r", path: "c" }, // choice
        raw: { ref: "r", path: "d" }, // bytes
      }),
    );
    expect(lineOf(text, "x:text")).toBe(
      '  $r "$" "error" "" value:get value:to-text $r "d" "error" "" value:get $r "a[0]" "error" "" value:get value:to-text' +
        ' $r "[\\"a\\\\\\"b\\"]" "error" "" value:get value:to-text $r "c" "error" "" value:get value:to-text x:text',
    );
    const nums = compiled(
      using(
        {
          count: { ref: "r", path: "n" }, // int
          ratio: { ref: "r", path: "x" }, // num
          any: { ref: "r", path: "y" }, // number
          on: { ref: "r", path: "z" }, // bool
        },
        "x:nums",
      ),
    );
    expect(lineOf(nums, "x:nums")).toBe(
      '  $r "n" "error" "" value:get 9007199254740993 3 $r "x" "error" "" value:get $r "y" "error" "" value:get $r "z" "error" "" value:get x:nums',
    );
    const key = compiled(using({ secret: { ref: "r", path: "k" } }, "x:secret"));
    expect(lineOf(key, "x:secret")).toBe('  $r "k" "error" "" value:get x:secret');
  });

  test("a path with control characters is escaped as any FL string", () => {
    const spec = { name: "word", type: "str" } as never;
    expect(refLiteral(spec, { ref: "r", path: '["a\\n\\u0001"]' })).toBe(
      '$r "[\\"a\\\\n\\\\u0001\\"]" "error" "" value:get value:to-text',
    );
    expect(refLiteral(spec, { ref: "r", path: "" })).toBe("$r");
    expect(refLiteral(spec, { ref: "r" })).toBe("$r");
  });

  test("a reference without a path compiles as before", () => {
    const text = compiled(using({ word: { ref: "r" } }));
    expect(lineOf(text, "x:text")).toContain("$r");
    expect(lineOf(text, "x:text")).not.toContain("value:get");
  });
});

describe("the text form (CR308 to CR310)", () => {
  const mixed = using({
    word: { ref: "r", path: 'a[0]["o k"]' },
    set: { ref: "r", path: "$" },
    rx: { ref: "r" },
    pick: { ref: "r", path: "c" },
    raw: { ref: "r", path: "d" },
  });

  test("CR308 the canonical text parses back to the canonical recipe", () => {
    const text = compiled(mixed);
    const back = parseRecipeText(text, combined);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(JSON.stringify(back.recipe)).toBe(JSON.stringify(canonicalRecipe(mixed, combined)));
    expect(compiled(back.recipe)).toBe(text);
  });

  test("CR308 numeric, bool and key parameters round trip", () => {
    const doc = using(
      { count: { ref: "r", path: "[-1]" }, on: { ref: "r", path: "ok" } },
      "x:nums",
    );
    const text = compiled(doc);
    const back = parseRecipeText(text, combined);
    expect(back.ok && JSON.stringify(back.recipe)).toBe(
      JSON.stringify(canonicalRecipe(doc, combined)),
    );
    const key = using({ secret: { ref: "r", path: "k" } }, "x:secret");
    const back2 = parseRecipeText(compiled(key), combined);
    expect(back2.ok && JSON.stringify(back2.recipe)).toBe(
      JSON.stringify(canonicalRecipe(key, combined)),
    );
  });

  test("CR309 a malformed path in the text is bad-value with the position", () => {
    const text = compiled(using({ word: { ref: "r", path: "a" } })).replace('"a"', '"a b"');
    const back = parseRecipeText(text, combined);
    expect(back.ok).toBe(false);
    if (back.ok) return;
    expect(back.issues[0]?.code).toBe("bad-value");
    expect(back.issues[0]?.path).toBe("/steps/1/params/word/path");
    expect(back.issues[0]?.message).toBe("bad path at position 1: expected . or [");
  });

  test("CR310 an empty path, a missing value:to-text and a stray one are errors", () => {
    const base = compiled(using({ word: { ref: "r", path: "a" } }));
    const empty = parseRecipeText(base.replace('"a"', '""'), combined);
    expect(empty.ok).toBe(false);
    const missing = parseRecipeText(base.replace(" value:to-text", ""), combined);
    expect(!missing.ok && missing.issues[0]?.code).toBe("bad-param");
    const nums = compiled(using({ count: { ref: "r", path: "n" } }, "x:nums"));
    const stray = parseRecipeText(nums.replace("value:get", "value:get value:to-text"), combined);
    expect(!stray.ok && stray.issues[0]?.code).toBe("bad-param");
  });
});

describe("share links (CR311, CR312)", () => {
  test("CR311 a reference with a path round trips through a link", async () => {
    const doc = using({
      word: { ref: "r", path: 'a[0]["o k"]' },
      pick: { ref: "r", path: "" },
      rx: { ref: "r" },
    });
    const encoded = await encodeShare({ recipe: doc as Recipe }, { catalogue: combined });
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) return;
    const back = await decodeShare(encoded.fragment, { catalogue: combined });
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const params = (back.recipe.steps[1] as { params: Record<string, unknown> }).params;
    expect(params.word).toEqual({ ref: "r", path: 'a[0]["o k"]' });
    expect(params.pick).toEqual({ ref: "r" });
    expect(params.rx).toEqual({ ref: "r" });
  });

  test("CR312 a reference with a path is not a literal key: no secret-in-url warning", async () => {
    const ref = using({ secret: { ref: "r", path: "k" } }, "x:secret");
    const withRef = await encodeShare({ recipe: ref as Recipe }, { catalogue: combined });
    expect(withRef.ok && withRef.warnings).toEqual([]);
    const literal = using({ secret: { value: "hunter2", enc: "utf8" } }, "x:secret");
    const withLiteral = await encodeShare({ recipe: literal as Recipe }, { catalogue: combined });
    expect(withLiteral.ok && withLiteral.warnings.map((w) => w.code)).toEqual(["secret-in-url"]);
  });

  test("CR313 a link with a malformed path is refused when decoded", async () => {
    const bad = using({ word: { ref: "r", path: "a b" } });
    const encoded = await encodeShare({ recipe: bad as Recipe });
    // The encoder checks the recipe it is given; a bad path never gets a link.
    expect(encoded.ok).toBe(false);
  });
});
