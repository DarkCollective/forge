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
 * The grid form of an inline table against the engine itself: the text the editor writes is the table the person saw, and
 * the type it shows over a column is the type the column gets.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { createPackLoader } from "@forge/packs";
import { createNodeProvider } from "@forge/ops/node";
import { createBakerCore } from "@forge/worker";
import type { Recipe } from "@forge/recipe";
import { readColumn, trimCell } from "../src/grid/column-type.js";
import { inlineTableFormat as format } from "../src/grid/inline-table.js";
import { createExprHelper } from "../src/page.js";
import type { GridData } from "@forge/packs/page";

const core = fileURLToPath(new URL("../../../packages/ops", import.meta.url)).replace(/\/$/, "");
const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("../manifest.json", import.meta.url)), "utf8"),
) as {
  requires: { packs?: string[] };
  vocabularies: { name: string }[];
  kinds: { name: string }[];
  capabilities: { effects: string[] };
};
const loader = createPackLoader({
  core: createNodeProvider(core),
  packs: {
    relix: {
      requires: manifest.requires.packs ?? [],
      vocabularies: manifest.vocabularies.map((v) => v.name),
      kinds: manifest.kinds.map((k) => k.name),
      effects: manifest.capabilities.effects,
      load: () => import("../src/worker.js"),
    } as never,
  },
});
const baker = createBakerCore({ packLoader: loader });
beforeAll(async () => {
  await baker.init({ packs: ["relix"] });
}, 60_000);

interface Table {
  columns: { name: string; type: string }[];
  rows: unknown[][];
}

async function engine(table: string): Promise<Table | string> {
  const recipe = {
    forge: 1,
    steps: [
      { kind: "op", op: "relix:inline", params: { table } },
      { kind: "op", op: "relix:run" },
    ],
  } as unknown as Recipe;
  const r = await baker.bake(recipe, new Uint8Array(), { trust: "trusted" });
  if (!r.ok) return `${r.error.code} ${r.error.message}`;
  return JSON.parse((r.output as { text: string }).text) as Table;
}

const grid = (names: string[], ...rows: string[][]): GridData => ({ names, rows });

/** A small generator with a fixed seed, so a failure can be run again. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const NUMBERS =
  "0 -0 5 -5 +5 007 -007 1.0 1.50 .5 5. 1e5 1E-3 15e-1 0.10 1e18 1e19 9223372036854775807 9223372036854775808 -9223372036854775808 -9223372036854775809 9007199254740993 0.1234567890123456 0.12345678901234567 123456.7890123456789 1.0000000000000000000 3.141592653589793 0e5 1e-7 1e22".split(
    " ",
  );
const EMPTY = ["", "null", "NULL", "  "];
const TEXTS = [
  "a",
  "a b",
  " lead",
  "trail ",
  "a,b",
  "a|b",
  "it's",
  'say "hi"',
  "x\ny",
  "true",
  "2026-01-02",
  "1/2",
  "1_000",
  "1,000",
  "]",
  "[",
  "csv[",
  "/* x",
  "*/",
  "-- x",
  "a--b",
  ";",
  "{x}",
  "$y",
  "é",
  "日本",
  "😀",
  "`",
  "\\",
  ",\\",
  "\\n",
  "#1",
  "a\tb",
  "---",
  "|",
  '"',
  '""',
  "'",
  "5L",
  "0x10",
  "(",
  ")",
  "=",
  "NaNs",
  "1 2",
];

