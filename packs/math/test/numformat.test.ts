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
// calc:format-numbers against Python's decimal module (quantize, ROUND_HALF_UP): 300 random numbers, styles and digits.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { formatNumbers, type NumberStyle } from "../src/kernel/numformat.js";

const CASES = JSON.parse(
  readFileSync(new URL("./numformat-reference.json", import.meta.url), "utf8"),
) as readonly (readonly [string, NumberStyle, number, string])[];

describe("numbers in a style", () => {
  test("agree with the decimal module of Python", () => {
    const wrong = CASES.filter(
      ([text, style, digits, want]) => formatNumbers(text, { style, digits }) !== want,
    ).map(([text, style, digits, want]) => [text, style, digits, want]);
    expect(wrong).toEqual([]);
  });

  test("standard leaves the text alone", () => {
    const text = "4499999.999999999[Pa]";
    expect(formatNumbers(text, { style: "standard", digits: 0 })).toBe(text);
  });

  test("as values: quoted text stays, and a decimal stays one", () => {
    const show = (text: string): string =>
      formatNumbers(text, { style: "significant", digits: 4 }, { values: true });
    expect(show('{ "1.23456" 1.23456 "a \\" 1.23456" 7 }')).toBe(
      '{ "1.23456" 1.235 "a \\" 1.23456" 7 }',
    );
    expect(show("2.0000000000000004")).toBe("2.0");
    expect(show("2.0000000000000004[m]")).toBe("2[m]");
    expect(show('"1.23456')).toBe('"1.23456');
  });

  test("a long text takes one pass", () => {
    const text = "1.23456 ".repeat(100_000);
    expect(formatNumbers(text, { style: "fixed", digits: 1 }).length).toBe(400_000);
  });
});
