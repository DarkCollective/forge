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
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { addOpByKeyboard, cards, expect, openApp, test } from "./fixtures";

// RL4 (RELIX-LANES.md section 11.2) on the production build, which has no packs: the view switch, a linear recipe as a
// single line of nodes, Enter back to Lanes, and axe in the three themes and at the compact size.

const tab = (page: Page, name: "Lanes" | "Tree"): Locator =>
  page.locator("forge-recipe").getByRole("tab", { name, exact: true });
const items = (page: Page): Locator => page.locator("forge-recipe-tree [role=treeitem]");

async function linear(page: Page): Promise<void> {
  await openApp(page);
  await addOpByKeyboard(page, "hex decode");
  await addOpByKeyboard(page, "base64 encode");
  await addOpByKeyboard(page, "hex encode");
}

test("Lanes is the default view, and a linear pipeline is one line of nodes in the Tree", async ({
  page,
}) => {
  await linear(page);
  await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("forge-recipe-tree")).toHaveCount(0);
  await tab(page, "Tree").click();
  await expect(items(page)).toHaveCount(3);
  // the result is the root: level 1 is the last step, and each step above it is one level deeper
  await expect(items(page).nth(0)).toHaveAttribute("data-path", "/steps/2");
  await expect(items(page).nth(0)).toHaveAttribute("aria-level", "1");
  await expect(items(page).nth(2)).toHaveAttribute("data-path", "/steps/0");
  await expect(items(page).nth(2)).toHaveAttribute("aria-level", "3");
  // one column, the source at the top
  const xs = await items(page).evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().x)),
  );
  expect(new Set(xs).size).toBe(1);
  const ys = await items(page).evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().y)),
  );
  expect(ys[2]).toBeLessThan(ys[1] as number);
  expect(ys[1]).toBeLessThan(ys[0] as number);
  // no slot step, so no sockets and no swap
  await expect(page.locator("forge-recipe-tree button")).toHaveCount(0);
  // an empty recipe says so
  await page.locator("forge-recipe").getByRole("button", { name: "Clear" }).click();
  await expect(page.locator("forge-recipe-tree")).toContainText("no steps yet");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(items(page)).toHaveCount(3);
});

test("Enter on a node selects the step and goes to Lanes with the focus on its card", async ({
  page,
}) => {
  await linear(page);
  await tab(page, "Tree").click();
  const node = items(page).nth(1);
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
  await expect(cards(page).nth(1)).toBeFocused();
  await expect(cards(page).nth(1)).toHaveClass(/selected/);
  // the tab switch keeps the keyboard route: Arrow keys move between the tabs
  await tab(page, "Lanes").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(page, "Tree")).toBeFocused();
  await expect(tab(page, "Tree")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
});

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

for (const [label, id] of THEMES) {
  test(`axe: the Tree of a linear pipeline, ${id} theme`, async ({ page }) => {
    await linear(page);
    await page.getByRole("button", { name: /^Theme/ }).click();
    await page.getByRole("menuitemradio", { name: label }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", id);
    await tab(page, "Tree").click();
    await expect(items(page)).toHaveCount(3);
    await audit(page, `${id} tree linear`);
  });
}

test("axe: the compact layout is Lanes only, with no Tree tab", async ({ page }) => {
  await linear(page);
  await tab(page, "Tree").click();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole("tab", { name: "Pipeline", exact: true }).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator("forge-recipe .view-tabs")).toHaveCount(0);
  await expect(page.locator("forge-recipe-tree")).toHaveCount(0);
  await audit(page, "compact lanes after tree");
});
