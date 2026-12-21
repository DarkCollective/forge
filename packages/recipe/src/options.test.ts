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
/** Pipeline options (format 1.4, RECIPES.md section 3.1 and Appendix E): cases CR401 to CR414. */
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, test } from "vitest";
import { combined, recipeOf } from "../test/helpers.js";
import { compileRecipe } from "./compile.js";
import { canonicalRecipe, normaliseRecipe } from "./normalise.js";
import schema from "./recipe.schema.json";
import { decodeShare, encodeShare } from "./share.js";
import { parseRecipeText } from "./text.js";
import type { CatalogueOptionView, CatalogueView, PackIndex, Recipe } from "./types.js";
import { packsUsed } from "./uses.js";
import { validateRecipe } from "./validate.js";

const DECLARED: readonly CatalogueOptionView[] = [
  { key: "math.angle", pack: "math", type: "choice", choices: ["rad", "deg"], default: "rad" },
  { key: "math.complex", pack: "math", type: "toggle", default: true },
];
const withOptions: CatalogueView = { ...combined, options: DECLARED };
const STEP = { kind: "op", op: "text:upper" };
const pipeline = (options: unknown): Recipe => recipeOf([STEP], { options });
const rows = (doc: unknown, catalogue: CatalogueView | null = withOptions, packs?: PackIndex) =>
  validateRecipe(doc, catalogue ?? undefined, {
    pins: "ignore",
    ...(packs === undefined ? {} : { packs }),
  }).issues.map((i) => `${i.severity} ${i.code} ${i.path}`);

describe("validation (CR401 to CR406)", () => {
  test("CR401 a declared option with a valid value is valid", () => {
    expect(rows(pipeline({ "math.angle": "deg", "math.complex": false }))).toEqual([]);
  });

  test("CR402 an option no pack declares is unknown-option", () => {
    expect(rows(pipeline({ "math.nope": "x" }))).toEqual([
      "error unknown-option /options/math.nope",
    ]);
  });

  test("CR403 a value outside the choices, or of the wrong type, is bad-option", () => {
    expect(rows(pipeline({ "math.angle": "grad" }))).toEqual([
      "error bad-option /options/math.angle",
    ]);
    expect(rows(pipeline({ "math.angle": true }))).toEqual([
      "error bad-option /options/math.angle",
    ]);
    expect(rows(pipeline({ "math.complex": "yes" }))).toEqual([
      "error bad-option /options/math.complex",
    ]);
    expect(rows(pipeline({ "math.complex": 1 }))).toEqual([
      "error bad-option /options/math.complex",
    ]);
  });

  test("CR404 an option of a known pack that is off is pack-not-enabled, as an op is", () => {
    const packs: PackIndex = {
      vocabs: new Map(),
      enabled: new Set(),
      options: new Map([["qty.angle", "qty"]]),
    };
    expect(rows(pipeline({ "qty.angle": "deg" }), withOptions, packs)).toEqual([
      "error pack-not-enabled /options/qty.angle",
    ]);
    expect(rows(pipeline({ "qty.other": "deg" }), withOptions, packs)).toEqual([
      "error unknown-option /options/qty.other",
    ]);
    const used = packsUsed(pipeline({ "qty.angle": "deg" }), packs);
    expect(used).toEqual([
      { pack: "qty", vocabs: [], paths: ["/options/qty.angle"], enabled: false },
    ]);
  });

  test("CR405 structure: keys, scalar values, an object, the limit", () => {
    expect(rows(pipeline({ Bad: "x" }), null)).toEqual(["error bad-value /options/Bad"]);
    expect(rows(pipeline({ "a.b": null }), null)).toEqual(["error type /options/a.b"]);
    expect(rows(pipeline({ "a.b": [1] }), null)).toEqual(["error type /options/a.b"]);
    expect(rows(pipeline([]), null)).toEqual(["error type /options"]);
    const many = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [`a.k${i}`, true]));
    expect(rows(pipeline(many), null)).toEqual(["error limit /options"]);
    expect(rows(pipeline({ "a.b": "x".repeat(65) }), null)).toEqual([
      "error bad-value /options/a.b",
    ]);
  });

  test("CR406 with no catalogue only the structure is checked", () => {
    expect(rows(pipeline({ "zzz.nothing": "v" }), null)).toEqual([]);
  });
});

describe("canonical form (CR407, CR408)", () => {
  test("CR407 keys are sorted, an empty object is omitted, a default is dropped with a catalogue", () => {
    const r = pipeline({ "math.complex": false, "math.angle": "deg" });
    expect(Object.keys(normaliseRecipe(r).options as object)).toEqual([
      "math.angle",
      "math.complex",
    ]);
    expect(normaliseRecipe(pipeline({}))).not.toHaveProperty("options");
    const c = canonicalRecipe(
      pipeline({ "math.angle": "rad", "math.complex": false }),
      withOptions,
    );
    expect(c.options).toEqual({ "math.complex": false });
    expect(canonicalRecipe(pipeline({ "math.angle": "rad" }), withOptions)).not.toHaveProperty(
      "options",
    );
    expect(Object.keys(canonicalRecipe(pipeline({ "math.angle": "deg" }), withOptions))).toEqual([
      "forge",
      "options",
      "steps",
    ]);
  });

  test("CR408 an option the catalogue does not declare is kept as written", () => {
    expect(canonicalRecipe(pipeline({ "zzz.x": "rad" }), withOptions).options).toEqual({
      "zzz.x": "rad",
    });
  });
});

