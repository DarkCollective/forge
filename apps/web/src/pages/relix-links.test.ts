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
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { RELIX_HOST, RELIX_SITE, relixReferenceUrl } from "./relix-links.js";

describe("relixReferenceUrl", () => {
  test("replaces the trailing .md with .html under the reference root", () => {
    expect(relixReferenceUrl("operators/rolling.md")).toBe(
      "https://relix.darkcollective.com/reference/operators/rolling.html",
    );
    expect(relixReferenceUrl("advanced/closure.md")).toBe(
      "https://relix.darkcollective.com/reference/advanced/closure.html",
    );
  });

  test("refuses a key that is not a plain relative .md path", () => {
    for (const bad of [
      "",
      "rolling",
      "operators/rolling.html",
      "../x.md",
      "/operators/rolling.md",
      "operators//rolling.md",
      "operators/rolling.md?x=1",
      "operators/ro lling.md",
      "https://evil.example/x.md",
    ]) {
      expect(relixReferenceUrl(bad), bad).toBeNull();
    }
  });

  test("the site constants agree, and every key of the reference file gives an https URL on the host", () => {
    expect(RELIX_SITE).toBe(`https://${RELIX_HOST}`);
    const file = JSON.parse(
      readFileSync(
        new URL("../../../../packs/relix/gen/relix-reference.json", import.meta.url),
        "utf8",
      ),
    ) as { pages: Record<string, unknown> };
    for (const key of Object.keys(file.pages)) {
      const url = relixReferenceUrl(key);
      expect(url, key).not.toBeNull();
      expect(new URL(url as string).host).toBe(RELIX_HOST);
    }
  });
});
