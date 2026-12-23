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
import { createActions, createAppStore } from "./actions.js";
import { DEFAULT_LAYOUT } from "./layout.js";
import { removeRecipeOptions, setRecipeOption } from "./option-ops.js";

const base = { forge: 1, name: "n", steps: [] } as unknown as Recipe;

describe("setRecipeOption", () => {
  it("adds a non-default value, with options before steps and the keys sorted", () => {
    const a = setRecipeOption(base, "math.mode", "approx", "exact");
    const b = setRecipeOption(a, "math.angle", "deg", "rad");
    expect(JSON.stringify(b)).toBe(
      '{"forge":1,"name":"n","options":{"math.angle":"deg","math.mode":"approx"},"steps":[]}',
    );
  });

  it("removes the key at the default, and the empty object with it", () => {
    const a = setRecipeOption(base, "math.complex", false, true);
    expect(a.options).toEqual({ "math.complex": false });
    const b = setRecipeOption(a, "math.complex", true, true);
    expect(JSON.stringify(b)).toBe(JSON.stringify(base));
  });

  it("returns the same recipe when nothing changes", () => {
    expect(setRecipeOption(base, "math.angle", "rad", "rad")).toBe(base);
    const a = setRecipeOption(base, "math.angle", "deg", "rad");
    expect(setRecipeOption(a, "math.angle", "deg", "rad")).toBe(a);
  });

  it("keeps a key whose default it does not know", () => {
    expect(setRecipeOption(base, "x.y", "z", undefined).options).toEqual({ "x.y": "z" });
  });
});

describe("removeRecipeOptions", () => {
  it("removes several keys at once and ignores keys that are not there", () => {
    const a = {
      forge: 1,
      options: { "math.angle": "deg", "math.mode": "approx" },
      steps: [],
    } as unknown as Recipe;
    expect(removeRecipeOptions(a, ["math.angle", "math.mode"]).options).toBeUndefined();
    expect(removeRecipeOptions(a, ["math.complex"])).toBe(a);
    expect(removeRecipeOptions(base, ["math.angle"])).toBe(base);
  });
});

describe("the option actions", () => {
  const make = () => {
    const store = createAppStore({ layout: DEFAULT_LAYOUT, theme: "light" });
    const actions = createActions(store, false);
    actions.setPacks({
      index: {
        vocabs: new Map(),
        enabled: new Set(["math"]),
        optionDecls: [
          { key: "math.angle", pack: "math", type: "choice", default: "rad" },
          { key: "math.mode", pack: "math", type: "choice", default: "exact" },
        ],
      },
    });
    return { store, actions };
  };

  it("setOption is one undo step per change, and none when the value is the same", () => {
    const { store, actions } = make();
    actions.setOption("math.angle", "rad");
    expect(store.get().history.past).toHaveLength(0);
    actions.setOption("math.angle", "deg");
    actions.setOption("math.angle", "deg");
    expect(store.get().history.past).toHaveLength(1);
    actions.setOption("math.angle", "rad");
    expect(store.get().recipe.options).toBeUndefined();
    actions.undo();
    expect(store.get().recipe.options).toEqual({ "math.angle": "deg" });
    actions.redo();
    expect(store.get().recipe.options).toBeUndefined();
  });

  it("resetOptions takes all of them out in one undo step", () => {
    const { store, actions } = make();
    actions.setOption("math.angle", "deg");
    actions.setOption("math.mode", "approx");
    actions.resetOptions(["math.angle", "math.mode"]);
    expect(store.get().recipe.options).toBeUndefined();
    actions.undo();
    expect(store.get().recipe.options).toEqual({ "math.angle": "deg", "math.mode": "approx" });
  });
});
