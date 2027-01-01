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

// The menu of functions in the console (UI.md section 5.8).
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { expect, openApp, test } from "./fixtures";

const levels = (page: Page): Locator => page.locator("forge-console .levels li");
const prompt = (page: Page): Locator => page.locator("forge-console input#cmd");
const hint = (page: Page): Locator => page.getByRole("group", { name: "About the function" });

/** The menu, with the maths packs on. */
async function openMenu(page: Page): Promise<Locator> {
  await openApp(page);
  await page.getByRole("button", { name: "Open the calculator" }).click();
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  await page.getByRole("button", { name: "Functions", exact: true }).click();
  const menu = page.getByRole("region", { name: "Functions" });
  await expect(menu.getByRole("heading", { name: "Functions" })).toBeFocused();
  return menu;
}

const choose = (menu: Locator, word: string): Promise<void> =>
  menu
    .getByRole("listitem")
    .filter({ has: menu.page().getByText(word, { exact: true }) })
    .getByRole("button")
    .click();

test("a function is found by subject, put at the prompt and run", async ({ page }) => {
  const menu = await openMenu(page);
  await audit(page, "the subjects");
  await menu.getByRole("button", { name: "Matrices and vectors" }).click();
  await expect(menu.getByRole("heading", { name: "Matrices and vectors" })).toBeFocused();
  await prompt(page).fill('matrix"[[2, 1], [1, 3]]"');
  await choose(menu, "matrix:det");
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('matrix"[[2, 1], [1, 3]]" matrix:det');
  await expect(hint(page)).toContainText("It takes: a square matrix");
  await audit(page, "the functions of a subject with the reminder");
  await prompt(page).press("Enter");
  await expect(levels(page)).toHaveText([/1:\s*5/]);
  await expect(hint(page)).toHaveCount(0);
  // the menu stays, for the next one
  await expect(menu.getByRole("heading", { name: "Matrices and vectors" })).toBeVisible();
  await menu.getByRole("button", { name: "All subjects" }).click();
  await expect(menu.getByRole("button", { name: "Matrices and vectors" })).toBeFocused();
});

test("an operation comes with its settings, and the cursor stands at what is missing", async ({
  page,
}) => {
  const menu = await openMenu(page);
  await menu.getByLabel("Find", { exact: true }).fill("percent-share");
  await expect(menu.getByRole("status")).toHaveText("1 found");
  await choose(menu, "calc:percent-share");
  await expect(prompt(page)).toHaveValue('"" "" 2 calc:percent-share');
  await expect(hint(page).getByRole("listitem")).toHaveCount(3);
  // a second choice takes the place of one that still waits for its values
  await menu.getByLabel("Find", { exact: true }).fill("percent");
  await choose(menu, "calc:percent");
  await expect(prompt(page)).toHaveValue(/^"" "10" "of" calc:percent$/);
  await choose(menu, "calc:percent-share");
  await expect(prompt(page)).toHaveValue('"" "" 2 calc:percent-share');
  await page.keyboard.type("80");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("20");
  await page.keyboard.press("Enter");
  await expect(levels(page)).toHaveText([/1:\s*"?25%"?/]);
  await menu.getByLabel("Find", { exact: true }).fill("qqqq");
  await expect(menu.getByRole("status")).toContainText("Nothing found");
  await menu.getByLabel("Find", { exact: true }).press("Escape");
  await expect(menu.getByRole("list", { name: "Subjects" })).toBeVisible();
});

test("the keyboard is enough, and a subject turns on the pack it needs", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  await expect(prompt(page)).toBeFocused();
  await page.getByRole("button", { name: "Functions", exact: true }).press("Enter");
  const menu = page.getByRole("region", { name: "Functions" });
  await menu.getByRole("button", { name: "Trigonometry" }).press("Enter");
  await menu.getByRole("button", { name: /^pi/ }).press("Enter");
  await page.keyboard.type(" 6 /");
  await menu.getByRole("button", { name: /^sin / }).press("Enter");
  await expect(prompt(page)).toHaveValue("pi 6 / sin");
  await page.keyboard.press("Enter");
  await expect(levels(page)).toHaveText([/0\.49999999999999994/]);

  await menu.getByRole("button", { name: "All subjects" }).press("Enter");
  await menu.getByRole("button", { name: "Statistics (off)" }).press("Enter");
  await expect(menu).toContainText("These functions need the Statistics pack");
  await audit(page, "a subject whose pack is off");
  await menu.getByRole("button", { name: "Turn on Statistics" }).press("Enter");
  await expect(menu.getByText("statistics:median", { exact: true })).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("the menu, the reminder and the prompt fit", async ({ page }) => {
    const menu = await openMenu(page);
    const box = page.locator("forge-console .pane-body");
    const fits = (): Promise<boolean> =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    await menu.getByRole("button", { name: "Calculus" }).click();
    await choose(menu, "calculus:derivative");
    await expect(prompt(page)).toHaveValue('"" "x" 1 calculus:derivative');
    for (const part of [menu, hint(page), prompt(page)]) await expect(part).toBeInViewport();
    expect(await fits()).toBe(true);
    const inner = await box.boundingBox();
    const line = await prompt(page).boundingBox();
    expect((line?.y ?? 0) + (line?.height ?? 0)).toBeLessThanOrEqual(
      (inner?.y ?? 0) + (inner?.height ?? 0),
    );
    await audit(page, "the menu on a phone");
    await page.keyboard.type("x^3");
    await page.keyboard.press("Enter");
    await expect(levels(page)).toHaveText([/3\*x\^2/]);
  });
});
