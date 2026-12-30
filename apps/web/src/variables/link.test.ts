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

import { expect, it } from "vitest";
import { broughtBy } from "./link.js";
import type { Variable } from "./variable.js";

const five = '["int","5"]';

it("asks about what is new or different, and leaves out what is no value", () => {
  const own: Record<string, Variable> = {
    same: { name: "same", data: five, type: "int", text: "5" },
    other: { name: "other", data: '["int","6"]', type: "int", text: "6" },
  };
  const link = ["same", "other", "fresh"].map((name) => ({ name, data: five }));
  const brought = broughtBy([...link, { name: "bad", data: "[]" }], (name) => own[name]);
  expect(brought.map((b) => [b.variable.name, b.variable.text, b.mine?.text])).toEqual([
    ["other", "5", "6"],
    ["fresh", "5", undefined],
  ]);
});
