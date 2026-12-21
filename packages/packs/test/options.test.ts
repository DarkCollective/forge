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
/** Manifest `options` and `kinds[].tag` (WP M1.4, PACKS.md section 2.2, RECIPES.md section 3.1). */
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, test } from "vitest";
import schema from "../src/manifest.schema.json";
import { validateManifest, type KnownPack } from "../src/index.js";
import { structuralProblems } from "../src/structure.js";
import { validFiles } from "./corpus.js";

const ajvValidate = new Ajv2020({ strict: true }).compile(schema);
const base = (): Record<string, unknown> =>
  structuredClone(validFiles().find((f) => f.name === "valid/minimal.json")?.manifest) as Record<
    string,
    unknown
  >;
const withExtra = (extra: Record<string, unknown>): Record<string, unknown> => ({
  ...base(),
  ...extra,
});
const ANGLE = {
  key: "mathy.angle",
  label: "Angle unit",
  type: "choice",
  choices: ["rad", "deg"],
  default: "rad",
};
const TOGGLE = { key: "mathy.complex", label: "Complex results", type: "toggle", default: true };
const mathy = (extra: Record<string, unknown>): Record<string, unknown> => ({
  ...withExtra({ id: "mathy" }),
  ...extra,
});
const codes = (m: unknown, packs?: KnownPack[]): string[] => [
  ...new Set(validateManifest(m, packs === undefined ? {} : { packs }).problems.map((p) => p.code)),
];
const kind = (extra: Record<string, unknown> = {}) => ({
  name: "mykind",
  label: "My kind",
  viewer: false,
  paramHelper: false,
  ...extra,
});

describe("manifest options", () => {
  test("a manifest with a choice and a toggle is valid, by the validator and by Ajv", () => {
    const m = mathy({ options: [ANGLE, TOGGLE] });
    expect(validateManifest(m).problems).toEqual([]);
    expect(ajvValidate(m)).toBe(true);
  });

  test("the key must start with the pack id and a dot", () => {
    const m = mathy({ options: [{ ...ANGLE, key: "other.angle" }] });
    expect(codes(m)).toEqual(["option-key"]);
  });

  test("a key listed twice, or declared by another pack, is option-clash", () => {
    expect(codes(mathy({ options: [ANGLE, ANGLE] }))).toEqual(["option-clash"]);
    const other: KnownPack = {
      id: "other",
      vocabularies: [],
      kinds: [],
      options: ["mathy.angle"],
    };
    expect(codes(mathy({ options: [ANGLE] }), [other])).toEqual(["option-clash"]);
  });

  test("the default of a choice must be one of its choices", () => {
    expect(codes(mathy({ options: [{ ...ANGLE, default: "grad" }] }))).toEqual(["option-default"]);
  });

  test.each([
    ["a choice without choices", { ...ANGLE, choices: undefined }],
    ["a choice with a boolean default", { ...ANGLE, default: true }],
    ["a toggle with a text default", { ...TOGGLE, default: "yes" }],
    ["a toggle with choices", { ...TOGGLE, choices: ["a", "b"] }],
    ["one choice only", { ...ANGLE, choices: ["rad"], default: "rad" }],
    ["a repeated choice", { ...ANGLE, choices: ["rad", "rad"] }],
    ["an upper-case choice", { ...ANGLE, choices: ["Rad", "deg"], default: "deg" }],
    ["a key without a dot", { ...ANGLE, key: "mathyangle" }],
    ["an unknown member", { ...ANGLE, help: "x" }],
    ["an unknown type", { ...ANGLE, type: "number" }],
    ["no label", { ...ANGLE, label: undefined }],
  ])("%s is a schema problem, for the validator and for Ajv alike", (_n, option) => {
    const m = mathy({ options: [JSON.parse(JSON.stringify(option))] });
    expect(codes(m)).toEqual(["schema"]);
    expect(structuralProblems(m).length).toBeGreaterThan(0);
    expect(ajvValidate(m)).toBe(false);
  });

  test("at most 16 options", () => {
    const many = Array.from({ length: 17 }, (_, i) => ({ ...TOGGLE, key: `mathy.t${i}` }));
    expect(codes(mathy({ options: many }))).toEqual(["schema"]);
    expect(ajvValidate(mathy({ options: many }))).toBe(false);
  });
});

describe("kinds[].tag", () => {
  test("a tag is a lower-kebab name", () => {
    const m = withExtra({ kinds: [kind({ tag: "rat2" })] });
    expect(validateManifest(m).problems).toEqual([]);
    expect(ajvValidate(m)).toBe(true);
    const bad = withExtra({ kinds: [kind({ tag: "Rat" })] });
    expect(codes(bad)).toEqual(["schema"]);
    expect(ajvValidate(bad)).toBe(false);
  });

  test("a tag used twice, by another pack, or as a core kind name is tag-clash", () => {
    const two = withExtra({
      kinds: [kind({ tag: "rat2" }), kind({ name: "otherkind", tag: "rat2" })],
    });
    expect(codes(two)).toEqual(["tag-clash"]);
    const other: KnownPack = { id: "other", vocabularies: [], kinds: [], tags: ["rat2"] };
    expect(codes(withExtra({ kinds: [kind({ tag: "rat2" })] }), [other])).toEqual(["tag-clash"]);
    const named: KnownPack = { id: "other", vocabularies: [], kinds: ["rat2"] };
    expect(codes(withExtra({ kinds: [kind({ name: "ratioish", tag: "rat2" })] }), [named])).toEqual(
      ["tag-clash"],
    );
    expect(codes(withExtra({ kinds: [kind({ name: "ratioish", tag: "table" })] }))).toEqual([
      "tag-clash",
    ]);
  });
});
