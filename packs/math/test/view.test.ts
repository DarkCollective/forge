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

// The matrix viewer, in node: the document is a stand-in that records what the viewer builds, so that the tests can see
// that text goes in through textContent only, and the worker side `matrixView` over real matrices.
import { int, num, registerExtKind } from "@forge/lang";
import type { Value } from "@forge/lang";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { matrixPayload, parseMatrix } from "../src/kinds/matrix/payload.js";
import { CELL_CHARS, matrixView } from "../src/kinds/matrix/view-data.js";
import pack from "../src/worker.js";
import {
  createMatrixViewer,
  isMatrixView,
  renderMatrix,
  summaryLine,
} from "../src/page/matrix-view.js";
import type { MatrixView } from "../src/page/matrix-view.js";

class FakeEl {
  className = "";
  textContent: string | null = null;
  id = "";
  tabIndex = -1;
  readonly attrs = new Map<string, string>();
  readonly children: FakeEl[] = [];
  shadow: FakeRoot | null = null;
  constructor(readonly tag: string) {}
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  append(...nodes: FakeEl[]): void {
    this.children.push(...nodes);
  }
  attachShadow(): FakeRoot {
    this.shadow = new FakeRoot();
    return this.shadow;
  }
}

class FakeRoot {
  readonly children: FakeEl[] = [];
  adoptedStyleSheets: unknown[] = [];
  append(...nodes: FakeEl[]): void {
    this.children.push(...nodes);
  }
}

class FakeSheet {
  replaceSync(): void {}
}

let made: string[] = [];

beforeAll(() => {
  pack.registerKinds(registerExtKind);
});
beforeEach(() => {
  made = [];
  vi.stubGlobal("document", {
    createElement: (tag: string) => {
      made.push(tag);
      return new FakeEl(tag);
    },
  });
  vi.stubGlobal("CSSStyleSheet", FakeSheet);
});
afterEach(() => vi.unstubAllGlobals());

const view = (text: string, maxRows = 100): MatrixView =>
  matrixView(parseMatrix(text), { maxRows });
const output = (v: unknown, text = "[[1]]", truncated = false) =>
  ({ kind: "ext", extKind: "matrix", text, truncated, view: v }) as const;

/** The grid as arrays of `tag:text`, row by row. */
function grid(v: MatrixView): { summary: string; rows: string[][] } {
  const root = (renderMatrix(output(v)) as unknown as FakeEl).shadow as FakeRoot;
  const [summary, region] = root.children as [FakeEl, FakeEl];
  const table = region.children[0] as FakeEl;
  const rows = table.children.flatMap((part) =>
    part.children.map((tr) => tr.children.map((c) => `${c.tag}:${c.textContent ?? ""}`)),
  );
  return { summary: summary.textContent as string, rows };
}

describe("matrixView (the worker side)", () => {
  test("shape, cells and exactness", () => {
    expect(view("[[1, 1/2], [-3/4, 2+1/3i]]")).toEqual({
      rows: 2,
      cols: 2,
      vector: false,
      exact: true,
      cells: [
        ["1", "1/2"],
        ["-3/4", "2+1/3i"],
      ],
      cut: false,
    });
    expect(view("[1 2.0]")).toMatchObject({ vector: true, rows: 1, cols: 2, exact: false });
    expect(view("[1 1.5+2i]").exact).toBe(false);
  });

  test("maxRows cuts the rows, and 0 gives no cell but the shape", () => {
    expect(view("[[1], [2], [3]]", 2).cells).toEqual([["1"], ["2"]]);
    const none = view("[[1], [2], [3]]", 0);
    expect(none).toMatchObject({ rows: 3, cols: 1, cells: [], cut: false, exact: true });
    expect(structuredClone(none)).toEqual(none);
  });

  test("a long cell is cut at the stated length and flagged; one that just fits is not", () => {
    const fits = "9".repeat(CELL_CHARS);
    expect(view(`[${fits}]`)).toMatchObject({ cells: [[fits]], cut: false });
    const v = view(`[${fits}9 1/${fits} ${fits}+${fits}i]`);
    expect(v.cut).toBe(true);
    for (const c of v.cells[0] as string[]) {
      expect(c).toHaveLength(CELL_CHARS);
      expect(c.endsWith("…")).toBe(true);
    }
  });

  test("the digits shown of a very long number are its leading digits, with the sign", () => {
    for (const k of [60, 200, 5000]) {
      const n = -(10n ** BigInt(k) - 7n);
      const cell = matrixView(matrixPayload(1, 1, true, [int(n)]), { maxRows: 1 }).cells[0]?.[0];
      expect(cell).toBe(`${String(n).slice(0, CELL_CHARS - 1)}…`);
    }
    const huge = 3n ** 2000n;
    const c = view(`[${huge}/2 1+${huge}i ${huge}i]`).cells[0] as string[];
    expect(c[0]).toBe(`${String(huge).slice(0, CELL_CHARS - 1)}…`);
    expect(c[1]?.startsWith("1…")).toBe(true);
    expect(c[2]).toBe(`${String(huge).slice(0, CELL_CHARS - 1)}…`);
  });

  test("the largest matrix of very long numbers is bounded in size and time", () => {
    // 4096 numbers of 4,000 bits each: more than any text of a matrix can name
    const cells: Value[] = Array.from({ length: 4096 }, (_, i) => int((1n << 4000n) + BigInt(i)));
    const p = matrixPayload(64, 64, false, cells);
    const t = performance.now();
    const v = matrixView(p, { maxRows: 100 });
    expect(performance.now() - t).toBeLessThan(2000);
    expect(JSON.stringify(v).length).toBeLessThan(4096 * (CELL_CHARS + 4));
    expect(v.cells).toHaveLength(64);
    expect(matrixView(matrixPayload(1, 1, true, [num(-0)]), { maxRows: 1 }).cells).toEqual([
      ["-0.0"],
    ]);
  });
});

