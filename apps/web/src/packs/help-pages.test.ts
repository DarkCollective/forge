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
import { afterEach, describe, expect, test } from "vitest";
import {
  loadHelpPages,
  mayHaveHelpPages,
  registerHelpPageSource,
  removeHelpPageSource,
  resetHelpPages,
} from "./help-pages.js";
import { readPagePack } from "./page-types.js";
import type { HelpPages, PagePack } from "./page-types.js";

const answer: HelpPages = {
  attribution: "from the reference",
  pages: [{ key: "operators/select.md", sections: [{ name: "Name", text: "Selection" }] }],
};
const entry = (withPages: boolean): PagePack => ({
  packApi: 1,
  viewers: {},
  helpers: {},
  ...(withPages ? { helpPages: { relix: () => ({ pages: () => Promise.resolve(answer) }) } } : {}),
});

afterEach(resetHelpPages);

describe("help pages of packs", () => {
  test("only the vocabularies of a pack that has a page entry may have pages", () => {
    expect(mayHaveHelpPages("relix:select")).toBe(false);
    registerHelpPageSource(["relix"], () => Promise.resolve(entry(true)));
    expect(mayHaveHelpPages("relix:select")).toBe(true);
    expect(mayHaveHelpPages("text:upper")).toBe(false);
    removeHelpPageSource(["relix"]);
    expect(mayHaveHelpPages("relix:select")).toBe(false);
  });

  test("the page entry is loaded when pages are asked for, once", async () => {
    let loads = 0;
    registerHelpPageSource(["relix"], () => {
      loads++;
      return Promise.resolve(entry(true));
    });
    expect(loads).toBe(0);
    expect(await loadHelpPages("relix:select")).toEqual(answer);
    await loadHelpPages("relix:project");
    expect(loads).toBe(1);
  });

  test("a vocabulary without a source, and a page entry without helpPages, give null", async () => {
    expect(await loadHelpPages("text:upper")).toBeNull();
    registerHelpPageSource(["relix"], () => Promise.resolve(entry(false)));
    expect(await loadHelpPages("relix:select")).toBeNull();
  });

  test("a page entry that fails to load is not kept", async () => {
    let calls = 0;
    registerHelpPageSource(["relix"], () => {
      calls++;
      return calls === 1 ? Promise.reject(new Error("no chunk")) : Promise.resolve(entry(true));
    });
    await expect(loadHelpPages("relix:select")).rejects.toThrow("no chunk");
    expect(await loadHelpPages("relix:select")).toEqual(answer);
  });

  test("readPagePack checks the shape of helpPages", () => {
    expect(readPagePack({ default: entry(true) })).toMatchObject({ packApi: 1 });
    expect(readPagePack({ default: { ...entry(false), helpPages: { relix: 1 } } })).toMatch(
      /helpPages/,
    );
  });
});
