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

// R7a (RELIX.md section 9.1): "View as Relix", the Relix tab of the "View as text" dialog. It runs in the project `packs`,
// against the build with the internal packs (`npm run build:internal`), because the pack is internal.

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

const button = (page: Page) => page.locator("forge-recipe button[data-action=view-text]");
const dialog = (page: Page) => page.locator("forge-fl-dialog");
const code = (page: Page) => dialog(page).locator("pre.code");

const chain = [
  op("csv:parse"),
  op("relix:select", { cond: "total > 5" }),
  op("relix:project", { columns: "id, total" }),
  op("relix:run"),
];

test.describe("View as Relix", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a pipeline with no Relix step has no button, and the FL dialog is as it was", async ({
    page,
  }) => {
    await openApp(page, await hashOf([op("csv:parse")]));
    await expect(cards(page)).toHaveCount(1);
    await expect(button(page)).toHaveCount(0);
    await page.getByRole("button", { name: "View FL", exact: true }).click();
    await expect(
      dialog(page).getByRole("heading", { name: "View pipeline as text" }),
    ).toBeVisible();
    await expect(dialog(page).getByRole("tab")).toHaveText(["FL", "JSON"]);
  });

  test("the button opens the Relix tab: keywords, then symbols, and what the text leaves out", async ({
    page,
  }) => {
    await open(page, chain);
    await button(page).click();
    await expect(dialog(page).getByRole("tab", { name: "Relix" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(code(page)).toContainText("SELECT total > 5", { timeout: 30_000 });
    await expect(code(page)).toContainText("PROJECT id, total");
    const lost = dialog(page).locator(".lost");
    await expect(lost).toContainText("What the text leaves out");
    await expect(lost).toContainText("1 step before");
    await expect(lost).toContainText("relix:run");
    await dialog(page).getByLabel("Spelling").selectOption("glyphs");
    await expect(code(page)).toContainText("σ total > 5");
    await expect(code(page)).toContainText("π id, total");
    await dialog(page).getByRole("tab", { name: "FL" }).click();
    await expect(dialog(page).locator("pre.code")).toContainText("relix:select");
  });

  test("include data writes the tab as an inline table", async ({ page }) => {
    await open(page, [
      op("relix:input", { tab: "Input 1" }),
      op("relix:select", { cond: "total > 5" }),
    ]);
    await button(page).click();
    await expect(code(page)).toContainText("SELECT total > 5", { timeout: 30_000 });
    await expect(code(page)).not.toContainText("csv[");
    await dialog(page).getByLabel("Include data").check();
    await expect(code(page)).toContainText("csv[");
    await expect(code(page)).toContainText("1, paid, 10");
  });

  for (const [id, label] of [
    ["light", "Light"],
    ["dark", "Dark"],
    ["contrast", "High contrast"],
  ] as const) {
    test(`axe: the Relix tab, ${label} theme`, async ({ page }) => {
      await open(page, chain);
      await page.getByRole("button", { name: /^Theme/ }).click();
      await page.getByRole("menuitemradio", { name: label }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", id);
      await button(page).click();
      await expect(code(page)).toContainText("SELECT total > 5", { timeout: 30_000 });
      await audit(page, `view as relix ${id}`);
    });
  }
});
