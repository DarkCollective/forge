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
 * Work package R10: the reference pages that the help dialog shows for the `relix:` words (RELIX.md section 10.2). The file is
 * the committed `gen/relix-reference.json`, read here from disk; the page entry fetches it as an asset in the app.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createHelpPages, readReference } from "../src/help/pages.js";
import pack from "../src/page.js";
import { OPERATORS } from "../src/operators.generated.js";

const file: unknown = JSON.parse(
  readFileSync(new URL("../gen/relix-reference.json", import.meta.url), "utf8"),
);

describe("the help pages of the relix pack", () => {
  test("the page entry offers them for the vocabulary relix", () => {
    expect(Object.keys(pack.helpPages ?? {})).toEqual(["relix"]);
    expect(typeof pack.helpPages?.relix?.().pages).toBe("function");
  });

  test("every operator word has a page, as sections of plain text, with its attribution", async () => {
    const source = createHelpPages(() => Promise.resolve(file));
    for (const op of OPERATORS) {
      const answer = await source.pages(`relix:${op.word}`);
      expect(answer.pages.length, op.word).toBeGreaterThan(0);
      for (const page of answer.pages) {
        expect(page.sections[0]?.name, page.key).toBe("Name");
        expect(
          page.sections.map((s) => s.name),
          page.key,
        ).toContain("Description");
      }
      expect(answer.attribution).toContain("Apache-2.0");
      expect(answer.attribution).toContain("relix-core 1.0.0-rc13");
    }
  });

  test("a word the reference has no page for gets none", async () => {
    const source = createHelpPages(() => Promise.resolve(file));
    expect((await source.pages("relix:from")).pages).toEqual([]);
    expect((await source.pages("relix:nonsense")).pages).toEqual([]);
  });

  test("the file is read once, and a failed read is tried again", async () => {
    let calls = 0;
    const source = createHelpPages(() => {
      calls++;
      return calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve(file);
    });
    await expect(source.pages("relix:select")).rejects.toThrow("offline");
    expect((await source.pages("relix:select")).pages).toHaveLength(1);
    await source.pages("relix:project");
    expect(calls).toBe(2);
  });

  test("a file in another format is refused", async () => {
    expect(readReference({ format: 2 })).toMatch(/unexpected format/);
    expect(readReference({ format: 1, source: {}, words: {}, pages: {} })).toMatch(/where/);
    await expect(
      createHelpPages(() => Promise.resolve({ format: 2 })).pages("relix:select"),
    ).rejects.toThrow(/unexpected format/);
  });
});
