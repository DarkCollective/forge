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
import { cards, expect, openApp, test } from "./fixtures";

// Extract, Save as register and Copy path on the cells and rows of a table in the output pane (UI.md WP 3.5). The
// table comes from csv:parse, a pack op, so the spec runs in the project `packs` (the build with the internal packs).

const CSV = 'id,first name,name,"say ""hi"""\n1,Ann,Smith,x\n2,Bob,Jones,y\n3,Cy,Lee,z\n';

const recipe = {
  forge: 1,
  steps: [{ kind: "op", op: "csv:parse" }],
} as unknown as Recipe;

async function open(page: Page): Promise<void> {
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page, `#${enc.fragment}`);
  await expect(page.locator("forge-output").getByRole("grid")).toBeVisible();
}

const cell = (page: Page, text: string): Locator =>
  page.locator("forge-output").getByRole("gridcell", { name: text, exact: true });

const trigger = (page: Page, path: string): Locator =>
  page.locator("forge-output").getByRole("button", { name: `Actions for ${path}`, exact: true });

async function act(page: Page, path: string, item: string): Promise<void> {
  await trigger(page, path).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

const values = (page: Page): Promise<string[]> =>
  page
    .locator("forge-recipe")
    .locator("input, textarea")
    .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

test.describe("Table cell and row actions", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("Extract on a cell adds value:get with the cell's path", async ({ page }) => {
    await open(page);
    await cell(page, "Jones").click();
    await act(page, "$[1].name", "Extract");
    await expect(cards(page)).toHaveCount(2);
    await expect(cards(page).nth(1)).toContainText("get value");
    await expect(cards(page).nth(1).locator("input, textarea").first()).toHaveValue("$[1].name");
    await expect(page.locator("forge-app .live")).toContainText(
      "Added value:get with path $[1].name at the end of the pipeline",
    );
  });

  // TODO: enable once W3a is merged (value:get reads a table as a list of records, one per row).
  test.fixme("table extract output (needs W3a)", async ({ page }) => {
    await open(page);
    await cell(page, "Jones").click();
    await act(page, "$[1].name", "Extract");
    await expect(page.locator("forge-output pre.text")).toHaveText("Jones");
  });

  test("Save as register on a row adds a register step named row", async ({ page }) => {
    await open(page);
    await page.locator("forge-output").getByRole("rowheader", { name: "3" }).click();
    await act(page, "$[2]", "Save as register");
    await expect(cards(page)).toHaveCount(3);
    await expect(cards(page).nth(1)).toContainText("register");
    await expect.poll(() => values(page)).toEqual(expect.arrayContaining(["row", "$[2]"]));
  });

  test("Save as register on a cell is named from the column", async ({ page }) => {
    await open(page);
    await cell(page, "Ann").click();
    await act(page, '$[0]["first name"]', "Save as register");
    await expect
      .poll(() => values(page))
      .toEqual(expect.arrayContaining(["first-name", '$[0]["first name"]']));
  });

  test("Copy path on a cell with an odd column name copies the canonical path", async ({
    page,
  }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page);
    await cell(page, "y").click();
    await act(page, '$[1]["say \\"hi\\""]', "Copy path");
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe('$[1]["say \\"hi\\""]');
  });

  test("The actions are reachable by keyboard from a cell", async ({ page }) => {
    await open(page);
    await cell(page, "Lee").focus();
    await expect(trigger(page, "$[2].name")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem")).toHaveCount(3);
    await page.keyboard.press("Enter");
    await expect(cards(page)).toHaveCount(2);
    await expect(cards(page).nth(1).locator("input, textarea").first()).toHaveValue("$[2].name");
    // the grid keeps the focus where the user was
    await expect(cell(page, "Lee")).toBeFocused();
    // arrow keys move the target
    await page.keyboard.press("ArrowLeft");
    await expect(trigger(page, '$[2]["first name"]')).toBeVisible();
  });

  test("A header has no actions and the grid still scrolls sideways", async ({ page }) => {
    await open(page);
    await page.locator("forge-output").getByRole("columnheader").nth(1).click();
    await expect(
      page.locator("forge-output").getByRole("button", { name: /^Actions for/ }),
    ).toBeHidden();
    const scrolls = await page
      .locator("forge-output")
      .getByRole("grid")
      .evaluate((g) => getComputedStyle(g).overflowX);
    expect(scrolls).toBe("auto");
  });
});
