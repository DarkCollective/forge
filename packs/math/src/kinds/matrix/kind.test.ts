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

/*
 * The `matrix` kind itself (MATH.md sections 5.1, 5.4 and 5.6): conformance, the text form and its parser (round trips
 * over mixed cells, every error and its offset, hostile input), equality, the literal tag, the payload invariants, the
 * caps and the byte count. The methods are tested through a runtime in `test/matrix.test.ts`.
 */
import {
  DEFAULT_LIMITS,
  ForgeError,
  ext,
  int,
  kindConformance,
  num,
  registerExtKind,
} from "@forge/lang";
import type { Value } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { createRng, forAll } from "../../../test/helpers/rng.js";
import { RANK } from "@forge/packs/kernel";
import { cplxKind } from "../cplx/kind.js";
import { ratKind } from "../rat/kind.js";
import { matrixKind, matrixTag } from "./kind.js";
import {
  MAX_CELLS,
  MAX_CELLS_UNTRUSTED,
  MAX_SIDE,
  checkShape,
  matrixPayload,
  maxCellsOf,
  parseMatrix,
} from "./payload.js";
import type { MatrixPayload } from "./payload.js";

registerExtKind(ratKind);
registerExtKind(cplxKind);
registerExtKind(matrixKind);

const err = (f: () => unknown): ForgeError => {
  try {
    f();
  } catch (e) {
    return e as ForgeError;
  }
  throw new Error("expected an error");
};
const text = (p: MatrixPayload, max = 100_000): string => matrixKind.toText(p, max);
const offsetOf = (e: ForgeError): unknown => (e.detail as { offset?: number } | undefined)?.offset;
const grid = (rows: number, cols: number): string =>
  `[${Array.from({ length: rows }, () => `[${Array.from({ length: cols }, () => "1").join(", ")}]`).join(", ")}]`;

describe("the kind", () => {
  test("has the name, the rank and the tag of the manifest", () => {
    expect(matrixKind.kind).toBe("matrix");
    expect(matrixKind.rank).toBe(RANK.matrix);
    expect(matrixTag).toMatchObject({ tag: "matrix", kind: "matrix" });
  });

  test("passes kindConformance, with 60 cells of 10000 bits for the large sample", () => {
    const big = (1n << 10_000n) + 7n;
    const problems = kindConformance(matrixKind, {
      small: parseMatrix("[[1, 2], [3, 4]]"),
      large: matrixPayload(
        6,
        10,
        false,
        Array.from({ length: 60 }, () => int(big, 20_000)),
      ),
      other: parseMatrix("[[1, 2], [3, 5]]"),
      minBytes: (p) =>
        p.cells.reduce(
          (n, c) => n + (c.tag === "int" ? Math.ceil(BigInt(c.v).toString(2).length / 8) : 8),
          0,
        ),
      text: "[[1, 1/2], [2+i, 0.5]]",
    });
    expect(problems).toEqual([]);
    expect(
      kindConformance(matrixKind, {
        small: parseMatrix("[1 2 3]"),
        large: parseMatrix(grid(8, 8)),
        text: "[1 2/3 4]",
      }),
    ).toEqual([]);
  });

  test("sizeOf is the cached byte count and grows with the cells; the payload is frozen", () => {
    const small = parseMatrix("[[1, 2], [3, 4]]");
    const large = parseMatrix(grid(10, 10));
    expect(matrixKind.sizeOf(small)).toBe(small.bytes);
    expect(large.bytes).toBeGreaterThan(small.bytes * 10);
    expect(Object.isFrozen(small)).toBe(true);
    expect(Object.isFrozen(small.cells)).toBe(true);
  });
});

