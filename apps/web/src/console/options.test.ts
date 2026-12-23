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
import { consoleRunOptions, describeOptions } from "./options.js";

describe("consoleRunOptions", () => {
  const options = { "math.angle": "deg", "math.complex": false, "other.x": 2 };

  it("keeps the options of enabled packs only", () => {
    expect(consoleRunOptions(options, ["math", "qty"])).toEqual({
      "math.angle": "deg",
      "math.complex": false,
    });
  });

  it("is undefined when there is nothing to pass", () => {
    expect(consoleRunOptions(undefined, ["math"])).toBeUndefined();
    expect(consoleRunOptions({}, ["math"])).toBeUndefined();
    expect(consoleRunOptions(options, [])).toBeUndefined();
    expect(consoleRunOptions({ "math.angle": "deg" }, ["mat"])).toBeUndefined();
  });
});

describe("describeOptions", () => {
  it("lists the options by key, and is empty for none", () => {
    expect(describeOptions({ "math.mode": "approx", "math.angle": "deg" })).toBe(
      "math.angle deg, math.mode approx",
    );
    expect(describeOptions({ "math.complex": false })).toBe("math.complex false");
    expect(describeOptions(undefined)).toBe("");
  });
});
