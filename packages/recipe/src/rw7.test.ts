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
// Pins that name an earlier hash (RECIPES-1.2.md section 9.2): the cases CR227 (the `previousHashes` half) and CR251.
import { describe, expect, test } from "vitest";
import { slotCatalogue } from "../test/helpers.js";
import { validateRecipe } from "./index.js";
import type { CatalogueView, PackIndex, PinPolicy, Recipe } from "./index.js";

const RELIX_ON: PackIndex = { vocabs: new Map([["relix", "relix"]]), enabled: new Set(["relix"]) };

const current = slotCatalogue.ops.find((o) => o.qname === "relix:select")?.hash as string;
const OLD_1 = "1".repeat(64);
const OLD_2 = "2".repeat(64);
const UNKNOWN = "ab".repeat(32);

/** The slot catalogue with `previousHashes` on `relix:select` (a pack op) and on `text:upper` (a core op). */
const withPrevious: CatalogueView = {
  ...slotCatalogue,
  ops: slotCatalogue.ops.map((o) =>
    o.qname === "relix:select" || o.qname === "text:upper"
      ? { ...o, previousHashes: [OLD_1, OLD_2] }
      : o,
  ),
};

const pinned = (op: string, hash: string): Recipe =>
  ({
    forge: 1,
    steps: [
      op === "relix:select"
        ? { kind: "op", op, params: { cond: "a = 1" }, hash }
        : { kind: "op", op, hash },
    ],
  }) as unknown as Recipe;

const rows = (recipe: Recipe, pins?: PinPolicy, cat: CatalogueView = withPrevious) =>
  validateRecipe(recipe, cat, { packs: RELIX_ON, ...(pins === undefined ? {} : { pins }) });

describe("CR227: a pin in previousHashes", () => {
  test("a pack op: a pin equal to the hash, in previousHashes, and unknown", () => {
    expect(rows(pinned("relix:select", current)).issues).toEqual([]);
    expect(rows(pinned("relix:select", OLD_1)).issues).toEqual([]);
    expect(rows(pinned("relix:select", OLD_2)).issues).toEqual([]);
    const unknown = rows(pinned("relix:select", UNKNOWN));
    expect(unknown.issues.map((i) => [i.code, i.severity])).toEqual([["hash-mismatch", "warning"]]);
    expect(unknown.issues[0]?.detail).toEqual({ expected: current, actual: UNKNOWN });
  });

  test("a core op behaves the same, and the pin of an `if` test too", () => {
    expect(rows(pinned("text:upper", OLD_1)).issues).toEqual([]);
    const test = {
      forge: 1,
      steps: [{ kind: "if", test: { kind: "op", op: "text:upper", hash: OLD_2 }, then: [] }],
    } as unknown as Recipe;
    expect(rows(test).issues.map((i) => i.code)).not.toContain("hash-mismatch");
  });

  test("an op without previousHashes, or with an empty list, is as before", () => {
    const empty: CatalogueView = {
      ...slotCatalogue,
      ops: slotCatalogue.ops.map((o) =>
        o.qname === "text:upper" ? { ...o, previousHashes: [] } : o,
      ),
    };
    for (const cat of [slotCatalogue, empty]) {
      const out = rows(pinned("text:upper", OLD_1), undefined, cat);
      expect(out.issues.map((i) => [i.code, i.severity])).toEqual([["hash-mismatch", "warning"]]);
    }
  });

  test("a previous hash of one op does not excuse the pin of another", () => {
    const other = slotCatalogue.ops.find((o) => o.qname === "text:lower");
    expect(other).toBeDefined();
    const cat: CatalogueView = {
      ...slotCatalogue,
      ops: slotCatalogue.ops.map((o) =>
        o.qname === "text:upper" ? { ...o, previousHashes: [OLD_1] } : o,
      ),
    };
    expect(rows(pinned("text:lower", OLD_1), undefined, cat).issues.map((i) => i.code)).toEqual([
      "hash-mismatch",
    ]);
  });
});

describe("CR251: the pin cases of CR227 under every policy", () => {
  test.each<[PinPolicy | undefined]>([[undefined], ["warn"], ["strict"], ["ignore"]])(
    "policy %s: a pin in previousHashes gives no issue and the recipe is ok",
    (pins) => {
      for (const hash of [current, OLD_1, OLD_2]) {
        const out = rows(pinned("relix:select", hash), pins);
        expect(out.issues).toEqual([]);
        expect(out.ok).toBe(true);
      }
    },
  );

  test("strict: an unknown pin is an error, and the recipe is not ok", () => {
    const out = rows(pinned("relix:select", UNKNOWN), "strict");
    expect(out.issues.map((i) => [i.code, i.severity])).toEqual([["hash-mismatch", "error"]]);
    expect(out.ok).toBe(false);
  });

  test("ignore: an unknown pin gives nothing", () => {
    expect(rows(pinned("relix:select", UNKNOWN), "ignore").issues).toEqual([]);
  });
});