describe("the text form", () => {
  test("a matrix is [[a, b], [c, d]], a vector is [a b c]; a cell is in the text form of its kind", () => {
    expect(text(parseMatrix("[[1, 2], [3, 4]]"))).toBe("[[1, 2], [3, 4]]");
    expect(text(parseMatrix("[1 2 3]"))).toBe("[1 2 3]");
    expect(text(parseMatrix("[[1, 1/3, -2.5, 2+3i], [1e-7, -0.0, 1/2-3/4i, i]]"))).toBe(
      "[[1, 1/3, -2.5, 2+3i], [1e-7, -0.0, 1/2-3/4i, i]]",
    );
  });

  test("white space and commas are flexible on input, canonical on output", () => {
    const canon = "[[1, 2], [3, 4]]";
    for (const t of [
      "[[1,2],[3,4]]",
      "  [ [ 1 2 ] , [ 3   4 ] ]  ",
      "[[1 2], [3 4]]",
      "[\n[1,\t2],\n[3, 4]\n]",
    ]) {
      expect(text(parseMatrix(t)), t).toBe(canon);
    }
    expect(text(parseMatrix("[1, 2, 3]"))).toBe("[1 2 3]");
    expect(text(parseMatrix("[ 1,2 ,3 ]"))).toBe("[1 2 3]");
  });

  test("a one-row matrix and a vector are different; a column and a 1x1 are matrices", () => {
    expect(parseMatrix("[[1, 2, 3]]").vector).toBe(false);
    expect(parseMatrix("[1 2 3]").vector).toBe(true);
    expect(parseMatrix("[[1], [2]]")).toMatchObject({ rows: 2, cols: 1, vector: false });
    expect(parseMatrix("[[5]]")).toMatchObject({ rows: 1, cols: 1, vector: false });
    expect(parseMatrix("[5]")).toMatchObject({ rows: 1, cols: 1, vector: true });
  });

  test("cells read from text are demoted, the matrix is not", () => {
    const p = parseMatrix("[[4/2, 3+0i, 0.0+0.0i, 1/2]]");
    expect(p.cells.map((c) => (c.tag === "ext" ? c.kind : c.tag))).toEqual([
      "int",
      "int",
      "num",
      "rat",
    ]);
    expect(text(p)).toBe("[[2, 3, 0.0, 1/2]]");
    expect(text(parseMatrix("[[-0]]"))).toBe("[[0]]");
  });

  test("a num is always written with a point or an exponent, so the text keeps the cell kind", () => {
    const p = parseMatrix("[[2.0, 1e21, 5e-324]]");
    expect(p.cells.every((c) => c.tag === "num")).toBe(true);
    expect(parseMatrix(text(p)).cells).toEqual(p.cells);
  });

  test("a cut text ends with ... and respects max", () => {
    const p = parseMatrix(grid(10, 10));
    for (const max of [0, 1, 3, 4, 10, 50]) {
      const t = text(p, max);
      expect(t.length).toBeLessThanOrEqual(max);
      if (max > 3) expect(t.endsWith("...")).toBe(true);
    }
    expect(text(p, 100_000).endsWith("]]")).toBe(true);
  });

  test("writing a large matrix with a small max does not build the whole text", () => {
    const big = parseMatrix(grid(64, 64));
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) text(big, 32);
    expect(performance.now() - t0).toBeLessThan(500);
  });

  test("round trip over seeded mixed matrices and vectors", () => {
    forAll(
      7,
      80,
      (rng) => {
        const vector = rng.bool();
        const rows = vector ? 1 : rng.int(1, 4);
        const cols = rng.int(1, 5);
        const cell = (): string => {
          switch (rng.int(0, 4)) {
            case 0:
              return String(rng.int(-99, 99));
            case 1:
              return `${rng.int(-9, 9)}/${rng.int(2, 9)}`;
            case 2:
              return `${rng.int(-9, 9)}.${rng.int(0, 99)}`;
            case 3:
              return `${rng.int(-9, 9)}${rng.bool() ? "+" : "-"}${rng.int(1, 9)}i`;
            default:
              return `${rng.int(1, 9)}/${rng.int(2, 9)}-${rng.int(1, 9)}/${rng.int(2, 9)}i`;
          }
        };
        const body = (n: number): string =>
          Array.from({ length: n }, cell).join(vector ? " " : ", ");
        return vector
          ? `[${body(cols)}]`
          : `[${Array.from({ length: rows }, () => `[${body(cols)}]`).join(", ")}]`;
      },
      (src) => {
        const a = parseMatrix(src);
        const b = parseMatrix(text(a));
        expect(matrixKind.equals(a, b)).toBe(true);
        expect(text(b)).toBe(text(a));
      },
    );
  });
});

