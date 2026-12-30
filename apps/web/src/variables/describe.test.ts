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
import { describeVariable, formulaText } from "./describe.js";

const json = (v: unknown): string => JSON.stringify(v);

describe("a variable of unknown origin", () => {
  it.each([
    [["int", "12"], "int", "12"],
    [["num", "0.5"], "num", "0.5"],
    [["bool", true], "bool", "true"],
    [["str", 'a"b'], "str", '"a\\"b"'],
    [["b64", "YWJj"], "bytes", "3 bytes"],
    [["ext", "matrix", "[[1,2]]"], "matrix", "[[1,2]]"],
    [
      [
        "list",
        [
          ["int", "1"],
          ["str", "x"],
        ],
      ],
      "list",
      '{ 1 "x" }',
    ],
    [["record", [["k", ["int", "1"]]]], "record", 'record{ "k" 1 }'],
  ])("%j", (saved, type, text) => {
    expect(describeVariable("A", json(saved))).toEqual({
      name: "A",
      data: json(saved),
      type,
      text,
    });
  });
  it("is refused when its text is no value", () => {
    const deep = (n: number): unknown => (n === 0 ? ["int", "1"] : ["list", [deep(n - 1)]]);
    for (const bad of [
      null,
      5,
      [],
      ["int", 1],
      ["int", "x"],
      ["num", ""],
      ["num", "1e999"],
      ["bool", "yes"],
      ["b64", "_"],
      ["ext", "matrix"],
      ["quot", "x"],
      ["list", "x"],
      ["list", [["int", "x"]]],
      ["record", [["k"]]],
      ["record", ["k"]],
      deep(40),
    ])
      expect(describeVariable("A", json(bad))).toBeNull();
    expect(describeVariable("A", "[")).toBeNull();
  });
  it("shows a long text cut", () => {
    expect(describeVariable("A", json(["ext", "sym", "x".repeat(900)]))?.text).toHaveLength(400);
  });
});

describe("the text of a value in a formula", () => {
  it.each([
    [["int", "12"], "12"],
    [["ext", "qty", "3[m]"], "3[m]"],
    [["ext", "rat", "1/2"], "1/2"],
    [["str", " x+1\n"], "x+1"],
    [["b64", "MTI"], "12"],
    [["b64", "/w"], null], // not text
    [["str", "a\nb"], null],
    [["str", "  "], null],
    [["ext", "matrix", "[[1]]"], null],
    [["bool", true], null],
    [["list", []], null],
    [["str", "x".repeat(5000)], null],
  ])("%j", (saved, text) => {
    expect(formulaText({ data: json(saved) })).toBe(text);
  });
  it("is none for a text that is no value", () => {
    expect(formulaText({ data: "[" })).toBeNull();
  });
});
