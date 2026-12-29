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
import { describe, expect, test } from "vitest";
import type { GridFormat } from "../packs/page-types.js";
import {
  csvFormat,
  inputFormats,
  looksNamed,
  parseDelimited,
  pastedBlock,
  tsvFormat,
} from "./delimited.js";

const rows = (text: string, d: "," | "\t" | ";" = ","): unknown => {
  const r = parseDelimited(text, d);
  return r.ok ? r.rows : r.message;
};

describe("parseDelimited", () => {
  test("rows, quotes, line ends", () => {
    expect(rows("")).toEqual([]);
    expect(rows("a,b\r\n1,2\r\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(rows('"x, ""y""\nz",')).toEqual([['x, "y"\nz', ""]]);
    expect(rows("a\n\nb")).toEqual([["a"], [""], ["b"]]);
    expect(rows('5" pipe,1')).toEqual([['5" pipe', "1"]]);
  });
  test("a quote that goes wrong says where", () => {
    expect(rows('a\n"b')).toBe("The quote on line 2 is not closed.");
    expect(rows('"a"b')).toBe("There is text after a closing quote on line 1.");
  });
});

test("looksNamed", () => {
  expect(
    looksNamed([
      ["a", "b"],
      ["1", "2"],
    ]),
  ).toBe(true);
  expect(looksNamed([["a", "b"]])).toBe(false);
  expect(
    looksNamed([
      ["a", "a"],
      ["1", "2"],
    ]),
  ).toBe(false);
  expect(
    looksNamed([
      ["a", ""],
      ["1", "2"],
    ]),
  ).toBe(false);
  expect(
    looksNamed([
      ["a", "-1,5"],
      ["1", "2"],
    ]),
  ).toBe(false);
});

describe("pastedBlock", () => {
  test("one cell is the browser's", () => {
    expect(pastedBlock("hello, world")).toBeUndefined();
    expect(pastedBlock("")).toBeUndefined();
  });
  test("a spreadsheet's block", () => {
    expect(pastedBlock('1\t2\r\n"a\nb"\t\r\n')).toEqual([
      ["1", "2"],
      ["a\nb", ""],
    ]);
    expect(pastedBlock('"x\t2')).toEqual([['"x', "2"]]);
  });
  test("lines are a column, unless every line has the same commas", () => {
    expect(pastedBlock("1\n2\n")).toEqual([["1"], ["2"]]);
    expect(pastedBlock("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(pastedBlock("one, two\nthree")).toEqual([["one, two"], ["three"]]);
    expect(pastedBlock('"a\nb"')).toEqual([["a\nb"]]);
  });
});

describe("the CSV and TSV formats", () => {
  const again = (f: GridFormat, text: string): string => {
    const r = f.read(text);
    if (!r.ok) throw new Error(r.message);
    return f.write(r.grid);
  };
  test("an unchanged text is written as it was", () => {
    for (const text of [
      "a,b\n1,2",
      "a,b\n1,2\n",
      "1,2\n3,4",
      'a;b\n"x;y";1,5',
      '"a, b",c\n1,',
      'x\n""\ny',
    ])
      expect(again(csvFormat, text)).toBe(text);
    expect(again(tsvFormat, "a\tb\n1\t2, 3\n")).toBe("a\tb\n1\t2, 3\n");
  });
  test("one format to the other", () => {
    const r = csvFormat.read('a;b\n"x;y";1,5\n');
    if (!r.ok) throw new Error(r.message);
    expect(tsvFormat.write(r.grid)).toBe("a\tb\nx;y\t1,5\n");
    const t = tsvFormat.read("a\tb\nx,y\t1");
    if (!t.ok) throw new Error(t.message);
    expect(csvFormat.write(t.grid)).toBe('a,b\n"x,y",1');
    // The style of another kind of format says nothing here.
    expect(csvFormat.write({ rows: [["1", "2"]], style: "vector" })).toBe("1,2");
  });
  test("short rows are said, JSON is refused", () => {
    const r = csvFormat.read("a,b\n1\n2,3");
    expect(r.ok && r.note).toBe(
      "One row was shorter than the others. It has empty cells at its end.",
    );
    expect(csvFormat.read('[{"a": 1}]')).toEqual({
      ok: false,
      message: "This is JSON, not a table.",
    });
  });
});

test("inputFormats: the matrix when the text is one, tabs, else CSV", () => {
  const matrix = {
    ...csvFormat,
    label: "Matrix",
    read: (t: string) =>
      t.startsWith("[[") ? { ok: true, grid: { rows: [] } } : { ok: false, message: "" },
  } as GridFormat;
  expect(inputFormats("[[1]]", matrix)).toMatchObject({ index: 2 });
  expect(inputFormats("", matrix)).toMatchObject({ index: 0 });
  expect(inputFormats("a\tb", matrix)).toMatchObject({ index: 1 });
  expect(inputFormats("[[1]]", undefined)).toMatchObject({ index: 0 });
  expect(inputFormats("[[1]]", undefined).formats).toHaveLength(2);
});
