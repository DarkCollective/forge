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

/* The grid form of a matrix: it takes the cells the kind takes, and writes a text that reads back as the same matrix. */
import { registerExtKind } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { cplxKind } from "../src/kinds/cplx/kind.js";
import { matrixText, parseMatrix } from "../src/kinds/matrix/payload.js";
import { ratKind } from "../src/kinds/rat/kind.js";
import page from "../src/page.js";
import { matrixFormat as format } from "../src/page/helpers/matrix-grid.js";
import { createRng } from "./helpers/rng.js";

beforeAll(() => {
  registerExtKind(ratKind);
  registerExtKind(cplxKind);
});

const takes = (cell: string): boolean => {
  try {
    const p = parseMatrix(`[[${cell}]]`);
    return p.rows === 1 && p.cols === 1;
  } catch {
    return false;
  }
};
const clean = (cell: string): boolean => format.issues({ rows: [[cell]] }).length === 0;

describe("cells", () => {
  test("a cell is refused exactly when the kind refuses it", () => {
    const cells =
      "0 -0 5 -5 +5 007 1/2 -7/2 4/2 1/0 0/1 1/01 1/00 1/-2 1.5 .5 5. 1e5 1E-3 1e999 -1e999i 1e-999 i -i 2i 3+4i 3-i 1/2+3/4i 1.5-2e3i 1e5+1e999i 3+4 3i+4 --1 1,5 x 1/2/3 1+ +i 1i2 1e e5 1e+ 1/2i 1/0i 1.2.3".split(
        " ",
      );
    for (const cell of cells) expect(clean(cell), cell).toBe(takes(cell));
    const rng = createRng(7);
    const signs = [..."0123456789", ..."0123", ..."+-/.eEi+-/.i"];
    for (let n = 0; n < 20_000; n++) {
      const length = 1 + rng.int(0, 6);
      const cell = Array.from({ length }, () => signs[rng.int(0, signs.length - 1)]).join("");
      expect(clean(cell), cell).toBe(takes(cell));
    }
  });
  test("two numbers in a cell, a bracket and a word are refused with their place", () => {
    for (const cell of ["1 2", "1,2", "[1]", "x", "$1"]) {
      expect(format.issues({ rows: [["1", cell]] })).toMatchObject([
        { severity: "error", row: 0, column: 1 },
      ]);
    }
  });
});

describe("texts", () => {
  const read = (text: string): unknown => {
    const r = format.read(text);
    return r.ok ? r.grid : r.message;
  };
  test("reads both spellings", () => {
    const rows = [
      ["1", "2"],
      ["3", "4+i"],
    ];
    expect(read(" [[1, 2], [3 4+i]]\n")).toEqual({ rows });
    expect(read("[\n [1,2],\n [3,4+i]\n]")).toEqual({ rows });
    expect(read("[1 2, 3]")).toEqual({ rows: [["1", "2", "3"]], style: "vector" });
    expect(read("[1, 2; 3]")).toBe("Type numbers, commas and [ ] only.");
  });
  test("writes a text that is the same matrix", () => {
    for (const text of [
      "[[1, 2], [3, 4]]",
      "[1 2 3]",
      "[[1/2, -3.5], [2-i, 1e20]]",
      "[[7]]",
      "[7]",
    ]) {
      const r = format.read(text);
      if (!r.ok) throw new Error(r.message);
      expect(matrixText(parseMatrix(format.write(r.grid)), 1000)).toBe(
        matrixText(parseMatrix(text), 1000),
      );
    }
  });
  test("a vector with a second row is a matrix, an empty cell is 0, no cells is no text", () => {
    expect(
      format.write({
        rows: [
          ["1", ""],
          [" ", "2"],
        ],
        style: "vector",
      }),
    ).toBe("[[1, 0], [0, 2]]");
    expect(
      format.issues({
        rows: [
          ["1", ""],
          [" ", "2"],
        ],
      }),
    ).toEqual([{ severity: "note", message: "2 empty cells are written as 0." }]);
    expect(format.write({ rows: [] })).toBe("");
  });
});

test("the helper of a matrix parameter has the grid", () => {
  const helper = page.helpers["matrix"]?.() as unknown as { grid(): unknown };
  expect(helper.grid()).toBe(format);
});