describe("text form and share links (CR409 to CR412)", () => {
  const text = (r: Recipe): string => {
    const out = compileRecipe(r, withOptions, { pins: "ignore" });
    if (!out.ok) throw new Error(JSON.stringify(out.issues));
    return out.text;
  };

  test("CR409 the text carries one meta line per option, in key order, and parses back", () => {
    const r = pipeline({ "math.complex": false, "math.angle": "deg" });
    const t = text(r);
    expect(t).toContain('\\ option "math.angle" "deg"\n\\ option "math.complex" false\n: ');
    const back = parseRecipeText(t, withOptions);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.recipe).toEqual(canonicalRecipe(r, withOptions));
  });

  test("CR410 equal pipelines have equal text: a default-valued option does not appear", () => {
    expect(text(pipeline({ "math.angle": "rad" }))).toBe(text(recipeOf([STEP])));
  });

  test("CR411 a bad or repeated option line in the text is refused with its line", () => {
    const t = text(pipeline({ "math.angle": "deg" }));
    const twice = t.replace(
      '\\ option "math.angle" "deg"\n',
      '\\ option "math.angle" "deg"\n\\ option "math.angle" "rad"\n',
    );
    const a = parseRecipeText(twice, withOptions);
    expect(a.ok).toBe(false);
    const bad = parseRecipeText(t.replace('"deg"', "[1]"), withOptions);
    expect(bad.ok).toBe(false);
    const unknown = parseRecipeText(t.replace("math.angle", "math.nope"), withOptions);
    expect(unknown.issues.map((i) => i.code)).toContain("unknown-option");
  });

  test("CR412 a link round trip, and a pipeline without options has the v1.3 fragment", async () => {
    const r = pipeline({ "math.complex": false, "math.angle": "deg" });
    const enc = await encodeShare({ recipe: r }, { catalogue: withOptions });
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;
    const dec = await decodeShare(enc.fragment, { catalogue: withOptions });
    expect(dec.ok).toBe(true);
    if (dec.ok) expect(dec.recipe.options).toEqual({ "math.angle": "deg", "math.complex": false });
    const plain = await encodeShare({ recipe: recipeOf([STEP]) }, { catalogue: withOptions });
    const same = await encodeShare(
      { recipe: pipeline({ "math.angle": "rad" }) },
      { catalogue: withOptions },
    );
    expect(plain.ok && same.ok && same.fragment === plain.fragment).toBe(true);
    // an option of a pack that is off asks for the pack
    const packs: PackIndex = {
      vocabs: new Map(),
      enabled: new Set(),
      options: new Map([["qty.angle", "qty"]]),
    };
    const e2 = await encodeShare(
      { recipe: pipeline({ "qty.angle": "deg" }) },
      { catalogue: undefined },
    );
    expect(e2.ok).toBe(true);
    if (!e2.ok) return;
    const d2 = await decodeShare(e2.fragment, { catalogue: withOptions, packs });
    expect(d2.ok).toBe(false);
    if (!d2.ok) expect(d2.error.code).toBe("packs-needed");
  });
});

describe("an older reader (CR413, CR414)", () => {
  const v13 = JSON.parse(JSON.stringify(schema)) as { properties: Record<string, unknown> };
  delete v13.properties.options;
  const olderReader = new Ajv2020({ strict: true }).compile(v13);
  const current = new Ajv2020({ strict: true }).compile(schema);

  test("CR413 a reader without options in its schema rejects an options pipeline, never misreads it", () => {
    const doc = pipeline({ "math.angle": "deg" });
    expect(olderReader(doc)).toBe(false);
    expect(olderReader.errors?.[0]?.keyword).toBe("additionalProperties");
    expect(olderReader.errors?.[0]?.params).toMatchObject({ additionalProperty: "options" });
    expect(olderReader(recipeOf([STEP]))).toBe(true);
  });

  test("CR414 the schema and the validator agree on the structure of options", () => {
    const docs: [unknown, boolean][] = [
      [pipeline({ "math.angle": "deg", "a.b": true, "a.c": 3 }), true],
      [pipeline({}), true],
      [pipeline({ nodot: "x" }), false],
      [pipeline({ "A.b": "x" }), false],
      [pipeline({ "a.b": null }), false],
      [pipeline({ "a.b": {} }), false],
      [pipeline([]), false],
    ];
    for (const [doc, ok] of docs) {
      expect(current(doc), JSON.stringify(doc)).toBe(ok);
      expect(validateRecipe(doc).ok, JSON.stringify(doc)).toBe(ok);
    }
  });
});
