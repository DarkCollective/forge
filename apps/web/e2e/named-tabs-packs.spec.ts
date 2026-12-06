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
import { cards, expect, openApp, test } from "./fixtures";

// RW10, part 1, in the project `packs` (the build with the internal packs): the text imported by "Import text" (R7b) reads
// its names from input tabs, and the bake gets those tabs by name.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";

async function open(page: Page): Promise<void> {
  const recipe = {
    forge: 1,
    steps: [
      { kind: "op", op: "relix:input", params: { tab: "Input 1" } },
      { kind: "op", op: "relix:distinct", params: {} },
    ],
  } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page, `#${enc.fragment}`);
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(2);
}

test.describe("imported text bakes with its tabs", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a script over the tab Input 1 bakes to its rows", async ({ page }) => {
    await open(page);
    await page.locator("forge-recipe button[data-action=import-text]").click();
    const dialog = page.locator("forge-import-dialog");
    await dialog.locator("textarea.script").fill("query { PROJECT id, total (orders) };");
    const names = dialog.locator("[data-part=names]");
    await expect(names).toContainText("orders", { timeout: 30_000 });
    await names.locator("[data-name=orders] select").first().selectOption("tab:Input 1");
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(dialog.locator("dialog[open]")).toHaveCount(0);
    await expect(page.locator("forge-output .pill.stale")).toHaveCount(0, { timeout: 60_000 });
    const output = page.locator("forge-output");
    await expect(output).toContainText("10", { timeout: 60_000 });
    await expect(output).toContainText("total");
    await expect(output).not.toContainText("There is no such tab");
  });
});