describe("text errors: E_COERCE at the first offending character", () => {
  const cases: readonly [string, number][] = [
    ["", 0],
    ["1 2", 0],
    ["[", 1],
    ["[]", 1],
    ["[ ]", 2],
    ["[[]]", 1],
    ["[[1, 2], [3]]", 9],
    ["[[1, 2], [3, 4, 5]]", 9],
    ["[[1, 2], 3]", 9],
    ["[[1, 2],]", 8],
    ["[[1, 2] [3, 4]]", 8],
    ["[[1, 2]", 7],
    ["[[1, 2]]x", 8],
    ["[1 2]x", 5],
    ["[1,,2]", 3],
    ["[,1]", 1],
    ["[1,]", 3],
    ["[[1, [2]]]", 5],
    ["[[1, x]]", 5],
    ["[[1, 2.]]", 5],
    ["[[1, +2]]", 5],
    ["[[1, 1/0]]", 7],
    ["[[1, 2+]]", 5],
    ["[[1e999]]", 2],
    ["[1 2", 4],
  ];
  test.each(cases)("%j", (src, offset) => {
    const e = err(() => parseMatrix(src));
    expect(e.code).toBe("E_COERCE");
    expect(offsetOf(e)).toBe(offset);
  });

  test("a ragged matrix names the row and the counts", () => {
    const e = err(() => parseMatrix("[[1, 2], [3, 4], [5]]"));
    expect(e.detail).toMatchObject({ row: 2, expected: 2, actual: 1, kind: "matrix" });
  });

  test("an error inside a cell has the offset in the whole text", () => {
    expect(offsetOf(err(() => parseMatrix("[[1, 2], [3, 4+i+i]]")))).toBe(16);
  });

  test("fromText and the literal tag give the same payload and the same errors", () => {
    expect(
      matrixKind.equals(
        matrixKind.fromText?.("[[1, 2]]") as MatrixPayload,
        parseMatrix("[[1, 2]]"),
      ),
    ).toBe(true);
    expect(matrixKind.equals(matrixTag.parse("[1 2]") as MatrixPayload, parseMatrix("[1 2]"))).toBe(
      true,
    );
    expect(err(() => matrixTag.parse("[[1], [2, 3]]")).code).toBe("E_COERCE");
  });
});

describe("limits", () => {
  test("256 per side and 4096 cells are allowed, one more is E_LIMIT_VALUE", () => {
    expect(parseMatrix(grid(64, 64)).cells.length).toBe(MAX_CELLS);
    expect(parseMatrix(`[${Array.from({ length: 256 }, () => "1").join(" ")}]`).cols).toBe(
      MAX_SIDE,
    );
    expect(parseMatrix(grid(256, 1)).rows).toBe(MAX_SIDE);
    const rows = err(() => parseMatrix(grid(257, 1)));
    expect(rows.code).toBe("E_LIMIT_VALUE");
    expect(rows.detail).toMatchObject({ what: "rows", limit: 256 });
    const cols = err(() => parseMatrix(`[${Array.from({ length: 257 }, () => "1").join(" ")}]`));
    expect(cols.detail).toMatchObject({ what: "columns" });
    const cells = err(() => parseMatrix(grid(65, 64)));
    expect(cells.code).toBe("E_LIMIT_VALUE");
    expect(cells.detail).toMatchObject({ what: "cells", limit: 4096 });
  });

  test("maxCells 1024 applies to the parser and the constructor", () => {
    expect(parseMatrix(grid(32, 32), { maxCells: MAX_CELLS_UNTRUSTED }).cells.length).toBe(1024);
    expect(err(() => parseMatrix(grid(33, 32), { maxCells: MAX_CELLS_UNTRUSTED })).code).toBe(
      "E_LIMIT_VALUE",
    );
    expect(err(() => checkShape(33, 32, MAX_CELLS_UNTRUSTED)).code).toBe("E_LIMIT_VALUE");
  });

  test("a run is untrusted when its maxValueBytes is below the default", () => {
    expect(maxCellsOf(DEFAULT_LIMITS)).toBe(4096);
    expect(maxCellsOf({ maxValueBytes: 16 * 1024 * 1024 })).toBe(1024);
  });

  test("a cell of more than maxIntBits bits is E_LIMIT_VALUE", () => {
    const e = err(() => parseMatrix(`[[${"9".repeat(40)}]]`, { maxIntBits: 64 }));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(err(() => parseMatrix(`[[1/${"9".repeat(40)}]]`, { maxIntBits: 64 })).code).toBe(
      "E_LIMIT_VALUE",
    );
  });

  test("a shape of zero is E_RANGE, a cell that is not a scalar is E_TYPE naming its index", () => {
    expect(err(() => checkShape(0, 3)).code).toBe("E_RANGE");
    expect(err(() => matrixPayload(1, 2, false, [int(1), { tag: "str", v: "a" }])).code).toBe(
      "E_TYPE",
    );
    const inner = ext("matrix", parseMatrix("[[1]]"));
    const e = err(() => matrixPayload(1, 2, false, [int(1), inner]));
    expect(e.code).toBe("E_TYPE");
    expect(e.detail).toMatchObject({ index: 1, actual: "ext{matrix}" });
    expect(err(() => matrixPayload(1, 2, false, [int(1), { tag: "list", v: [] }])).code).toBe(
      "E_TYPE",
    );
  });
});

