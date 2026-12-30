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
import { addOpByKeyboard, expect, expectOutput, input, openApp, test } from "./fixtures";

// Variables in the pipeline (RECIPES.md Appendix F): the same ones as the console's.

const consolePane = (page: Page) => page.locator("forge-console");
const stored = (page: Page) => page.locator("forge-bake-controls .stored");
const form = (page: Page) => page.locator("forge-param-form");
const run = (page: Page) => page.getByRole("button", { name: "Run", exact: true });

async function line(page: Page, text: string): Promise<void> {
  const field = consolePane(page).locator("input#cmd");
  await expect(field).not.toHaveAttribute("readonly");
  await field.fill(text);
  await field.press("Enter");
  await expect(field).not.toHaveAttribute("readonly");
}

async function openVariables(page: Page): Promise<void> {
  await page.keyboard.press("Alt+5");
  await consolePane(page).getByRole("button", { name: "Variables", exact: true }).click();
}

const link = async (recipe: unknown, text: string): Promise<string> => {
  const enc = await encodeShare({
    recipe: recipe as Recipe,
    input: new TextEncoder().encode(text),
  });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
};

test("a Variable block keeps its value on Run, and the console and another step read it", async ({
  page,
}) => {
  await openApp(page);
  await openVariables(page);
  const list = page.getByRole("region", { name: "Variables" });
  await input(page).fill("3");

  await page.getByRole("button", { name: "Add block" }).click();
  await page.getByRole("menuitem", { name: /^Variable/ }).click();
  await page.locator("forge-recipe").getByLabel("Variable name").fill("shift");
  await page.locator("forge-recipe").getByLabel("Variable name").press("Enter");
  await page.locator("forge-recipe").getByLabel("Keep the value").selectOption("In this browser");

  // An auto-run changes nothing.
  await expect(stored(page)).toHaveText("Press Run to store shift.");
  await expect(list).toContainText("No variables yet");
  await run(page).click();
  await expect(stored(page)).toHaveText("Stored shift.");
  await expect(list.getByRole("listitem")).toContainText("shift");
  // While the console starts, all its buttons are off.
  await expect(consolePane(page).locator("input#cmd")).not.toHaveAttribute("readonly");
  await expect(consolePane(page).getByRole("checkbox", { name: "Keep stack" })).toBeEnabled();
  await audit(page, "a kept variable in the pipeline");

  // The console changes it: a whole number, which a setting of an operation can take.
  await line(page, '3 "shift" sto');
  await addOpByKeyboard(page, "rot");
  await form(page).getByRole("button", { name: "Use a variable for amount" }).press("Enter");
  const pick = form(page).locator("select#p-amount");
  await expect(pick.locator("optgroup")).toHaveAttribute("label", "Kept in this browser");
  await expect(pick).toHaveValue("kept:shift");
  await audit(page, "a kept variable picked");
});

test("a pipeline that reads a variable runs again when the console changes it", async ({
  page,
}) => {
  const recipe = {
    forge: 1,
    steps: [
      { kind: "op", op: "var:recall", params: { name: "word" } },
      { kind: "op", op: "text:upper" },
    ],
  };
  await openApp(page, await link(recipe, ""));
  await expect(page.locator("forge-output")).toContainText("there is no variable named 'word'");
  await page.keyboard.press("Alt+5");
  await line(page, '"hello" "word" sto');
  await expectOutput(page, "HELLO");
  await line(page, '"bye" "word" sto');
  await expectOutput(page, "BYE");
  // A run that only reads stores nothing.
  await expect(stored(page)).toHaveCount(0);

  // The settings of the recall step suggest the names there are.
  await expect(form(page).locator("datalist option")).toHaveAttribute("value", "word");
});

test("a counter counts each Run once, and the link says what it needs", async ({ page }) => {
  const recipe = {
    forge: 1,
    steps: [
      { kind: "op", op: "var:recall", params: { name: "log" } },
      {
        kind: "op",
        op: "classical:vigenere-encrypt",
        params: { key: "B" },
      },
      { kind: "register", name: "log", keep: true, steps: [] },
    ],
  };
  await openApp(page, await link(recipe, ""));
  await page.keyboard.press("Alt+5");
  await line(page, '"A" "log" sto');
  await expectOutput(page, "B");
  await run(page).click();
  await expect(stored(page)).toHaveText("Stored log.");
  await expectOutput(page, "B");
  await run(page).click();
  await expectOutput(page, "C");
  await line(page, '"log" rcl');
  await expect(consolePane(page).locator(".levels")).toContainText("43");

  await page.getByRole("button", { name: "Share" }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("needs a version of Forge with variables");
  const include = dialog.getByRole("checkbox", { name: /Include log/ });
  await expect(include).not.toBeChecked();
  const url = dialog.getByLabel(/^Link \(/);
  await expect(url).not.toHaveValue(/&k=/);
  await include.check();
  await expect(url).toHaveValue(/&k=/);
  await audit(page, "sharing a variable");
});

test("a link brings variables, and the person says which are stored", async ({ page }) => {
  const recall = (name: string) => ({ kind: "op", op: "var:recall", params: { name } });
  const upper = { kind: "op", op: "text:upper" };
  const enc = await encodeShare({
    recipe: { forge: 1, steps: [recall("mine"), recall("word"), upper] } as Recipe,
    variables: [
      { name: "word", data: '["str","hello"]' },
      { name: "mine", data: '["str","theirs"]' },
    ],
  });
  if (!enc.ok) throw new Error(enc.error.message);

  await openApp(page);
  await openVariables(page);
  await line(page, '"ours" "mine" sto');
  await page.evaluate((hash) => (window.location.hash = hash), enc.fragment);
  const dialog = page.getByRole("dialog", { name: "Variables in this link" });
  await expect(dialog.getByRole("checkbox", { name: /^Add word/ })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: /^Replace my mine/ })).not.toBeChecked();
  await expect(dialog).toContainText('"ours"');
  await audit(page, "the variables of a link");
  await dialog.getByRole("button", { name: "Store it", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expectOutput(page, "HELLO");
  const list = page.getByRole("region", { name: "Variables" });
  await expect(list.locator("[data-name=mine]")).toContainText("ours");

  // The same link again asks only about the one that is still different.
  await page.evaluate(() => (window.location.hash = ""));
  await page.evaluate((hash) => (window.location.hash = hash), enc.fragment);
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Store nothing" }).click();
  await expect(list.locator("[data-name=mine]")).toContainText("ours");
});
