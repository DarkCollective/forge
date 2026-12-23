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

// The parameter helpers of the math and qty packs (MATH.md section 9, M6.3). It runs in the project `packs`, against the
// build with the internal packs. The text ops of the packs take `str` (their ops trim white space, which `fromText` does
// not), so the typed parameters here are those of user words.

const WORDS = `IN: user

: mxtimes ( m:str by:ext{matrix} -- str )
  "Multiply two matrices." doc "Math" category
  m by ext>text calc:multiply ;

: qtyplus ( q:str more:ext{qty} -- str )
  "Add two quantities." doc "Units" category
  q more ext>text "add" "exact" quantity:arith ;
`;

async function setUp(page: Page): Promise<void> {
  await openApp(page);
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  for (const pack of ["math", "qty"]) {
    const item = dialog.locator(`li[data-pack=${pack}]`);
    if ((await item.getAttribute("data-status")) !== "on") {
      await dialog.locator(`button[data-switch=${pack}]`).click();
    }
    await expect(item).toHaveAttribute("data-status", "on");
  }
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("tab", { name: "My words" }).click();
  await page.getByRole("textbox", { name: "Source" }).fill(WORDS);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.keyboard.press("Escape");
}

const field = (page: Page) => page.locator("forge-param-form textarea.ext");
const status = (page: Page) => page.locator("forge-param-form .ext-status");
const list = (page: Page) => page.locator("forge-param-form ul.combo-list");
const options = (page: Page) => list(page).locator("li[role=option]");
const selection = (page: Page) =>
  field(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]);

/** Adds an op by its name from the results of the search. */
async function addOp(page: Page, name: string, count: number): Promise<void> {
  await page.locator("forge-operations input#op-search").fill(name);
  const option = page.locator("forge-operations .section:not([data-kind=suggested]) [role=option]");
  await expect(option.first()).toContainText(name);
  await option.first().focus();
  await page.keyboard.press("Enter");
  await expect(cards(page)).toHaveCount(count);
}

/** Adds the user word, types the data, and leaves the parameter field on screen. */
async function add(page: Page, word: string, data: string): Promise<void> {
  await addOp(page, word, 1);
  await input(page).fill(data);
  await page.keyboard.press("Alt+3");
  await expect(field(page)).toBeVisible();
}

test.describe("parameter helpers of the math and qty packs", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a matrix is checked as typed, Show where selects the place, and the run gives the product", async ({
    page,
  }) => {
    await setUp(page);
    await add(page, "mxtimes", "[[1, 2], [3, 4]]");

    await field(page).fill("[[0, 1], [1]]");
    await expect(status(page)).toContainText("Check: Give this row 2 numbers");
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
    await page.getByRole("button", { name: "Show where" }).click();
    expect(await selection(page)).toEqual([9, 10]);
    await audit(page, "matrix field with a failed check");

    // tier 2: the kind's own reader in the Worker
    await field(page).fill("[[0, 1], [1, 1/0]]");
    await expect(status(page)).toContainText("Check: The denominator of a fraction is zero.");

    await field(page).fill("[[0, 1], [1, 0]]");
    await expect(status(page)).toContainText("Valid.");
    await expect(field(page)).toHaveAttribute("aria-invalid", "false");
    await expectOutput(page, "[[2, 1], [4, 3]]");
    await audit(page, "matrix field, valid");
  });

  test("a quantity is checked in both tiers", async ({ page }) => {
    await setUp(page);
    await add(page, "qtyplus", "5[m]");

    await field(page).fill("3 km");
    await expect(status(page)).toContainText("Check: Expected [ after the number.");
    await page.getByRole("button", { name: "Show where" }).click();
    expect(await selection(page)).toEqual([1, 2]);

    await field(page).fill("3[zorp]");
    await expect(status(page)).toContainText("Check:");
    await expect(status(page)).toContainText("zorp");
    await page.getByRole("button", { name: "Show where" }).click();
    expect(await selection(page)).toEqual([2, 3]);

    await field(page).fill("3[km]");
    await expect(status(page)).toContainText("Valid.");
    await expectOutput(page, "3005[m]");
  });

  test("unit names complete inside a bracket with Ctrl+Space, the arrows and Enter", async ({
    page,
  }) => {
    await setUp(page);
    await add(page, "qtyplus", "5[m]");

    await field(page).fill("3[");
    await field(page).press("End");
    await page.keyboard.press("Control+Space");
    await expect(list(page)).toBeVisible();
    await expect(options(page).first()).toHaveAccessibleName(/^m, metre/);
    await page.keyboard.press("ArrowDown");
    await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await audit(page, "unit completion");
    await page.keyboard.press("Enter");
    await expect(list(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue("3[km");
    await page.keyboard.type("]");
    await expect(status(page)).toContainText("Valid.");
    await expectOutput(page, "3005[m]");
  });

  test("a register that supplies the value turns the check off", async ({ page }) => {
    await setUp(page);
    await input(page).fill("[[1, 2], [3, 4]]");
    // the register holds text: the transpose
    await addOp(page, "transpose", 1);
    await page.getByRole("button", { name: "Add block" }).click();
    await page.getByRole("menuitem", { name: /Register/ }).click();
    await expect(cards(page)).toHaveCount(2);
    await addOp(page, "mxtimes", 3);
    await page.keyboard.press("Alt+3");

    await field(page).fill("[1");
    await expect(status(page)).toContainText("Check:");
    await page.locator('forge-param-form button[aria-label="Use a register for by"]').click();
    await expect(page.locator('forge-param-form[path="/steps/2"]')).toContainText(
      "Supplied by register value.",
    );
    await expect(field(page)).toHaveCount(0);
    await expect(status(page).filter({ hasText: /Check|Valid/ })).toHaveCount(0);
    // the transpose times itself
    await expectOutput(page, "[[7, 15], [10, 22]]");
  });
});