describe("hostile input", () => {
  test("a long bracket nest, a long comma run and a long digit run end quickly with an error", () => {
    const t0 = performance.now();
    for (const hostile of [
      "[".repeat(200_000),
      `[${",".repeat(200_000)}]`,
      `[[${"1".repeat(200_000)}]]`,
      `[[${"1 ".repeat(200_000)}]]`,
      `[${"[1],".repeat(100_000)}]`,
      `[[${"1+".repeat(100_000)}i]]`,
    ]) {
      const e = err(() => parseMatrix(hostile));
      expect(["E_COERCE", "E_LIMIT_VALUE"]).toContain(e.code);
    }
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  test("seeded random text never throws anything but a ForgeError", () => {
    const rng = createRng(11);
    const alphabet = "[]{}(), \t\n0123456789/.+-eEi_x";
    for (let n = 0; n < 3000; n++) {
      const t = Array.from(
        { length: rng.int(0, 30) },
        () => alphabet[rng.int(0, alphabet.length - 1)],
      ).join("");
      try {
        const p = parseMatrix(t);
        expect(parseMatrix(text(p)).cells.length).toBe(p.cells.length);
      } catch (e) {
        expect(e).toBeInstanceOf(ForgeError);
        expect(["E_COERCE", "E_LIMIT_VALUE"]).toContain((e as ForgeError).code);
      }
    }
  });
});

describe("equals", () => {
  test("same shape, same flag, every cell equal by its own kind", () => {
    const eq = (a: string, b: string): boolean => matrixKind.equals(parseMatrix(a), parseMatrix(b));
    expect(eq("[[1, 1/2], [2+i, 3]]", "[[1, 2/4], [2+i, 3]]")).toBe(true);
    expect(eq("[[1, 2]]", "[[1, 3]]")).toBe(false);
    expect(eq("[[1, 2]]", "[1 2]")).toBe(false);
    expect(eq("[[1, 2]]", "[[1], [2]]")).toBe(false);
    expect(eq("[[1]]", "[[1.0]]")).toBe(false);
    expect(eq("[[0.0]]", "[[-0.0]]")).toBe(true);
    expect(eq("[[1/2]]", "[[0.5]]")).toBe(false);
    expect(eq("[[1+i]]", "[[1+2i]]")).toBe(false);
  });
});

describe("cells of other ranked kinds", () => {
  test("a kind below matrix may be a cell and is written by its own toText; an unranked kind may not", () => {
    registerExtKind({
      kind: "tw-cell",
      rank: 30,
      equals: (a: unknown, b: unknown) => a === b,
      sizeOf: () => 24,
      toText: (p: unknown) => `<${String(p)}>`,
    });
    registerExtKind({
      kind: "tw-unranked",
      equals: (a: unknown, b: unknown) => a === b,
      sizeOf: () => 24,
      toText: (p: unknown) => String(p),
    });
    const cell: Value = ext("tw-cell", 5);
    const p = matrixPayload(1, 2, true, [cell, num(1.5)]);
    expect(text(p)).toBe("[<5> 1.5]");
    expect(p.bytes).toBeGreaterThanOrEqual(64 + 16 + 8 + 24);
    expect(matrixKind.equals(p, matrixPayload(1, 2, true, [ext("tw-cell", 5), num(1.5)]))).toBe(
      true,
    );
    expect(matrixKind.equals(p, matrixPayload(1, 2, true, [ext("tw-cell", 6), num(1.5)]))).toBe(
      false,
    );
    expect(err(() => matrixPayload(1, 1, false, [ext("tw-unranked", 1)])).code).toBe("E_TYPE");
  });
});
