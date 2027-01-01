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
import { addOpByKeyboard, expect, expectOutput, input, openApp, test } from "./fixtures";

// Variables whose values belong to packs (UI.md section 5.6).

const pane = (page: Page) => page.locator("forge-console");
const list = (page: Page) => page.getByRole("region", { name: "Variables" });
const row = (page: Page, name: string) => list(page).locator(`li[data-name="${name}"]`);
const top = (page: Page) => pane(page).locator(".levels li").last();

async function run(page: Page, line: string): Promise<void> {
  const field = pane(page).locator("input#cmd");
  await expect(field).not.toHaveAttribute("readonly");
  await field.fill(line);
  await field.press("Enter");
  await expect(field).not.toHaveAttribute("readonly");
}

async function edit(page: Page, name: string, from: string, to: string): Promise<void> {
  await list(page)
    .getByRole("button", { name: `Edit ${name}` })
    .click();
  const field = list(page).getByLabel(`New value for ${name}`);
  await expect(field).toHaveValue(from);
  await field.fill(to);
  await list(page).getByRole("button", { name: "Save" }).click();
}

test("a matrix, a fraction, a quantity and a formula are kept, edited, and wait for their pack", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Open the calculator" }).click();
  await expect(pane(page).locator("[role=log]")).toContainText("Console ready");
  await pane(page).getByRole("button", { name: "Variables", exact: true }).click();

  await run(page, '"[[1, 2], [3, 4]]" calc:show-matrix "M" sto');
  await run(page, '"1/3" sym:parse "third" sto');
  await run(page, '"A*x^2" sym:parse "f" sto');
  await run(page, '"5[km]" sym:parse "d" sto');
  await expect(list(page).getByRole("listitem")).toHaveCount(4);
  await expect(row(page, "M")).toContainText("[[1, 2], [3, 4]]");
  await expect(row(page, "third")).toContainText("1/3");
  await expect(row(page, "d")).toContainText("km");

  // The number style applies to what is shown, not to the value.
  await run(page, '2.0 3.0 / "r" sto');
  await pane(page).getByLabel("Numbers", { exact: true }).selectOption("fixed");
  await expect(row(page, "r")).toContainText("0.67");
  await pane(page).getByLabel("Numbers", { exact: true }).selectOption("standard");

  await edit(page, "M", "[[1, 2], [3, 4]]", "[[1, 2], [3, 5]]");
  await expect(row(page, "M")).toContainText("[[1, 2], [3, 5]]");
  await edit(page, "third", "1/3", "one third");
  await expect(list(page).getByRole("alert")).toContainText("that text is not");
  await list(page).getByRole("button", { name: "Cancel" }).click();
  await run(page, '"M" rcl "M" rcl *');
  await expect(top(page)).toContainText("[[7, 12], [18, 31]]");
  await audit(page, "the variables of the console");

  // Off: the value stays in the list and says what it needs. On again: it is back.
  const toggle = async (): Promise<void> => {
    await page.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Packs..." }).click();
    const dialog = page.locator("forge-packs-dialog");
    await dialog.locator("button[data-switch=math]").click();
    const confirm = dialog.locator("button[data-confirm]");
    if (await confirm.isVisible()) await confirm.click();
    await page.keyboard.press("Escape");
    await expect(dialog.locator("dialog[open]")).toHaveCount(0);
  };
  await toggle();
  await expect(row(page, "M")).toContainText(/Needs the .*pack, which is off/);
  await expect(list(page).getByRole("button", { name: "Recall M" })).toBeDisabled();
  await expect(list(page).getByRole("button", { name: "Recall r" })).toBeEnabled();
  await toggle();
  await expect(row(page, "M")).not.toContainText("Needs");
  await list(page).getByRole("button", { name: "Recall M" }).click();
  await expect(top(page)).toContainText("[[1, 2], [3, 5]]");

  // A pipeline with no other step of the pack reads the matrix too.
  await addOpByKeyboard(page, "recall");
  const name = page.locator("forge-param-form input#p-name");
  await name.fill("M");
  await expect(page.locator("forge-output tbody td")).toHaveText(["1", "2", "3", "5"]);
});

test("a function of one's own works in a formula, in the console and in a pipeline", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Open the calculator" }).click();
  await expect(pane(page).locator("[role=log]")).toContainText("Console ready");
  await pane(page).getByRole("button", { name: "Variables", exact: true }).click();
  await run(page, '"F(t)=t^2+q" algebra:define');
  await expect(row(page, "F")).toContainText("F(t)=q+t^2");
  await run(page, '"F(3)" algebra:fill-in');
  await expect(top(page)).toContainText("9+q");

  await input(page).fill("F(3)+1");
  await addOpByKeyboard(page, "fill in");
  await expectOutput(page, "10+q");
  await run(page, '"F(t)=t^2+5" algebra:define');
  await expectOutput(page, "15");

  // Show a letter that is inside a variable
  await run(page, '"z^2" "B" sto');
  await page.locator("forge-recipe").getByRole("button", { name: "Clear" }).click();
  await input(page).fill("B+1");
  await addOpByKeyboard(page, "reveal");
  await page.locator("forge-param-form").locator("#p-names").fill("z");
  await expectOutput(page, "1+z^2");
});
