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

// The sym viewer, in node: the document is a stand-in that records what the viewer builds, so that the tests can see that
// text goes in through textContent only, and the worker side `symView` over real expressions.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { MAX_NODES } from "../src/kernel/types.js";
import { parsePayload } from "../src/kinds/sym/payload.js";
import { symView } from "../src/kinds/sym/view-data.js";
import { createSymViewer, isSymView, renderSym, summaryLine } from "../src/kinds/sym/view.js";
import page from "../src/page.js";
import { makeRunner } from "./helpers/runtime.js";

class FakeEl {
  className = "";
  textContent: string | null = null;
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
  text = "";
  replaceSync(text: string): void {
    this.text = text;
  }
}

let made: FakeEl[] = [];

beforeAll(async () => {
  await makeRunner();
});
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

const output = (view: unknown, text: string, truncated = false) =>
  ({ kind: "ext", extKind: "sym", text, truncated, view }) as const;
const draw = (o: ReturnType<typeof output>): FakeRoot =>
  (renderSym(o) as unknown as FakeEl).shadow as FakeRoot;

describe("symView (the worker side)", () => {
  test("the lines of the layout, the node count, and no error for any tree", () => {
    const v = symView(parsePayload("x*y^-1"), { maxRows: 100 });
    expect(v).toEqual({ lines: [" x", "───", " y"], nodes: 5, width: 80, cut: false });
    expect(isSymView(v)).toBe(true);
    expect(structuredClone(v)).toEqual(v);
  });

  test("maxRows cuts the lines and says so", () => {
    const v = symView(parsePayload("x^2/(y+1)"), { maxRows: 3 });
    expect(v.lines).toHaveLength(3);
    expect(v.lines[2]).toBe("…");
    expect(v.cut).toBe(true);
  });

  test("a tree too big to draw is an empty view with a note, not an error", () => {
    let s = "x";
    for (let i = 0; i < 240; i++) s = `1/(1+${s})`;
    const v = symView(parsePayload(s), { maxRows: 100 });
    expect(v.lines).toEqual([]);
    expect(v.note).toMatch(/cells/);
  });

  test("a tree of the node cap is drawn in bounded lines", () => {
    const s = Array.from({ length: Math.floor(MAX_NODES / 4) }, (_, i) => `x${i}*y`).join("+");
    const v = symView(parsePayload(s), { maxRows: 50 });
    expect(v.lines.length).toBeLessThanOrEqual(50);
    for (const l of v.lines) expect(l.length).toBeLessThanOrEqual(80);
  });
});

describe("renderSym (the page side)", () => {
  test("a picture in a pre with the text as its name, and the text under it", () => {
    const root = draw(
      output({ lines: [" x", "───", " y"], nodes: 4, width: 80, cut: false }, "x*y^-1"),
    );
    expect(root.children.map((c) => c.tag)).toEqual(["pre", "pre"]);
    expect(root.children[0]?.textContent).toBe(" x\n───\n y");
    expect(root.children[0]?.attrs.get("role")).toBe("img");
    expect(root.children[0]?.attrs.get("aria-label")).toBe("x*y^-1");
    expect(root.children[1]?.textContent).toBe("x*y^-1");
  });

  test("with no view, or a damaged one, the text fallback is all there is", () => {
    for (const view of [undefined, null, 5, { lines: [1] }, { lines: [], nodes: 1 }]) {
      expect(isSymView(view)).toBe(false);
      const root = draw(output(view, "x+1"));
      expect(root.children.map((c) => c.textContent)).toEqual(["x+1"]);
    }
  });

  test("an empty view with a note says why there is no picture", () => {
    const root = draw(output({ lines: [], nodes: 9, width: 80, cut: false, note: "too big" }, "x"));
    expect(root.children.map((c) => c.tag)).toEqual(["pre", "p"]);
    expect(root.children[1]?.textContent).toBe("No picture: too big");
  });

  test("says when the picture or the text is cut", () => {
    const root = draw(output({ lines: ["a"], nodes: 1, width: 80, cut: true }, "a", true));
    expect(root.children.map((c) => c.textContent)).toEqual([
      "a",
      "a",
      "The picture is cut; the text below is complete.",
      "The text is cut.",
    ]);
  });

  test("builds no markup: one adopted sheet, no style attribute, no link, image or script, hostile text stays text", () => {
    const hostile =
      "<img src=x onerror=alert(1)></script>\u202e\ud800 averyveryveryveryverylongunbrokenword";
    const root = draw(output({ lines: [hostile], nodes: 1, width: 80, cut: false }, hostile));
    expect(root.adoptedStyleSheets).toHaveLength(1);
    expect((root.adoptedStyleSheets[0] as FakeSheet).text).toContain("var(--text)");
    expect(made.some((e) => e.tag === "style" || e.attrs.has("style"))).toBe(false);
    expect(made.some((e) => ["a", "form", "script", "img", "iframe"].includes(e.tag))).toBe(false);
    expect(made.every((e) => !("innerHTML" in e))).toBe(true);
    expect(root.children[1]?.textContent).toBe(hostile);
  });

  test("the viewer: noun, summary, and copy gives the infix text", () => {
    const v = createSymViewer();
    const o = output({ lines: ["x"], nodes: 1, width: 80, cut: false }, "x");
    expect(v.kind).toBe("sym");
    expect(v.summary(o)).toBe("An expression of 1 node.");
    expect(summaryLine(output({ lines: [], nodes: 1200, cut: false }, "x"))).toBe(
      "An expression of 1,200 nodes.",
    );
    expect(v.summary(output(undefined, "x"))).toBeNull();
    expect(v.copyText(output(undefined, "x^2/y"))).toBe("x^2/y");
  });

  test("the page entry registers the sym viewer", () => {
    expect(Object.keys(page.viewers)).toEqual(["sym"]);
    expect(page.viewers["sym"]?.().kind).toBe("sym");
  });
});
