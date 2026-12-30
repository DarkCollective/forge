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
import { expect, openApp, test } from "./fixtures";

// The variables of the console (UI.md section 5.6).

const pane = (page: Page) => page.locator("forge-console");
const levels = (page: Page) =>
  pane(page).getByRole("list", { name: "Levels, the top last" }).getByRole("listitem");
const list = (page: Page) => page.getByRole("region", { name: "Variables" });
const rows = (page: Page) =>
  list(page).getByRole("list", { name: "Variables" }).getByRole("listitem");

async function run(page: Page, line: string): Promise<void> {
  const field = pane(page).locator("input#cmd");
  await expect(field).not.toHaveAttribute("readonly");
  await field.fill(line);
  await field.press("Enter");
  await expect(field).not.toHaveAttribute("readonly");
}

async function openVariables(page: Page): Promise<void> {
  await page.keyboard.press("Alt+5");
  await pane(page).getByRole("button", { name: "Variables", exact: true }).click();
  await expect(list(page)).toBeVisible();
}

test("a variable is stored, recalled, edited, renamed and deleted, and stays after a reload", async ({
  page,
}) => {
  await openApp(page);
  await openVariables(page);
  await expect(list(page)).toContainText("No variables yet");
  const stack = pane(page).getByRole("group", { name: "Stack" });

  await run(page, "10 20 30");
  await stack.getByRole("button", { name: "Level 3: 10" }).click();
  await stack.getByRole("button", { name: "Store", exact: true }).click();
  const name = stack.getByLabel("Store level 3 as");
  await expect(name).toBeFocused();
  await name.fill("pi");
  await name.press("Enter");
  await expect(stack.getByRole("alert")).toContainText("is a number");
  await name.fill("A");
  await name.press("Enter");
  await expect(name).toBeHidden();
  await expect(rows(page)).toHaveText([/A\s*Whole number\s*10/]);

  await run(page, '"A" rcl 1 + "B" sto');
  await expect(rows(page)).toHaveCount(2);
  await list(page).getByRole("button", { name: "Recall B" }).click();
  await expect(levels(page)).toHaveCount(4);
  await expect(levels(page).last()).toContainText("11");

  await list(page).getByRole("button", { name: "Edit B" }).click();
  const value = list(page).getByLabel("New value for B");
  await expect(value).toHaveValue("11");
  await value.fill("eleven");
  await value.press("Enter");
  await expect(list(page).getByRole("alert")).toContainText("not a number");
  await value.fill("2.5");
  await value.press("Enter");
  await expect(rows(page).nth(1)).toContainText("2.5");
  await expect(list(page).getByRole("button", { name: "Recall B" })).toBeFocused();

  await list(page).getByRole("button", { name: "Rename B" }).click();
  await list(page).getByLabel("New name for B").fill("rate");
  await list(page).getByRole("button", { name: "Save" }).click();
  await expect(rows(page).nth(1)).toContainText("rate");
  await list(page).getByRole("button", { name: "Delete A" }).click();
  await expect(rows(page)).toHaveCount(1);
  await list(page).getByRole("button", { name: "Undo deleting A" }).click();
  await expect(rows(page)).toHaveCount(2);

  await page.reload();
  await openVariables(page);
  await expect(rows(page)).toHaveText([/A.*10/s, /rate.*2\.5/s]);
  await pane(page).getByRole("button", { name: "Reset session" }).click();
  await run(page, '"rate" rcl 2 *');
  await expect(levels(page).last()).toContainText("5.0");
});

test("two tabs of the browser share the variables", async ({ page, context }) => {
  await openApp(page);
  await openVariables(page);
  const other = await context.newPage();
  await openApp(other);
  await openVariables(other);
  await run(page, '7 "A" sto');
  await expect(rows(other)).toHaveText([/A.*7/s]);
  await run(other, '"A" rcl 1 + "A" sto "x" "B" sto');
  await expect(rows(page)).toHaveText([/A.*8/s, /B.*x/s]);
  await run(page, '"A" rcl');
  await expect(levels(page).last()).toContainText("8");
});
