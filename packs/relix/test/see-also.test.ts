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
 * Work package rx4: `see-also` of a generated word comes from the `# See Also:` links of its reference page, mapped to the
 * words of the operator pages (RELIX.md section 10.2).
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { seeAlsoFromPage, seeAlsoKeys } from "../gen/generate.mjs";
import type { RelixReference } from "../gen/generate.mjs";

const reference = JSON.parse(
  readFileSync(new URL("../gen/relix-reference.json", import.meta.url), "utf8"),
) as RelixReference;

const page = (text: string) => ({ sections: [{ name: "See Also", text }] });

describe("see-also from the page", () => {
  test("links are resolved against the page's directory; links outside the tree are dropped", () => {
    expect(
      seeAlsoKeys(
        "operators/select.md",
        page(
          "[project](project.md), [theta-join](../joins/theta-join.md), [x](../../out.md), [w](https://a.b/c.md), [a](a.md#top)",
        ),
      ),
    ).toEqual(["operators/project.md", "joins/theta-join.md", "operators/a.md"]);
    expect(seeAlsoKeys("operators/select.md", { sections: [] })).toEqual([]);
  });

  test("select lists the operator pages its See Also links, and no predicate", () => {
    const row = { word: "select", docKeys: ["operators/select.md"] };
    expect(seeAlsoFromPage(row, reference)).toEqual(["project", "theta-join", "semi-join"]);
  });

  test("a word is never its own see-also, and none repeats", () => {
    for (const w of Object.keys(reference.words)) {
      const keys = reference.words[w] as readonly string[];
      const out = seeAlsoFromPage({ word: w, docKeys: keys }, reference);
      expect(out).not.toContain(w);
      expect(new Set(out).size).toBe(out.length);
    }
  });

  test("the generated vocabulary holds what the pages give", () => {
    const fth = readFileSync(new URL("../vocab/relix.fth", import.meta.url), "utf8");
    for (const word of Object.keys(reference.words)) {
      const block = fth.slice(fth.indexOf(`\nMETA: ${word}\n`)).split("\n;\n")[0] ?? "";
      const line = /^ {2}see-also (.*) ;$/m.exec(block);
      const expected = seeAlsoFromPage({ word, docKeys: reference.words[word] ?? [] }, reference);
      expect(line === null ? [] : (line[1] ?? "").split(" "), word).toEqual(expected);
    }
  });
});
