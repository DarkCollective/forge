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
import { describe, expect, it } from "vitest";
import { orderPacks } from "./order.js";

const ids = (xs: readonly { id: string }[]): string[] => xs.map((x) => x.id);

describe("orderPacks", () => {
  it("puts relix first and keeps the others in order", () => {
    expect(ids(orderPacks([{ id: "a" }, { id: "b" }, { id: "relix" }, { id: "c" }]))).toEqual([
      "relix",
      "a",
      "b",
      "c",
    ]);
  });
  it("keeps the order when relix is first or absent", () => {
    expect(ids(orderPacks([{ id: "relix" }, { id: "b" }]))).toEqual(["relix", "b"]);
    expect(ids(orderPacks([{ id: "b" }, { id: "a" }]))).toEqual(["b", "a"]);
    expect(orderPacks([])).toEqual([]);
  });
  it("does not change its input", () => {
    const input = [{ id: "a" }, { id: "relix" }];
    orderPacks(input);
    expect(ids(input)).toEqual(["a", "relix"]);
  });
});
