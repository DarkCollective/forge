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
import { expect, input, openApp, test } from "./fixtures";

// The grid editor on the Input pane (UI-TOOLKIT.md section 3.7), with no pack: CSV and tab-separated text. The matrix and
// the Relix table are in grid-editor-packs.spec.ts.

const dialog = (page: Page) => page.locator("forge-grid-dialog dialog");
const cell = (page: Page, name: string) => dialog(page).getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });

async function open(page: Page, text: string): Promise<void> {
  await input(page).fill(text);
  await page.locator("forge-input").getByRole("button", { name: "Edit as a grid" }).click();
  // The editor loads on its first use and then takes the focus: keys typed before that go elsewhere.
  await expect(dialog(page).locator("textarea:focus")).toHaveCount(1);
}

async function paste(page: Page, text: string): Promise<void> {
  await page.evaluate((t) => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    const data = new DataTransfer();
    data.setData("text/plain", t);
    el?.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    );
  }, text);
}

const CSV = 'item,qty\nTea,2\n"Coffee, dark",1\n';

test("a CSV is edited with the keyboard and written back", async ({ page }) => {
  await openApp(page);
  await open(page, CSV);
  await expect(cell(page, "Name of column 1")).toBeFocused();
  await expect(cell(page, "Row 2, item")).toHaveValue("Coffee, dark");
  // Moving selects a cell, typing replaces it, Enter goes down and past the last row makes one.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("5");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Row 2, qty")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cell(page, "Row 3, qty")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type('5" pipe');
  await page.keyboard.press("Control+Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(input(page)).toHaveValue('item,qty\nTea,5\n"Coffee, dark",1\n"5"" pipe",\n');
  await expect(
    page.locator("forge-input").getByRole("button", { name: "Edit as a grid" }),
  ).toBeFocused();
});

test("rows and columns come and go, and undo and redo follow", async ({ page }) => {
  await openApp(page);
  await open(page, CSV);
  await cell(page, "Row 1, qty").click();
  await button(page, "Delete column 2").click();
  await expect(dialog(page)).toContainText("2 rows, 1 column");
  await page.keyboard.press("Control+z");
  await expect(dialog(page)).toContainText("2 rows, 2 columns");
  await page.keyboard.press("Control+Shift+z");
  await expect(dialog(page)).toContainText("2 rows, 1 column");
  await button(page, "Undo").click();
  await expect(button(page, "Undo")).toBeDisabled();
  await cell(page, "Row 1, item").click();
  await button(page, "Add row").click();
  await expect(cell(page, "Row 2, item")).toBeFocused();
  await page.keyboard.type("New");
  await button(page, "Delete row 2").click();
  await button(page, "Delete row 2").click();
  await button(page, "Add column").click();
  await page.keyboard.type("note");
  await button(page, "Use the grid").click();
  await expect(input(page)).toHaveValue("item,note,qty\nTea,,2\n");
});

test("a block from a spreadsheet fills an empty grid, and TSV is one of the forms", async ({
  page,
}) => {
  await openApp(page);
  await open(page, "");
  await paste(page, "x\ty\r\n1\t2,5\r\n3\t4\r\n");
  await expect(dialog(page)).toContainText("3 rows, 2 columns");
  await dialog(page).getByLabel("Write as").selectOption({ label: "Tab-separated" });
  await button(page, "Use the grid").click();
  await expect(input(page)).toHaveValue("x\ty\n1\t2,5\n3\t4");
});

test("closing with changes asks first; without, it leaves the text alone", async ({ page }) => {
  await openApp(page);
  const odd = 'a , b\n"1",2\n\n';
  await open(page, odd);
  await button(page, "Use the grid").click();
  await expect(input(page)).toHaveValue(odd);

  await open(page, CSV);
  await page.keyboard.type("x");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toContainText("Close and lose the changes?");
  await expect(button(page, "Keep editing")).toBeFocused();
  await audit(page, "asking before closing");
  await button(page, "Keep editing").click();
  await expect(cell(page, "Name of column 1")).toBeFocused();
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await button(page, "Lose the changes").click();
  await expect(dialog(page)).toBeHidden();
  await expect(input(page)).toHaveValue(CSV);
});

test("a text that is no table is said and kept", async ({ page }) => {
  await openApp(page);
  await open(page, '{"a": 1}');
  await expect(dialog(page)).toContainText("This is JSON, not a table.");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(input(page)).toHaveValue('{"a": 1}');
  // Hex is a spelling of bytes, not a table.
  await page.locator("forge-input").getByLabel("Text encoding").selectOption("hex");
  await expect(
    page.locator("forge-input").getByRole("button", { name: "Edit as a grid" }),
  ).toHaveCount(0);
});

for (const width of [1400, 390]) {
  test(`the grid passes axe and fits at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openApp(page);
    if (width < 700) await page.getByRole("tab", { name: "Input" }).last().click();
    const wide = Array.from({ length: 12 }, (_, i) => `column ${i}`).join(",");
    await open(page, `${wide}\n` + `${"2,".repeat(11)}2\n`.repeat(41));
    await audit(page, `grid at ${width}`);
    const box = await dialog(page).boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    // The end of the grid can be reached, and the button is on the screen.
    await page.keyboard.press("Control+End");
    await expect(cell(page, "Row 41, column 11")).toBeInViewport();
    await expect(button(page, "Use the grid")).toBeInViewport();
  });
}
