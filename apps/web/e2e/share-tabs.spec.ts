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
import { audit } from "./audit";
import { expect, expectOutput, openApp, test } from "./fixtures";

// RW10: the tabs of a share link (RECIPES-1.2.md section 11). The share dialog lists the tabs a recipe reads, with their
// sizes, and lets the person leave one out; a link that carries tabs opens them. Production build, no packs.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const RECIPE = {
  forge: 1,
  steps: [{ kind: "op", op: "input:tab", params: { tab: "Key" } }],
} as unknown as Recipe;

async function linkWithTab(): Promise<string> {
  const enc = await encodeShare({
    recipe: RECIPE,
    tabs: [{ name: "Key", bytes: new TextEncoder().encode("from the link") }],
  });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const dialog = (page: Page) => page.locator("forge-share-dialog");
const link = (page: Page) => dialog(page).locator("textarea.link");

async function openShare(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(dialog(page).getByRole("heading", { name: "Share" })).toBeVisible();
}

test("a link that carries a tab opens it, and the pipeline runs from it", async ({ page }) => {
  await openApp(page, await linkWithTab());
  await expect(page.locator("forge-input [role=tab]", { hasText: "Key" })).toHaveCount(1);
  await expectOutput(page, "from the link");
});

test("the share dialog lists the tab, and leaving it out changes the link", async ({ page }) => {
  await openApp(page, await linkWithTab());
  await expectOutput(page, "from the link");
  await openShare(page);
  const row = dialog(page).locator("fieldset.tabs [data-tab=Key]");
  await expect(row).toContainText("13 bytes");
  await expect(dialog(page)).toContainText("This pipeline needs Forge 1.2 or later");
  await expect(link(page)).toBeVisible();
  const withTab = await link(page).inputValue();
  await row.getByRole("checkbox").uncheck();
  await expect.poll(async () => link(page).inputValue()).not.toBe(withTab);
  await row.getByRole("checkbox").check();
  await expect.poll(async () => link(page).inputValue()).toBe(withTab);
});

test("a tab with no tab of its name is said to be missing in the dialog", async ({ page }) => {
  const enc = await encodeShare({ recipe: RECIPE });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page, `#${enc.fragment}`);
  await expect(page.locator("forge-output")).toContainText(
    'This pipeline reads the tab "Key". There is no such tab.',
  );
  await openShare(page);
  await expect(dialog(page).locator("fieldset.tabs [data-tab=Key]")).toContainText(
    "there is no tab of this name",
  );
});

for (const [label, id] of THEMES) {
  test(`share dialog with a tab list: no axe violations, ${label} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 1000 });
    await openApp(page, await linkWithTab());
    await page.getByRole("button", { name: /^Theme/ }).click();
    await page.getByRole("menuitemradio", { name: label }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    await expectOutput(page, "from the link");
    await openShare(page);
    await expect(dialog(page).locator("fieldset.tabs")).toBeVisible();
    await expect(link(page)).toBeVisible();
    await audit(page, `${id} share dialog with tabs`);
  });
}