describe("renderMatrix (the page side)", () => {
  test("column and row headers numbered from 1", () => {
    const g = grid(view("[[1, 1/2], [3, 4]]"));
    expect(g.summary).toBe("2 by 2 matrix, exact.");
    expect(g.rows).toEqual([
      ["td:", "th:1", "th:2"],
      ["th:1", "td:1", "td:1/2"],
      ["th:2", "td:3", "td:4"],
    ]);
  });

  test("a vector is one row with no row header", () => {
    const g = grid(view("[1.5 2.0 3.0]"));
    expect(g.summary).toBe("Vector of 3, approximate.");
    expect(g.rows).toEqual([
      ["th:1", "th:2", "th:3"],
      ["td:1.5", "td:2.0", "td:3.0"],
    ]);
  });

  test("the summary says what is cut", () => {
    const rows = Array.from({ length: 4 }, () => `[${"7".repeat(60)}]`).join(", ");
    expect(summaryLine(view(`[${rows}]`, 3))).toBe(
      "4 by 1 matrix, exact. Showing the first 3 rows. Long values are cut and end in ….",
    );
    expect(summaryLine({ ...view("[1]"), exact: null })).toBe("Vector of 1.");
  });

  test("hostile cell text goes in as text, and no element is made from it", () => {
    const bad = [
      "<img src=x onerror=alert(1)>",
      "</script><script>alert(1)</script>",
      "x".repeat(5000),
      "\u202egnp",
      "\ud800",
      "a\u0001b",
    ];
    const g = grid({ ...view("[1 2 3 4 5 6]"), cells: [bad] });
    expect(g.rows[1]).toEqual(bad.map((c) => `td:${c}`));
    expect(new Set(made)).toEqual(
      new Set(["div", "p", "table", "thead", "tbody", "tr", "th", "td"]),
    );
  });

  test("a missing or damaged view throws, so that the host shows the text", () => {
    const good = view("[[1, 2], [3, 4]]");
    const damaged: unknown[] = [
      undefined,
      null,
      5,
      "view",
      [],
      {},
      { ...good, rows: "2" },
      { ...good, rows: 0 },
      { ...good, cols: 1.5 },
      { ...good, rows: 257, cells: [] },
      { ...good, rows: 256, cols: 256 },
      { ...good, vector: "no" },
      { ...good, vector: true },
      { ...good, exact: "yes" },
      { ...good, cut: 0 },
      { ...good, cells: "1234" },
      { ...good, cells: [["1", "2"], ["3"]] },
      { ...good, cells: [["1", "2"], "34"] },
      {
        ...good,
        cells: [
          ["1", "2"],
          [3, 4],
        ],
      },
      { ...good, cells: [...good.cells, ["5", "6"]] },
      { ...good, cells: new Array<string[]>(2) },
      { ...good, cells: [new Array<string>(2)] },
    ];
    for (const v of damaged) {
      expect(isMatrixView(v), JSON.stringify(v)).toBe(false);
      expect(() => renderMatrix(output(v))).toThrow(TypeError);
      expect(createMatrixViewer().summary(output(v))).toBeNull();
    }
    expect(() => renderMatrix(output({ ...good, cells: [] }))).toThrow(TypeError);
    expect(made).toEqual([]);
  });

  test("the viewer: the shape, Copy, Download and the op that makes text", () => {
    const viewer = createMatrixViewer();
    const o = output(view("[[1, 2, 3, 4], [5, 6, 7, 8], [1, 1, 1, 1]]"), "[[1, 2]]");
    expect(viewer.summary(o)).toBe("3 by 4");
    expect(viewer.summary(output(view("[1 2]")))).toBe("vector of 2");
    expect(viewer.copyText(o)).toBe("[[1, 2]]");
    const file = viewer.download(o);
    expect(file.filename).toBe("matrix.txt");
    expect(new TextDecoder().decode(file.bytes)).toBe("[[1, 2]]");
    expect(viewer.bytesOps).toEqual([{ op: "calc:matrix-text", label: "Matrix to text" }]);
  });
});
