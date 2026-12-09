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
import { expect, openApp, test } from "./fixtures";

// RL6 (RELIX-LANES.md section 11.2): "View recipe as text" with the JSON tab, for a recipe that has a slot step. It runs in the
// project `packs`, against the build with the internal packs (`npm run build:internal`), because the Relix pack is internal.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";

const op = (name: string, extra: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  ...extra,
});

const slotRecipe = {
  forge: 1,
  steps: [
    op("csv:parse"),
    op("relix:theta-join", {
      pipe: "left",
      params: { on: "id = id" },
      right: { steps: [op("csv:parse"), op("relix:select", { params: { cond: "total > 5" } })] },
    }),
  ],
} as unknown as Recipe;

async function open(page: Page): Promise<void> {
  const enc = await encodeShare({ recipe: slotRecipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page, `#${enc.fragment}`);
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
}

const dialog = (page: Page) => page.locator("forge-fl-dialog");

test.describe("View as text: the JSON tab", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a slot pipeline: FL and JSON name the slot lane, and the JSON is the pipeline", async ({
    page,
  }) => {
    await open(page);
    await page.getByRole("button", { name: "View FL", exact: true }).click();
    await expect(
      dialog(page).getByRole("heading", { name: "View pipeline as text" }),
    ).toBeVisible();
    const tabs = dialog(page).getByRole("tab");
    await expect(tabs.first()).toHaveText("FL");
    await expect(tabs.last()).toHaveText("JSON");
    await expect(dialog(page).locator("pre.code")).toContainText("recipe:peek");

    await tabs.last().click();
    await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
    const code = dialog(page).locator("pre.code");
    await expect(code).toContainText('"right"');
    const json = (await code.innerText()).replace(/^\s*\d+\s?/gm, "");
    const parsed = JSON.parse(json) as { steps: { right?: { steps: unknown[] } }[] };
    expect(parsed.steps[1]?.right?.steps).toHaveLength(2);
    await expect(dialog(page).getByRole("button", { name: "Copy" })).toBeVisible();
  });

  for (const [id, label] of [
    ["light", "Light"],
    ["dark", "Dark"],
    ["contrast", "High contrast"],
  ] as const) {
    test(`axe: the JSON tab, ${label} theme`, async ({ page }) => {
      await open(page);
      await page.getByRole("button", { name: /^Theme/ }).click();
      await page.getByRole("menuitemradio", { name: label }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", id);
      await page.getByRole("button", { name: "View FL", exact: true }).click();
      await dialog(page).getByRole("tab", { name: "JSON" }).click();
      await expect(dialog(page).locator("pre.code")).toContainText('"steps"');
      await audit(page, `view as json ${id}`);
    });
  }
});
