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

// `@forge/packs/page`: the DOM helpers that the viewers share, with a stand-in for the document.
import { afterEach, describe, expect, test, vi } from "vitest";
import { el, lazySheet, plural } from "../src/page/index.js";

afterEach(() => vi.unstubAllGlobals());

describe("el", () => {
  test("sets the class and the text only when they are given", () => {
    vi.stubGlobal("document", { createElement: (tag: string) => ({ tag }) });
    expect(el("p")).toEqual({ tag: "p" });
    expect(el("p", "hint", "")).toEqual({ tag: "p", className: "hint", textContent: "" });
    expect(el("td", undefined, "1")).toEqual({ tag: "td", textContent: "1" });
  });
});

describe("lazySheet", () => {
  test("makes the sheet on the first call and keeps it", () => {
    let made = 0;
    vi.stubGlobal(
      "CSSStyleSheet",
      class {
        text = "";
        constructor() {
          made += 1;
        }
        replaceSync(text: string) {
          this.text = text;
        }
      },
    );
    const sheet = lazySheet(":host {}");
    expect(made).toBe(0);
    expect(sheet()).toMatchObject({ text: ":host {}" });
    expect(sheet()).toBe(sheet());
    expect(made).toBe(1);
  });

  test("is null, once, where the constructor throws", () => {
    let tried = 0;
    vi.stubGlobal(
      "CSSStyleSheet",
      class {
        constructor() {
          tried += 1;
          throw new TypeError("Illegal constructor");
        }
      },
    );
    const sheet = lazySheet("");
    expect([sheet(), sheet()]).toEqual([null, null]);
    expect(tried).toBe(1);
  });
});

test("plural", () => {
  expect(plural(1, "row", "rows")).toBe("1 row");
  expect(plural(0, "row", "rows")).toBe("0 rows");
  expect(plural(12408, "row", "rows")).toBe("12,408 rows");
});
