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

// The demo-tally viewer, in node: the document is a stand-in that records what the viewer builds, so that the tests can
// see that text goes in through textContent only and that the bar lengths go through the CSSOM.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ExtOutput } from "@forge/packs/page";
import { byteLabel, createTallyViewer, renderTally, summaryLine } from "./viewer.js";

class FakeEl {
  className = "";
  textContent: string | null = null;
  readonly attrs = new Map<string, string>();
  readonly children: FakeEl[] = [];
  readonly cssom = new Map<string, string>();
  readonly style = { setProperty: (k: string, v: string) => void this.cssom.set(k, v) };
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
  text = "";
  replaceSync(text: string): void {
    this.text = text;
  }
}

/** Every element made, so that a test can look at all of them. */
let made: FakeEl[] = [];

beforeEach(() => {
  made = [];
  vi.stubGlobal("document", {
    createElement: (tag: string) => {
      const e = new FakeEl(tag);
      made.push(e);
      return e;
    },
  });
  vi.stubGlobal("CSSStyleSheet", FakeSheet);
});
afterEach(() => vi.unstubAllGlobals());

const output = (view: unknown, text = ""): ExtOutput => ({
  kind: "ext",
  extKind: "demo-tally",
  text,
  truncated: false,
  view,
});

const drawn = (o: ExtOutput): { host: FakeEl; root: FakeRoot } => {
  const host = renderTally(o) as unknown as FakeEl;
  return { host, root: host.shadow as FakeRoot };
};

const texts = (): string[] => made.flatMap((e) => (e.textContent === null ? [] : [e.textContent]));

describe("renderTally", () => {
  test("draws a summary and one row for each byte, longest bar for the largest count", () => {
    const { root } = drawn(
      output({
        rows: [
          [0x41, 4],
          [0x42, 2],
        ],
        distinct: 2,
        total: 6,
      }),
    );
    expect(root.children.map((c) => c.tag)).toEqual(["p", "ul"]);
    expect(root.children[0]?.textContent).toBe("2 byte values, 6 bytes counted");
    const rows = root.children[1]?.children ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.attrs.get("aria-label")).toBe("41 (A): 4");
    const fill = (i: number) => rows[i]?.children[1]?.children[0] as FakeEl;
    expect(fill(0).cssom.get("--pct")).toBe("100");
    expect(fill(1).cssom.get("--pct")).toBe("50");
  });

  test("adopts one stylesheet over the tokens and builds no style attribute or markup", () => {
    const { root } = drawn(output({ rows: [[1, 1]], distinct: 1, total: 1 }));
    expect(root.adoptedStyleSheets).toHaveLength(1);
    const sheet = root.adoptedStyleSheets[0] as FakeSheet;
    expect(sheet.text).toContain("var(--accent)");
    expect(made.some((e) => e.tag === "style" || e.attrs.has("style"))).toBe(false);
    expect(made.some((e) => ["a", "form", "script", "img", "iframe"].includes(e.tag))).toBe(false);
  });

  test("shares one sheet between viewers", () => {
    const a = drawn(output({ rows: [], distinct: 0, total: 0 })).root.adoptedStyleSheets[0];
    const b = drawn(output({ rows: [], distinct: 0, total: 0 })).root.adoptedStyleSheets[0];
    expect(a).toBe(b);
  });

  test("an empty tally says so, and has no rows", () => {
    const { root } = drawn(output({ rows: [], distinct: 0, total: 0 }));
    expect(root.children[0]?.textContent).toBe("An empty tally: no bytes counted.");
    expect(root.children[1]?.children).toHaveLength(0);
  });

  test("says when it shows only the first rows", () => {
    const { root } = drawn(output({ rows: [[1, 1]], distinct: 1200, total: 1200 }));
    expect(root.children.at(-1)?.textContent).toBe("Showing the first 1 of 1,200 byte values.");
  });

  test("hostile text in the output text goes nowhere, and a view that is not a tally throws", () => {
    const hostile =
      "<img src=x onerror=alert(1)></script>‮\ud800 averyveryveryveryverylongunbrokenword";
    expect(() => renderTally(output(undefined, hostile))).toThrow();
    expect(() =>
      renderTally(output({ rows: [[300, 1]], distinct: 1, total: 1 }, hostile)),
    ).toThrow();
    expect(() => renderTally(output({ rows: [[1, 0]], distinct: 1, total: 1 }))).toThrow();
    expect(() => renderTally(output({ rows: "x", distinct: 1, total: 1 }))).toThrow();
    expect(() => renderTally(output(null))).toThrow();
    // the viewer never reads output.text: nothing hostile is in the nodes of a good view either
    drawn(output({ rows: [[0x3c, 1]], distinct: 1, total: 1 }, hostile));
    expect(texts().join("")).not.toContain("onerror");
    expect(texts()).toContain("3c (<)");
  });
});

describe("the labels", () => {
  test("a printable ASCII byte shows its character, any other byte only its hex", () => {
    expect(byteLabel(0x41)).toBe("41 (A)");
    expect(byteLabel(0x20)).toBe("20 ( )");
    expect(byteLabel(0x7e)).toBe("7e (~)");
    expect(byteLabel(0x7f)).toBe("7f");
    expect(byteLabel(0x0a)).toBe("0a");
    expect(byteLabel(0xff)).toBe("ff");
  });

  test("the summary line counts values and bytes, with the singular", () => {
    expect(summaryLine({ rows: [], distinct: 1, total: 1 })).toBe("1 byte value, 1 byte counted");
    expect(summaryLine({ rows: [], distinct: 3, total: 12345 })).toBe(
      "3 byte values, 12,345 bytes counted",
    );
  });
});

describe("the viewer object", () => {
  const viewer = createTallyViewer();

  test("names its kind and noun, and offers the repair from bytes", () => {
    expect(viewer.kind).toBe("demo-tally");
    expect(viewer.noun).toBe("byte tally");
    expect(viewer.repairs).toEqual([
      { from: "bytes", op: "demo:tally", label: "Count the byte values" },
    ]);
  });

  test("summary is the first line, or null without a view", () => {
    expect(viewer.summary?.(output({ rows: [[1, 2]], distinct: 1, total: 2 }))).toBe(
      "1 byte value, 2 bytes counted",
    );
    expect(viewer.summary?.(output(undefined))).toBeNull();
  });

  test("render draws the tally", () => {
    const host = viewer.render(output({ rows: [[1, 2]], distinct: 1, total: 2 }), {
      place: "output",
      compact: false,
      signal: new AbortController().signal,
    }) as unknown as FakeEl;
    expect(host.shadow?.children).toHaveLength(2);
  });
});

describe("without constructable stylesheets", () => {
  test("the viewer still draws, with no adopted sheet", async () => {
    vi.resetModules();
    vi.stubGlobal(
      "CSSStyleSheet",
      class {
        constructor() {
          throw new TypeError("not constructable");
        }
      },
    );
    const fresh = await import("./viewer.js");
    const host = fresh.renderTally(
      output({ rows: [[1, 1]], distinct: 1, total: 1 }),
    ) as unknown as FakeEl;
    expect(host.shadow?.adoptedStyleSheets).toEqual([]);
    expect(host.shadow?.children).toHaveLength(2);
  });
});
