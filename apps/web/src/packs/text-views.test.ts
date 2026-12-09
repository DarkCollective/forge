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
import type { PackIndex, Recipe } from "@forge/recipe";
import { afterEach, describe, expect, test } from "vitest";
import type { PagePack } from "./page-types.js";
import { readPagePack } from "./page-types.js";
import {
  loadTextViews,
  registerTextViewSource,
  removeTextViewSource,
  resetTextViews,
  textViewPacks,
} from "./text-views.js";

const recipe = (op: string): Recipe =>
  ({ forge: 1, steps: [{ kind: "op", op, params: {} }] }) as unknown as Recipe;
const index = (enabled: boolean): PackIndex => ({
  vocabs: new Map([["relix", "relix"]]),
  enabled: new Set(enabled ? ["relix"] : []),
});
const page = (withViews: boolean): PagePack => ({
  packApi: 1,
  viewers: {},
  helpers: {},
  ...(withViews
    ? {
        textViews: {
          t: () => ({
            id: "t",
            label: "T",
            title: "T",
            notesHeading: "n",
            applies: () => true,
            options: [],
            render: () => Promise.resolve({ ok: true as const, text: "x", notes: [] }),
          }),
        },
      }
    : {}),
});

afterEach(resetTextViews);

describe("text views of packs", () => {
  test("the button's gate: an enabled pack with a source that the pipeline uses", () => {
    expect(textViewPacks(recipe("relix:select"), index(true))).toEqual([]);
    registerTextViewSource("relix", () => Promise.resolve(page(true)));
    expect(textViewPacks(recipe("relix:select"), index(true))).toEqual(["relix"]);
    expect(textViewPacks(recipe("relix:select"), index(false))).toEqual([]);
    expect(textViewPacks(recipe("csv:parse"), index(true))).toEqual([]);
    expect(textViewPacks(recipe("relix:select"), null)).toEqual([]);
    removeTextViewSource("relix");
    expect(textViewPacks(recipe("relix:select"), index(true))).toEqual([]);
  });

  test("loads the views of a page entry, and remembers a pack that has none", async () => {
    registerTextViewSource("relix", () => Promise.resolve(page(false)));
    expect(await loadTextViews(["relix"])).toEqual([]);
    expect(textViewPacks(recipe("relix:select"), index(true))).toEqual([]);
    registerTextViewSource("relix", () => Promise.resolve(page(true)));
    const views = await loadTextViews(["relix"]);
    expect(views.map((v) => v.view.id)).toEqual(["t"]);
  });

  test("a page entry that fails to load is left out", async () => {
    registerTextViewSource("relix", () => Promise.reject(new Error("no")));
    expect(await loadTextViews(["relix"])).toEqual([]);
  });

  test("the page entry's textViews must be a map of functions", () => {
    expect(readPagePack({ default: { ...page(true) } })).toMatchObject({ packApi: 1 });
    expect(readPagePack({ default: { ...page(false), textViews: { t: 1 } } })).toMatch(/textViews/);
  });
});
