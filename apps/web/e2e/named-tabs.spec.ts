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
import type { Page } from "@playwright/test";
import { expect, expectOutput, input, openApp, test } from "./fixtures";

// RW10, part 1: a step that reads a named input tab (`input:tab`) gets the tab by its name. Production build, no packs.

async function hashOf(recipe: Recipe): Promise<string> {
  const enc = await encodeShare({ recipe });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

/** A new input tab named `name`, which becomes the active tab. */
async function addTab(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "New input tab" }).click();
  await page.locator("forge-input [role=tab]").last().dblclick();
  const rename = page.locator("forge-input input.rename");
  await rename.fill(name);
  await rename.press("Enter");
  await expect(page.locator("forge-input [role=tab]").last()).toContainText(name);
}

test("input:tab runs the tab of that name, and follows its edits", async ({ page }) => {
  const recipe = {
    forge: 1,
    steps: [{ kind: "op", op: "input:tab", params: { tab: "Key" } }],
  } as unknown as Recipe;
  await openApp(page, await hashOf(recipe));
  await addTab(page, "Key");
  await input(page).fill("secret one");
  await expectOutput(page, "secret one");
  // the tab that is read is not the one on screen: go back to the first tab and the output stays
  await page.locator("forge-input [role=tab]").first().click();
  await expectOutput(page, "secret one");
  await page.locator("forge-input [role=tab]").last().click();
  await input(page).fill("secret two");
  await expectOutput(page, "secret two");
});

test("input:tab of a tab that does not exist says so", async ({ page }) => {
  const recipe = {
    forge: 1,
    steps: [{ kind: "op", op: "input:tab", params: { tab: "Nowhere" } }],
  } as unknown as Recipe;
  await openApp(page, await hashOf(recipe));
  await expect(page.locator("forge-output")).toContainText(
    'This pipeline reads the tab "Nowhere". There is no such tab.',
  );
});
