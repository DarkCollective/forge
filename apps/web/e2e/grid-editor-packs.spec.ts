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
import type { Page } from "@playwright/test";
import { audit } from "./audit";
import { cards, expect, expectOutput, input, openApp, test } from "./fixtures";

// The grid editor on a matrix and on the table of `relix:inline` (UI-TOOLKIT.md section 3.7).

const dialog = (page: Page) => page.locator("forge-grid-dialog dialog");
const cell = (page: Page, name: string) => dialog(page).getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });
const field = (page: Page) => page.locator("forge-param-form textarea.ext");

async function setUp(page: Page, packs: string[]): Promise<void> {
  await openApp(page);
  await page.getByRole("button", { name: /^Packs/ }).click();
  const manager = page.locator("forge-packs-dialog");
  for (const pack of packs) {
    const item = manager.locator(`li[data-pack=${pack}]`);
    if ((await item.getAttribute("data-status")) !== "on") {
      await manager.locator(`button[data-switch=${pack}]`).click();
    }
    await expect(item).toHaveAttribute("data-status", "on");
  }
  await page.keyboard.press("Escape");
}

async function addOp(page: Page, name: string, vocab: string, count: number): Promise<void> {
  await page.locator("forge-operations input#op-search").fill(name);
  const option = page
    .locator("forge-operations .section:not([data-kind=suggested]) [role=option]")
    .filter({ hasText: new RegExp(`^\\s*${name}\\s*${vocab}`) });
  await option.focus();
  await page.keyboard.press("Enter");
  await expect(cards(page)).toHaveCount(count);
}

test("a matrix is typed on the Input pane and in a parameter, and multiplied", async ({ page }) => {
  await setUp(page, ["math"]);
  await addOp(page, "multiply", "calc", 1);
  await page.locator("forge-input").getByRole("button", { name: "Edit as a grid" }).click();
  await dialog(page).getByLabel("Write as").selectOption({ label: "Matrix" });
  await cell(page, "Row 1, column 1").fill("1");
  await cell(page, "Row 1, column 2").fill("two");
  await expect(dialog(page)).toContainText('Row 1, column 2: "two" is not a number.');
  await expect(button(page, "Use the grid")).toBeDisabled();
  await audit(page, "a matrix with an error");
  await cell(page, "Row 1, column 2").fill("2");
  await cell(page, "Row 2, column 2").fill("1/2");
  await expect(dialog(page)).toContainText("An empty cell is written as 0.");
  await button(page, "Use the grid").click();
  await expect(input(page)).toHaveValue("[[1, 2], [0, 1/2]]");

  await field(page).fill("[[1, 0], [0, 1]]");
  await page.locator("forge-param-form").getByRole("button", { name: "Edit as a grid" }).click();
  await expect(dialog(page).getByRole("heading")).toHaveText("Edit b of multiply");
  await cell(page, "Row 1, column 1").fill("4");
  await button(page, "Use the grid").click();
  await expect(field(page)).toHaveValue("[[4, 0], [0, 1]]");
  await expectOutput(page, "[[4, 2], [0, 1/2]]");
  // The matrix on the pane opens as a matrix again.
  await page.locator("forge-input").getByRole("button", { name: "Edit as a grid" }).click();
  await expect(cell(page, "Row 2, column 2")).toHaveValue("1/2");
});

test("the table of relix:inline: names, types, notes, quotes, one undo step", async ({ page }) => {
  await setUp(page, ["relix"]);
  await addOp(page, "inline", "relix", 1);
  const edit = page.locator("forge-param-form").getByRole("button", { name: "Edit as a grid" });
  await edit.click();
  // The editor loads on its first use: keys typed before it has the focus go elsewhere.
  await expect(cell(page, "Name of column 1")).toBeFocused();
  await page.keyboard.type("zip");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("Zip");
  await page.keyboard.press("Enter");
  await page.keyboard.type("it's a|b");
  await expect(dialog(page)).toContainText("Column 1 has this name too.");
  await expect(button(page, "Use the grid")).toBeDisabled();
  await cell(page, "Name of column 2").fill("note");
  await cell(page, "Row 1, zip").fill("007");
  await expect(dialog(page)).toContainText("007 becomes the number 7");
  await expect(dialog(page).getByRole("columnheader").first()).toContainText("int");
  await audit(page, "a relix table with a note");
  await button(page, "Use the grid").click();
  await expect(field(page)).toHaveValue('zip,note\n007,"it\'s a|b"');
  await expect(page.locator("forge-param-form .ext-status")).toContainText("Valid.");

  // A Markdown table stays one.
  await field(page).fill("| a | b |\n|---|---|\n| 1 | x |");
  await edit.click();
  await cell(page, "Row 1, b").fill("y");
  await button(page, "Use the grid").click();
  await expect(field(page)).toHaveValue("| a | b |\n| --- | --- |\n| 1 | y |");
  await page.locator("forge-recipe").getByRole("button", { name: /^Undo/ }).click();
  await expect(field(page)).toHaveValue("| a | b |\n|---|---|\n| 1 | x |");
});

test("only a table has the grid", async ({ page }) => {
  await setUp(page, ["relix"]);
  await addOp(page, "select", "relix", 1);
  await expect(field(page)).toBeVisible();
  await expect(
    page.locator("forge-param-form").getByRole("button", { name: "Edit as a grid" }),
  ).toHaveCount(0);
});
