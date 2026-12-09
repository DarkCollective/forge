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
import { cards, expect, openApp, test } from "./fixtures";

// R7b (RELIX.md section 9.2): "Import text", the dialog that reads a `.relix` script into recipe steps. It runs in the project
// `packs`, against the build with the internal packs (`npm run build:internal`), because the pack is internal.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  params,
});

async function hashOf(steps: unknown[], text = CSV): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

/** Opens a recipe from a link and turns the pack on from the offer. */
async function open(page: Page, steps: unknown[]): Promise<void> {
  await openApp(page, await hashOf(steps));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(steps.length);
}

const button = (page: Page) => page.locator("forge-recipe button[data-action=import-text]");
const dialog = (page: Page) => page.locator("forge-import-dialog");
const script = (page: Page) => dialog(page).locator("textarea.script");

const QUERY = [
  "V := { SELECT total > 5 (orders) };",
  "query { PROJECT id, total (V JOIN customers) };",
].join("\n");

const start = [op("relix:input", { tab: "Input 1" }), op("relix:distinct")];

test.describe("Import text", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("without the pack there is no button, and the pipeline pane is as it was", async ({
    page,
  }) => {
    await openApp(page);
    await expect(button(page)).toHaveCount(0);
    await expect(page.locator("forge-recipe button[data-action=view-text]")).toHaveCount(0);
  });

  test("a script is checked, its names are bound and its steps replace the pipeline", async ({
    page,
  }) => {
    await open(page, start);
    await expect(button(page)).toBeVisible();
    await button(page).click();
    await expect(dialog(page).getByRole("heading", { name: "Import Relix" })).toBeVisible();
    await script(page).fill(QUERY);
    const names = dialog(page).locator("[data-part=names]");
    await expect(names).toContainText("orders", { timeout: 30_000 });
    await expect(names).toContainText("customers");
    // a name with no tab of that name is offered a new tab, and a tab of that name is preselected
    await expect(names.locator("[data-name=orders] select").first()).toHaveValue("new:orders");
    await names.locator("[data-name=orders] select").first().selectOption("tab:Input 1");
    await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
    await expect(dialog(page).locator("dialog[open]")).toHaveCount(0);
    // input, select, join, its right lane (the customers input) and the project
    await expect(cards(page)).toHaveCount(5);
    await expect(cards(page).first()).toContainText(/input/i);
    // the name that was left on its default made an empty tab of its name
    await expect(page.locator("forge-input [role=tab]", { hasText: "customers" })).toHaveCount(1);
  });

  test("a syntax error shows its position and nothing can be imported", async ({ page }) => {
    await open(page, start);
    await button(page).click();
    await script(page).fill("query { SELECT a = 1 (T)");
    const err = dialog(page).locator("[data-part=syntax-error]");
    await expect(err).toContainText("Line 1, column 8", { timeout: 30_000 });
    await expect(err).toContainText("Nothing is imported");
    await expect(dialog(page).locator("button[data-action=import]")).toBeDisabled();
  });

  test("refused statements are listed with their positions, and a source is never bound for the person", async ({
    page,
  }) => {
    await open(page, start);
    await button(page).click();
    await script(page).fill(
      [
        'connection shop from database { url: "jdbc:h2:mem:shop" };',
        'source Orders from csv("o.csv") { header: true };',
        'import "other.relix";',
        "query { DISTINCT (Orders) };",
      ].join("\n"),
    );
    const refused = dialog(page).locator("[data-part=refused]");
    await expect(refused).toContainText("Left out (3)", { timeout: 30_000 });
    await expect(refused).toContainText("Line 1, column 1");
    await expect(refused).toContainText("Line 2, column 1");
    await expect(refused).toContainText("Line 3, column 1");
    await expect(refused).toContainText("bind 'Orders' to an input tab");
    const importButton = dialog(page).locator("button[data-action=import]");
    // the source's name has no choice made: the person has to bind it
    await expect(importButton).toBeDisabled();
    await dialog(page).locator("[data-name=Orders] select").first().selectOption("tab:Input 1");
    await expect(importButton).toBeEnabled();
    await expect(importButton).toContainText("Import without 3 refused");
    await importButton.click();
    await expect(cards(page)).toHaveCount(2);
  });

  test("the steps can be added after the ones that are there", async ({ page }) => {
    await open(page, start);
    await button(page).click();
    await script(page).fill("query { DISTINCT (Input_1) };");
    await dialog(page).getByLabel("Add the imported steps after them").check();
    await expect(dialog(page).locator("[data-name=Input_1]")).toBeVisible({ timeout: 30_000 });
    await dialog(page).getByRole("button", { name: "Import", exact: true }).click();
    await expect(cards(page)).toHaveCount(4);
  });

  for (const [id, label] of [
    ["light", "Light"],
    ["dark", "Dark"],
    ["contrast", "High contrast"],
  ] as const) {
    test(`axe: the dialog with a checked script, ${label} theme`, async ({ page }) => {
      await open(page, start);
      await page.getByRole("button", { name: /^Theme/ }).click();
      await page.getByRole("menuitemradio", { name: label }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", id);
      await button(page).click();
      await script(page).fill(
        [
          'source Orders from csv("o.csv") { header: true };',
          'import "x.relix";',
          "V := { SELECT total > 5 (Orders) };",
          "query { V UNION V };",
        ].join("\n"),
      );
      await expect(dialog(page).locator("[data-part=names]")).toContainText("Orders", {
        timeout: 30_000,
      });
      await expect(dialog(page).locator("[data-part=notes]")).toContainText("used 2 times");
      await audit(page, `import ${id}`);
      // and the error state
      await script(page).fill("query { SELECT");
      await expect(dialog(page).locator("[data-part=syntax-error]")).toBeVisible({
        timeout: 30_000,
      });
      await audit(page, `import error ${id}`);
    });
  }
});
