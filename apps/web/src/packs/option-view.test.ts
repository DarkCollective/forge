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
import type { Recipe } from "@forge/recipe";
import { describe, expect, it } from "vitest";
import {
  activeOptions,
  changedKeys,
  optionPacks,
  optionsButtonName,
  optionValue,
  promoteOptionsNote,
} from "./option-view.js";
import type { OptionPack } from "./option-view.js";

const PACKS: readonly OptionPack[] = [
  {
    id: "a",
    name: "A",
    options: [
      {
        key: "a.unit",
        label: "Unit",
        type: "choice",
        choices: ["x", "y"],
        default: "x",
      },
      { key: "a.wide", label: "Wide results", type: "toggle", default: true },
    ],
  },
  { id: "b", name: "B", options: [] },
];

const recipe = (options?: Record<string, string | boolean>): Recipe =>
  ({ forge: 1, ...(options === undefined ? {} : { options }), steps: [] }) as unknown as Recipe;

describe("the option view", () => {
  it("lists only enabled packs that declare options", () => {
    expect(optionPacks(PACKS, ["a", "b"]).map((p) => p.id)).toEqual(["a"]);
    expect(optionPacks(PACKS, ["b"])).toEqual([]);
  });

  it("reads a value or its default, and counts what differs", () => {
    const r = recipe({ "a.wide": false, "a.unit": "x" });
    expect(optionValue(recipe(), PACKS[0]!.options[0]!)).toBe("x");
    expect(optionValue(r, PACKS[0]!.options[1]!)).toBe(false);
    expect(changedKeys(r, PACKS[0]!)).toEqual(["a.wide"]);
    expect(optionsButtonName("A", 0)).toBe("A");
    expect(optionsButtonName("A", 1)).toBe("A, 1 option changed");
    expect(optionsButtonName("A", 2)).toBe("A, 2 options changed");
  });

  it("names non-default options by label, and those of an off or unknown pack by key", () => {
    const r = recipe({ "a.unit": "y", "a.wide": false, "z.q": "1" });
    expect(activeOptions(r, PACKS, ["a"])).toEqual(["Unit: y", "Wide results: off", "z.q: 1"]);
    expect(activeOptions(r, PACKS, [])).toEqual(["a.unit: y", "a.wide: off", "z.q: 1"]);
    expect(activeOptions(recipe({ "a.unit": "x" }), PACKS, ["a"])).toEqual([]);
    expect(activeOptions(recipe(), PACKS, ["a"])).toEqual([]);
  });

  it("says in the promote note that a word does not keep the options", () => {
    expect(promoteOptionsNote([])).toBe("");
    expect(promoteOptionsNote(["Unit: y"])).toBe(
      "The word does not keep the pipeline's options (Unit: y). It uses the options of the pipeline that runs it.",
    );
  });
});
