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
import { cards, expect, openApp, opSearch, test } from "./fixtures";

// The search scope of the Operations pane (UI.md section 2.3, T45): a pack that is off is searched only when the person
// picks that scope, and a result from it goes through the enable offer.

const row = (page: import("@playwright/test").Page) =>
  page.locator('forge-operations [role="option"][title^="enigma:encrypt"]');

test("search finds an op of an off pack only under All packs, and adding it opens the enable offer", async ({
  page,
}) => {
  await openApp(page);
  await opSearch(page).fill("enigma");
  await expect(page.locator("forge-operations .empty")).toContainText("No operations match");

  const scope = page.locator("forge-operations #op-scope-button");
  await expect(scope).toContainText("Turned on");
  await scope.click();
  await page.locator("forge-operations").getByRole("radio", { name: "All packs" }).check();
  await expect(scope).toContainText("All packs");

  await expect(row(page)).toBeVisible();
  await expect(row(page)).toContainText("in the Cipher machines pack");

  await row(page).dblclick();
  const dialog = page.locator("forge-pack-offer-dialog dialog[open]");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Cipher machines");
  // Nothing was added or turned on by the choice itself.
  await expect(cards(page)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(cards(page)).toHaveCount(0);
});

test("a pack: word restricts the search, and the choice of scope is remembered", async ({
  page,
}) => {
  await openApp(page);
  await opSearch(page).fill("pack:machines enigma");
  await expect(row(page)).toBeVisible();
  await expect(page.locator("forge-operations .scope-note")).toContainText("pack:");

  await opSearch(page).fill("");
  const scope = page.locator("forge-operations #op-scope-button");
  await scope.click();
  await page.locator("forge-operations").getByRole("radio", { name: "Specific packs" }).check();
  await page.locator("forge-operations").getByRole("checkbox", { name: "Cipher machines" }).check();
  await page.locator("forge-operations").getByRole("checkbox", { name: "Core" }).uncheck();
  await expect(scope).toContainText("Cipher machines");

  await page.reload();
  await expect(page.locator("forge-operations #op-scope-button")).toContainText("Cipher machines");
  await opSearch(page).fill("enigma");
  await expect(row(page)).toBeVisible();
});

test("a query of only a pack: word lists the ops of that pack", async ({ page }) => {
  await openApp(page);
  await opSearch(page).fill("pack:machines");
  await expect(row(page)).toBeVisible();
  await expect(row(page)).toContainText("in the Cipher machines pack");
  await expect(page.locator('forge-operations [role="option"][title^="hex:"]')).toHaveCount(0);
});
