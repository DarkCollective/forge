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

// FL code as a step, and a pipeline at the prompt of the console (UI.md section 5.9).
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { expect, input, openApp, test } from "./fixtures";

const prompt = (page: Page): Locator => page.locator("forge-console input#cmd");
const levels = (page: Page): Locator => page.locator("forge-console .levels li");
const output = (page: Page): Locator => page.locator("forge-output");
const code = (page: Page): Locator => page.getByRole("textbox", { name: "code" });

async function addCode(page: Page, text: string, takes?: string): Promise<void> {
  await page.getByRole("button", { name: "Add block" }).click();
  await page.getByRole("menuitem", { name: "FL code (write your own step)" }).click();
  await code(page).fill(text);
  if (takes !== undefined) await page.getByRole("combobox", { name: "takes" }).selectOption(takes);
}

test("code runs as a step, says where it is wrong, and opens in the console", async ({ page }) => {
  await openApp(page);
  await input(page).fill("100");
  await addCode(page, "9 * 5 / 32 +", "number");
  await expect(output(page)).toContainText("212");
  await audit(page, "a step with code");

  await code(page).fill("9 * 5 / thirty +");
  await expect(page.getByText(/line 1, column 9: .*thirty/).first()).toBeVisible();
  await code(page).fill("9 * 5 / 32 +");
  await expect(output(page)).toContainText("212");

  await page.getByRole("button", { name: "View FL" }).click();
  await page.getByRole("button", { name: "Open in console" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(prompt(page)).toBeFocused();
  await expect(prompt(page)).toHaveValue('"100" "9 * 5 / 32 +" "number" fl:run');
  await expect(page.getByRole("group", { name: "About the function" })).toContainText(
    "Press Enter to run it",
  );
  await audit(page, "a pipeline at the prompt");
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  await page.keyboard.press("Enter");
  await expect(levels(page)).toHaveText([/212/]);
});

test("a line that stood at the prompt is not lost", async ({ page }) => {
  await openApp(page);
  await input(page).fill("abc");
  await addCode(page, "upper");
  await page.keyboard.press("Alt+5");
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  await prompt(page).fill("1 2 +");
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Open pipeline in console" }).click();
  await expect(prompt(page)).toHaveValue('"abc" "upper" "text" fl:run');
  await prompt(page).fill("");
  await page.keyboard.press("ArrowUp");
  await expect(prompt(page)).toHaveValue("1 2 +");
});

test("a word of My words and a stored variable work in the code", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("tab", { name: "My words" }).click();
  await page
    .getByRole("textbox", { name: "Source" })
    .fill("IN: user\n: twice ( n:number -- number ) n n + ;\n");
  await page.getByRole("button", { name: "Apply" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+5");
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  await prompt(page).fill('7 "A" sto');
  await prompt(page).press("Enter");
  await input(page).fill("5");
  await addCode(page, 'twice "A" rcl +', "number");
  await expect(output(page)).toContainText("17");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 } });

  test("the code can be written, and the console opens in front", async ({ page }) => {
    await openApp(page);
    await page.getByRole("tab", { name: "Input" }).click();
    await input(page).fill("abc");
    await page.getByRole("tab", { name: "Pipeline" }).click();
    await addCode(page, "upper rev");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Open pipeline in console" }).click();
    await expect(prompt(page)).toBeFocused();
    await expect(prompt(page)).toBeInViewport();
    await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
    await page.keyboard.press("Enter");
    await expect(levels(page)).toHaveText([/CBA/]);
  });
});
