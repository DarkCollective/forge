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
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { cards, expect, openApp, opSearch, test } from "./fixtures";

// xl1: the reference pages of the `relix:` words (/ops/relix/<word>/, UI.md section 8.2) and the links to the Relix website,
// on the page and in the help dialog. It runs in the project `packs` (the name matches `playwright.config.ts`'s packs specs):
// following Open in Forge needs the build in which the pack can be turned on.

const SITE = "https://relix.darkcollective.com/reference/";
const grid = (page: Page): Locator => page.locator("forge-output [role=grid]");
const dialog = (page: Page): Locator => page.locator("forge-op-help dialog");

test.describe("the reference pages of the Relix words", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a word's page has its content, the Relix reference section and an example", async ({
    page,
  }) => {
    const response = await page.goto("/ops/relix/rolling/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("relix:rolling operation | Forge");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("relix:rolling");
    await expect(page.getByRole("heading", { level: 2, name: "Examples" })).toBeVisible();
    const section = page.getByRole("heading", { level: 2, name: "Relix reference" });
    await expect(section).toBeVisible();
    const link = page.locator("#relix-reference ~ ul.links a");
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("href", `${SITE}operators/rolling.html`);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.locator("#relix-reference ~ ul.links")).toContainText(
      "external site: relix.darkcollective.com",
    );
    await expect(page.locator("#relix-reference ~ p").first()).toContainText(
      "relix-core 1.0.0-rc13",
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://forge.darkcollective.com/ops/relix/rolling/",
    );
  });

  test("a word with two reference pages shows two links, a terminal shows none", async ({
    page,
  }) => {
    await page.goto("/ops/relix/window/");
    await expect(page.locator("#relix-reference ~ ul.links a")).toHaveCount(2);
    await page.goto("/ops/relix/run/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("relix:run");
    await expect(page.locator("#relix-reference")).toHaveCount(0);
    await expect(page.locator('a[href*="relix.darkcollective.com"]')).toHaveCount(0);
  });

  test("the index lists the Relix words under their own categories", async ({ page }) => {
    await page.goto("/ops/");
    await expect(page.locator('a[href="/ops/relix/rolling/"]')).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Categories" })).toContainText(
      "Relix: windows",
    );
  });

  test("the sitemap lists the Relix pages", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    expect(xml).toContain("<loc>https://forge.darkcollective.com/ops/relix/rolling/</loc>");
    expect(xml).toContain("<loc>https://forge.darkcollective.com/ops/relix/_3e_text/</loc>");
  });

  test("Open in Forge turns the pack on, loads the example and bakes the reference's answer", async ({
    page,
  }) => {
    await page.goto("/ops/relix/rolling/");
    await page
      .getByRole("link", { name: /^Open in Forge/ })
      .first()
      .click();
    await page
      .locator("forge-pack-offer-dialog")
      .getByRole("button", { name: "Turn on and open" })
      .click();
    await expect(cards(page).first()).toBeVisible();
    await expect(page.locator("forge-output .pill.stale")).toHaveCount(0, { timeout: 60_000 });
    await expect(grid(page)).toBeVisible({ timeout: 60_000 });
    await expect(grid(page)).toHaveAttribute("aria-label", "Table, 5 rows, 4 columns");
    const running = ["100", "220", "310", "80", "175"];
    for (const [r, value] of running.entries()) {
      await expect(grid(page).locator(`[data-r="${r + 1}"][data-c="4"]`)).toHaveText(value);
    }
    await expect(page.locator("forge-recipe [role=alert]")).toHaveCount(0);
  });

  test("the page is axe clean and readable at 320 px", async ({ page }) => {
    await page.goto("/ops/relix/rolling/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await audit(page, "relix rolling");
    await page.setViewportSize({ width: 320, height: 800 });
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(wide).toBe(false);
    await audit(page, "relix rolling 320");
  });
});

const CSV = "id,status,total\n1,paid,10\n2,open,5\n";

async function openRecipe(page: Page): Promise<void> {
  const recipe = {
    forge: 1,
    steps: [
      { kind: "op", op: "csv:parse", params: {} },
      { kind: "op", op: "relix:select", params: { cond: "total > 5" } },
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

async function openHelp(page: Page, qname: string): Promise<void> {
  await page.keyboard.press("Alt+1");
  await expect(opSearch(page)).toBeFocused();
  await opSearch(page).fill(qname);
  await page.keyboard.press("Enter");
  await expect(
    page
      .locator(
        `forge-operations .section:not([data-kind=suggested]) [role=option][title="${qname}"]`,
      )
      .first(),
  ).toBeFocused();
  await page.keyboard.press("?");
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator("h2")).toHaveText(qname);
}

test.describe("the help dialog of a Relix word", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("has the Reference page link and the Relix reference link, each in a new tab", async ({
    page,
  }) => {
    await openRecipe(page);
    await openHelp(page, "relix:rolling");
    const own = dialog(page).getByRole("link", { name: "Reference page" });
    await expect(own).toHaveAttribute("href", "/ops/relix/rolling/");
    const relix = dialog(page).getByRole("link", { name: /^Relix reference/ });
    await expect(relix).toHaveCount(1);
    await expect(relix).toHaveAttribute("href", `${SITE}operators/rolling.html`);
    await expect(relix).toHaveAttribute("target", "_blank");
    await expect(relix).toHaveAttribute("rel", "noopener noreferrer");
    // the plain-text section of the reference holds no link, as before
    expect(await dialog(page).locator("section.reference a").count()).toBe(0);
  });

  test("a word with two pages has two links, and a terminal word has the page link only", async ({
    page,
  }) => {
    await openRecipe(page);
    await openHelp(page, "relix:window");
    await expect(dialog(page).getByRole("link", { name: /^Relix reference/ })).toHaveCount(2);
    await page.keyboard.press("Escape");
    await openHelp(page, "relix:run");
    await expect(dialog(page).getByRole("link", { name: "Reference page" })).toHaveAttribute(
      "href",
      "/ops/relix/run/",
    );
    await expect(dialog(page).getByRole("link", { name: /^Relix reference/ })).toHaveCount(0);
  });
});