describe("the text the grid writes is the table the engine reads", () => {
  test("random tables, both spellings", async () => {
    const next = random(20261228);
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
    for (let n = 0; n < 120; n++) {
      const width = 1 + Math.floor(next() * 6);
      const height = Math.floor(next() * 6);
      const pools = Array.from({ length: width }, () => [
        ...EMPTY,
        ...(next() < 0.5 ? NUMBERS : next() < 0.5 ? TEXTS : [...NUMBERS, ...TEXTS]),
      ]);
      const names = Array.from(
        { length: width },
        (_, i) => `${pick(["a", "a b", "é", "c|d", "it's", "x,y", "1", "from", "n:int"])}${i}`,
      );
      const g: GridData = {
        names,
        rows: Array.from({ length: height }, () => pools.map(pick)),
        ...(next() < 0.5 ? { style: "markdown" } : {}),
      };
      if (width === 1 && height === 0) continue; // One name on its own: see below.
      const text = format.write(g);
      const said = JSON.stringify({ g, text });
      expect(
        format.issues(g).filter((i) => i.severity === "error"),
        said,
      ).toEqual([]);

      const back = format.read(text);
      expect(back.ok && back.grid.names, said).toEqual(names);
      expect(back.ok && back.grid.rows, said).toEqual(g.rows.map((r) => r.map(trimCell)));

      const t = await engine(text);
      if (typeof t === "string") throw new Error(`${t}\n${said}`);
      expect(
        t.columns.map((c) => c.name),
        said,
      ).toEqual(names);
      expect(t.rows.length, said).toBe(height);
      names.forEach((_, c) => {
        const cells = g.rows.map((r) => trimCell(r[c] as string));
        const { type } = readColumn(cells);
        // A column of nothing is an int, and a decimal is shown as text by Forge.
        const expected = type === "" ? "int" : type === "decimal" ? "str" : type;
        expect(t.columns[c]?.type, `${said} column ${c}`).toBe(expected);
        cells.forEach((cell, r) => {
          const got = t.rows[r]?.[c];
          if (cell === "" || /^null$/i.test(cell)) expect(got, said).toBeNull();
          else if (type === "str") expect(got, said).toBe(cell);
          else expect(Number(got), said).toBe(Number(cell) + 0);
        });
      });
    }
  }, 120_000);

  test("a cell it calls broken does break the engine, and text beside it mends it", async () => {
    for (const cell of ["1f", "2D", "1.5F", ".5d", "NaN", "-Infinity", "1e2.5", "1e2e3", "1e2f"]) {
      const alone = grid(["a"], [cell]);
      expect(format.issues(alone), cell).toMatchObject([{ severity: "error", row: 0, column: 0 }]);
      expect(await engine(format.write(alone)), cell).toMatch(/^E_/);
      const beside = grid(["a"], [cell], ["x"]);
      expect(format.issues(beside), cell).toEqual([]);
      expect(await engine(format.write(beside)), cell).toMatchObject({ rows: [[cell], ["x"]] });
    }
  }, 60_000);

  test("one name on its own is a table of one column and no rows", async () => {
    for (const name of ["a", "a b", "c|d", "c:d", "x,y", "|z"]) {
      const alone = grid([name]);
      expect(format.issues(alone), name).toEqual([]);
      const read = await engine(format.write(alone));
      expect(read, name).toMatchObject({ columns: [{ name }], rows: [] });
    }
    // Typed by hand, in either form and with a line feed after it.
    for (const text of ["a", "a\n", "| a |"])
      expect(await engine(text), text).toMatchObject({ columns: [{ name: "a" }], rows: [] });
    expect(await engine("a, b\n1"), "a row that is too short").toMatch(/^E_COERCE/);
  });

  test("a backslash right before a quote is refused, elsewhere it is not", () => {
    expect(format.issues(grid(["a"], ['x\\"y']))).toMatchObject([{ severity: "error", row: 0 }]);
    expect(format.issues(grid(["a"], ['x\\y"z'], ["\\"], [",\\"]))).toEqual([]);
  });

  test("the names it refuses are the ones the engine refuses", async () => {
    for (const names of [
      ["a", "A"],
      ["a", ""],
      ["x", "x"],
    ]) {
      const g = grid(names, names.map(String));
      expect(format.issues(g)[0], names.join()).toMatchObject({ severity: "error", row: -1 });
      expect(await engine(format.write(g)), names.join()).toMatch(/^E_/);
    }
  }, 60_000);
});

describe("reading", () => {
  const read = (text: string): unknown => {
    const r = format.read(text);
    return r.ok ? r.grid : r.message;
  };
  test("CSV", () => {
    expect(read("a,b\n1,2")).toEqual({ names: ["a", "b"], rows: [["1", "2"]] });
    expect(read(' a , "b" \r\n\r\n 1 ,"x ""y"""\r\n')).toEqual({
      names: ["a", "b"],
      rows: [["1", 'x "y"']],
    });
    expect(read('a\n""\n1')).toEqual({ names: ["a"], rows: [[""], ["1"]] });
    expect(read("a,b\n1,")).toEqual({ names: ["a", "b"], rows: [["1", ""]] });
    expect(read('a\n"x\ny"')).toEqual({ names: ["a"], rows: [["x\ny"]] });
  });
  test("line ends are line feeds, in a cell too", () => {
    expect(read('a\r\n"x\r\ny"\r\n')).toEqual({ names: ["a"], rows: [["x\ny"]] });
  });
  test("Markdown, with and without the line of dashes", () => {
    const table = { names: ["a", "b c"], rows: [["1", ""]], style: "markdown" };
    expect(read("| a | b c |\n|---|---|\n| 1 |  |")).toEqual(table);
    expect(read("| a | b c |\n| 1 |  |")).toEqual(table);
  });
  test("a text that is not a table says why", () => {
    expect(read("a,b\n1")).toBe("Row 1 has 1 cell, but there are 2 column names.");
    expect(read('a\n"x')).toBe("The quote on line 2 is not closed.");
    expect(read('a\n"x"y')).toBe("There is text after a closing quote on line 2.");
    expect(read('a\nx"y')).toBe("There is a quote inside a cell on line 2.");
    expect(read("| a |\n| 1")).toBe("Line 2 does not start and end with |.");
  });
});

describe("writing", () => {
  test("Markdown stays Markdown until a cell cannot be written in it", () => {
    const md = (cell: string): string =>
      format.write({ ...grid(["a"], [cell]), style: "markdown" });
    expect(md("x")).toBe("| a |\n| --- |\n| x |");
    for (const cell of ["a|b", "it's", "x\ny", "---", "["]) expect(md(cell)).toBe(`a\n"${cell}"`);
  });
  test("no columns is no text", () => {
    expect(format.write({ names: [], rows: [] })).toBe("");
  });
  test("a lost zero or plus sign is said, a plain number is not", () => {
    const notes = format.issues(grid(["zip", "n"], ["007", "1.50"], ["+31", "0"], ["010", "0.5"]));
    expect(notes.map((n) => [n.severity, n.row, n.column])).toEqual([
      ["note", 0, 0],
      ["note", 1, 0],
    ]);
    expect(notes[0]?.message).toContain("007 becomes the number 7");
    expect(format.issues(grid(["zip"], ["007"], ["x"]))).toEqual([]);
  });
});

test("only the table of `inline` has a grid", () => {
  const helper = createExprHelper();
  expect(helper.grid?.({ op: "relix:inline", param: "table" })).toBe(format);
  expect(helper.grid?.({ op: "relix:select", param: "cond" })).toBeUndefined();
});
