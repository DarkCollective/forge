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

// Closure loading (PACKS.md section 4.4, P3): the core does not load every vocabulary and primitive chunk at start-up.
// Before P3 the bake worker's `init({ vocabs: "all" })` fetched 130 script chunks (3.5 MB raw, 1.14 MB gzip) to show
// an empty recipe. P3 measured 9 chunks (2.3 MB raw, 0.67 MB gzip) for the default page. The bounds below are about
// twice the measurement for that page (9) and for a one-op recipe (7), and far below the 130 of "all": a regression that
// loads every primitive again fails them, a small change in the app's own chunks does not.
import { decodeEncoded, encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import { test, expect, openApp, outputText } from "./fixtures";

/** Script chunks the page and its workers fetched from /assets/, counted once each. */
function countChunks(page: import("@playwright/test").Page): () => string[] {
  const seen = new Set<string>();
  page.context().on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/assets/") && u.pathname.endsWith(".js")) seen.add(u.pathname);
  });
  return () => [...seen];
}

const MAX_DEFAULT_CHUNKS = 20;
const MAX_ONE_OP_CHUNKS = 20;

test("the default page loads a handful of chunks, not every primitive module", async ({ page }) => {
  const chunks = countChunks(page);
  await openApp(page);
  // Let the bake worker finish its init: the start-up bake of the empty input.
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(chunks().length).toBeLessThanOrEqual(MAX_DEFAULT_CHUNKS);
});

test("a one-op share link loads that op's closure and bakes it", async ({ page }) => {
  const recipe = {
    forge: 1,
    steps: [{ kind: "op", op: "hex:encode", params: { case: "lower", delimiter: "none" } }],
  } as unknown as Recipe;
  const catalogue = (await import("node:fs")).readFileSync(
    new URL(import.meta.resolve("@forge/ops/catalogue.json")),
    "utf8",
  );
  const shared = await encodeShare(
    { recipe, input: decodeEncoded({ value: "Hi", enc: "utf8" }), inputEncoding: "utf8" },
    { catalogue: JSON.parse(catalogue) },
  );
  if (!shared.ok) throw new Error(shared.error.message);
  const chunks = countChunks(page);
  await openApp(page, "#" + shared.fragment);
  await expect(outputText(page)).toHaveText("4869");
  expect(chunks().length).toBeLessThanOrEqual(MAX_ONE_OP_CHUNKS);
});
