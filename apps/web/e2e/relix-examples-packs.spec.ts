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

import { encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { cards, expect, openApp, opSearch, test } from "./fixtures";

// ex2 (RELIX.md sections 10.2 and 12.3): the help of a Relix word shows its example, with the steps around the word, and
// Try it loads the whole recipe (the setup, the word with its lanes, the finish) and shows the result. It runs in the project
// `packs`, against the build with the internal packs.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n";

async function hashOf(steps: unknown[]): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const dialog = (page: Page): Locator => page.locator("forge-op-help dialog");

async function open(page: Page): Promise<void> {
  const steps = [
    { kind: "op", op: "csv:parse", params: {} },
    { kind: "op", op: "relix:select", params: { cond: "total > 5" } },
  ];
  await openApp(page, await hashOf(steps));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(steps.length);
}

async function openHelp(page: Page, qname: string): Promise<void> {
  await page.keyboard.press("Alt+1");
  await expect(opSearch(page)).toBeFocused();
  await opSearch(page).fill(qname);
  await page.keyboard.press("Enter");
  await expect(
    page
      .locator(
        `forge-operations .section:not([data-kind=suggested]) [role=option][title="${qname}"]`,
      )
      .first(),
  ).toBeFocused();
  await page.keyboard.press("?");
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator("h2")).toHaveText(qname);
}

const TITLE = "Group webhook retries into bursts";

test.describe("the examples of a Relix word", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("the sessionize example shows its steps and Try it loads the whole pipeline", async ({
    page,
  }) => {
    await open(page);
    await openHelp(page, "relix:sessionize");

    const example = dialog(page).locator("section.example", { hasText: TITLE });
    await expect(example).toBeVisible();
    await expect(example).toContainText("Forge decodes the payload bytes");
    // the steps around the word, as text
    await expect(example.getByText("Start with", { exact: true })).toBeVisible();
    await expect(example).toContainText("relix:inline");
    await expect(example).toContainText("project");
    await expect(example).toContainText("fl.charset.decode(fl.base64.decode(payload");
    await audit(page, "help for relix:sessionize with its examples");

    // the recipe has steps, so Try it asks first; then the whole recipe is loaded
    await example.getByRole("button", { name: `Try it: ${TITLE}` }).click();
    await dialog(page).getByRole("button", { name: "Replace the pipeline" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(
      page.locator("[role=status]").filter({ hasText: "the pipeline is now its 3 steps" }),
    ).toHaveCount(1);
    // an inline table, the projection, the word: the finish of the vector is not needed to read the table
    await expect(cards(page)).toHaveCount(3);
    await expect(cards(page).nth(0)).toContainText("inline");
    await expect(cards(page).nth(1)).toContainText("project");
    await expect(cards(page).nth(2)).toContainText("sessionize");

    // the result: the bursts, with the payload decoded by Forge
    const out = page.locator("forge-output");
    await expect(out).toContainText("burst", { timeout: 60_000 });
    await expect(out).toContainText("delivered");
    await expect(out).toContainText("2026-03-01T10:30:00Z");
    // no parameter field reports the `fl.*` call as unknown (ex3)
    await expect(page.locator("forge-param-form .ext-status", { hasText: "Checking" })).toHaveCount(
      0,
      { timeout: 60_000 },
    );
    await expect(page.locator("forge-param-form .ext-status .bad")).toHaveCount(0);
    await expect(page.locator("forge-param-form", { hasText: "Check:" })).toHaveCount(0);
  });

  test("a word with a lane shows the lane and Try it loads it", async ({ page }) => {
    await open(page);
    await openHelp(page, "relix:join");
    const example = dialog(page).locator("section.example").first();
    await expect(example.getByText("Start with", { exact: true })).toBeVisible();
    await example.getByRole("button", { name: /^Try it:/ }).click();
    await dialog(page).getByRole("button", { name: "Replace the pipeline" }).click();
    await expect(dialog(page)).toBeHidden();
    // step 1 is the left table, step 2 the join; its right side is a lane of its own (Step 2.1)
    await expect(page.locator('forge-recipe .card[data-path="/steps/1"]')).toContainText("join");
    await expect(
      page.locator('forge-recipe .card[data-path="/steps/1/right/steps/0"]'),
    ).toContainText("inline");
  });
});
