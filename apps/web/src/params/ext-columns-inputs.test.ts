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
import type { BakeResult } from "@forge/worker";
import { describe, expect, test } from "vitest";
import { inputsFor } from "./ext-check.js";

const recipe = {
  forge: 1,
  steps: [
    { kind: "op", op: "csv:parse" },
    {
      kind: "op",
      op: "relix:theta-join",
      pipe: "left",
      right: { steps: [{ kind: "op", op: "relix:input", params: { tab: "customers.csv" } }] },
    },
  ],
} as unknown as Recipe;
const id = [{ name: "id", type: "num" }];
const name = [{ name: "name", type: "str" }];
const result = (steps: unknown[]) => ({ ok: true, steps }) as unknown as BakeResult;

describe("inputsFor a binary step", () => {
  test("gives both inputs, named by their headings, a relation's schema as a table's", () => {
    const r = result([
      { path: "/steps/0", out: { tag: "ext", schema: id } },
      { path: "/steps/1/right/steps/0", out: { tag: "ext", kind: "relation", schema: name } },
    ]);
    expect(inputsFor(recipe, "/steps/1", r)).toEqual([
      { name: "Left: from step 1", schema: id },
      { name: "Right: customers.csv", schema: name },
    ]);
  });

  test("an input whose columns are not known has no schema, and the other keeps its own", () => {
    const r = result([{ path: "/steps/0", out: { tag: "ext", schema: id } }]);
    expect(inputsFor(recipe, "/steps/1", r)).toEqual([
      { name: "Left: from step 1", schema: id },
      { name: "Right: customers.csv" },
    ]);
  });
});
