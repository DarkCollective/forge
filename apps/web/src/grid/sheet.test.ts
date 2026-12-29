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
import {
  SheetHistory,
  blankSheet,
  deleteColumn,
  deleteRow,
  gridOf,
  insertColumn,
  insertRow,
  isBlankSheet,
  pasteBlock,
  placeText,
  setCell,
  setNamed,
  shapeText,
  sheetOf,
} from "./sheet.js";

const two = sheetOf({
  names: ["a", "b"],
  rows: [
    ["1", "2"],
    ["3", "4"],
  ],
});

describe("the grid of a sheet", () => {
  test("a blank sheet stands for nothing, and only the used part of it counts", () => {
    const blank = blankSheet(true);
    expect(isBlankSheet(blank)).toBe(true);
    expect(gridOf(blank)).toEqual({ names: [], rows: [] });
    const used = setCell(
      setCell(blankSheet(false), { row: 1, column: 1 }, "x"),
      { row: 0, column: 0 },
      " ",
    );
    expect(gridOf(used)).toEqual({
      rows: [
        [" ", ""],
        ["", "x"],
      ],
    });
  });
  test("blank rows and columns that the text had stay", () => {
    const grid = {
      names: ["a", ""],
      rows: [
        ["1", ""],
        ["", ""],
      ],
    };
    expect(gridOf(sheetOf(grid))).toEqual(grid);
  });
  test("a short row is filled up, and the style is kept", () => {
    expect(gridOf(sheetOf({ rows: [["1"], ["2", "3"]], style: "x" }))).toEqual({
      rows: [
        ["1", ""],
        ["2", "3"],
      ],
      style: "x",
    });
  });
});

describe("edits", () => {
  test("setting a cell to its own text is no change", () => {
    expect(setCell(two, { row: 0, column: 0 }, "1")).toBe(two);
    expect(setCell(two, { row: -1, column: 1 }, "c").names).toEqual(["a", "c"]);
    expect(setCell(two, { row: 9, column: 0 }, "x")).toBe(two);
  });
  test("rows and columns that are added count although blank; an offered row does not", () => {
    expect(gridOf(insertRow(two, 1)).rows).toEqual([
      ["1", "2"],
      ["", ""],
      ["3", "4"],
    ]);
    expect(gridOf(insertRow(two, 2)).rows).toHaveLength(3);
    expect(gridOf(insertRow(two, 2, false)).rows).toHaveLength(2);
    const wide = gridOf(insertColumn(two, 2));
    expect(wide.names).toEqual(["a", "b", ""]);
    expect(wide.rows[0]).toEqual(["1", "2", ""]);
  });
  test("deleting: the last column stays, all rows can go", () => {
    const one = deleteColumn(two, 0);
    expect(gridOf(one)).toEqual({ names: ["b"], rows: [["2"], ["4"]] });
    expect(deleteColumn(one, 0)).toBe(one);
    expect(gridOf(deleteRow(deleteRow(two, 0), 0))).toEqual({ names: ["a", "b"], rows: [] });
    expect(deleteRow(two, -1)).toBe(two);
  });
  test("names become the first row and come back", () => {
    const plain = setNamed(two, false);
    expect(gridOf(plain).rows).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
    expect(gridOf(setNamed(plain, true))).toEqual(gridOf(two));
    expect(gridOf(setNamed(blankSheet(true), false))).toEqual({ rows: [] });
  });
  test("a pasted block grows the sheet, and on the names its first row is names", () => {
    const g = gridOf(pasteBlock(two, { row: 1, column: 1 }, [["x", "y"], ["z"]]));
    expect(g).toEqual({
      names: ["a", "b", ""],
      rows: [
        ["1", "2", ""],
        ["3", "x", "y"],
        ["", "z", ""],
      ],
    });
    const n = gridOf(
      pasteBlock(blankSheet(true), { row: -1, column: 0 }, [
        ["p", "q"],
        ["1", "2"],
      ]),
    );
    expect(n).toEqual({ names: ["p", "q"], rows: [["1", "2"]] });
  });
});

test("words", () => {
  expect(shapeText(gridOf(two))).toBe("2 rows, 2 columns");
  expect(shapeText({ rows: [["1"]] })).toBe("1 row, 1 column");
  expect(shapeText({ rows: [] })).toBe("0 rows, 0 columns");
  const at = (row: number, column: number) => ({
    severity: "note" as const,
    message: "",
    row,
    column,
  });
  expect(placeText(two, at(1, 1))).toBe("Row 2, b");
  expect(placeText(two, at(-1, 0))).toBe("Name of column 1");
  expect(placeText(blankSheet(false), at(0, 2))).toBe("Row 1, column 3");
  expect(placeText(two, { severity: "note", message: "" })).toBe("");
});

describe("undo", () => {
  test("typing in one cell is one step; another cell, or a stop, starts the next", () => {
    const h = new SheetHistory(two);
    const type = (text: string, column: number): void => {
      h.push(setCell(h.sheet, { row: 0, column }, text), `0:${column}`);
    };
    type("x", 0);
    type("xy", 0);
    type("z", 1);
    expect(h.undo()).toBe(true);
    expect(h.sheet.rows[0]).toEqual(["xy", "2"]);
    expect(h.undo()).toBe(true);
    expect(h.sheet).toBe(two);
    expect(h.undo()).toBe(false);
    h.redo();
    h.redo();
    expect(h.redo()).toBe(false);
    expect(h.sheet.rows[0]).toEqual(["xy", "z"]);
    h.settle();
    type("zz", 1);
    h.undo();
    expect(h.sheet.rows[0]).toEqual(["xy", "z"]);
  });
  test("a change after an undo drops the redo; no change is no step", () => {
    const h = new SheetHistory(two);
    expect(h.push(two)).toBe(false);
    h.push(deleteRow(two, 0));
    h.undo();
    h.push(deleteRow(two, 1));
    expect(h.canRedo).toBe(false);
  });
});
