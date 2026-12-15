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
import { addOpByKeyboard, cards, expect, input, openApp, outputText, test } from "./fixtures";

// Extract, Save as register and Copy path on the entries of a record or a list in the output pane (UI.md WP 3.5).

const JSON_TEXT = '{"a":{"b":"hello","odd key":[10,20]},"n":1}';

async function recordOutput(page: Page): Promise<void> {
  await openApp(page);
  await input(page).fill(JSON_TEXT);
  await addOpByKeyboard(page, "from-json value");
  await expect(page.locator("forge-output ul.tree")).toBeVisible();
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
}

async function act(page: Page, path: string, item: string): Promise<void> {
  await page
    .locator("forge-output")
    .getByRole("button", { name: `Actions for ${path}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

test("Extract adds value:get with the path of a nested field and the pipeline re-runs", async ({
  page,
}) => {
  await recordOutput(page);
  await act(page, "$.a.b", "Extract");
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).nth(1)).toContainText("get value");
  await expect(cards(page).nth(1).locator("input, textarea").first()).toHaveValue("$.a.b");
  await expect(outputText(page)).toHaveText("hello");
});

test("An odd key and a list element get the canonical path", async ({ page }) => {
  await recordOutput(page);
  await page.locator("forge-output summary", { hasText: "odd key" }).click();
  await act(page, '$.a["odd key"][1]', "Extract");
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
  await expect(outputText(page)).toHaveText("20");
});

test("Save as register adds a register step named from the key", async ({ page }) => {
  await recordOutput(page);
  const values = (): Promise<string[]> =>
    page
      .locator("forge-recipe")
      .locator("input, textarea")
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await act(page, "$.a.b", "Save as register");
  // a register card holds its child step: the register and its value:get
  await expect(cards(page)).toHaveCount(3);
  await expect(cards(page).nth(1)).toContainText("register");
  await expect(cards(page).nth(2)).toContainText("get value");
  await expect.poll(values).toEqual(expect.arrayContaining(["b", "$.a.b"]));
  await act(page, "$.a.b", "Save as register");
  await expect(cards(page)).toHaveCount(5);
  await expect.poll(values).toEqual(expect.arrayContaining(["b", "b-2"]));
  // a register passes its data on: the output is still the record
  await expect(page.locator("forge-output ul.tree")).toBeVisible();
});

test("Copy path copies the canonical path", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await recordOutput(page);
  await act(page, '$.a["odd key"]', "Copy path");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('$.a["odd key"]');
});

test("The actions are reachable by keyboard", async ({ page }) => {
  await recordOutput(page);
  const trigger = page
    .locator("forge-output")
    .getByRole("button", { name: "Actions for $.n", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveCount(3);
  await page.keyboard.press("Enter");
  await expect(cards(page)).toHaveCount(2);
  await expect(outputText(page)).toHaveText("1");
});

test("Text output has no entry actions", async ({ page }) => {
  await openApp(page);
  await input(page).fill("abc");
  await expect(outputText(page)).toHaveText("abc");
  await expect(page.locator("forge-output forge-menu.entry-actions")).toHaveCount(0);
});
