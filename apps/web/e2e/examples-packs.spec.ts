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
import { cards, expect, openApp, test } from "./fixtures";

// The Examples page (UI.md section 8.3), in the project `packs`: the page is static, but its link opens a recipe of the
// Relix pack with two named tabs, so the whole path is followed: the page, Open in Forge, the offer to turn the pack on,
// the bake and the result table. The rows are those of examples.test.ts (the same recipe, baked in node).

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

/** The result: region, customer (12 hex digits of the SHA-256 of the address), burst, failures, attempts, started. */
const ROWS: readonly (readonly string[])[] = [
  ["APAC", "e245111f6151", "1", "2", "2", "2026-12-01T02:00:00Z"],
  ["APAC", "f9dc7ba56872", "1", "1", "1", "2026-12-01T03:00:00Z"],
  ["EU", "b5fc85e55755", "1", "3", "4", "2026-12-01T09:00:00Z"],
  ["EU", "c828d6b93b6a", "1", "2", "3", "2026-12-01T12:00:00Z"],
  ["NA", "c42f5d0033a8", "1", "4", "4", "2026-12-01T10:00:00Z"],
  ["NA", "c42f5d0033a8", "2", "3", "3", "2026-12-01T16:00:00Z"],
];

const grid = (page: Page) => page.locator("forge-output [role=grid]");

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

test.describe("the Examples page", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("is served, has one h1, links to the app and holds the example", async ({ page }) => {
    const response = await page.goto("/examples/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Examples");
    await expect(page.getByRole("link", { name: "Examples", exact: true }).first()).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByText("in the clear")).toBeVisible();
    // The result table of the page has the six rows, and the Relix text is there.
    const table = page.getByRole("table", { name: /The result/ });
    await expect(table.getByRole("row")).toHaveCount(ROWS.length + 1);
    await expect(page.locator("pre.code")).toContainText("SESSIONIZE");
    await expect(page.locator("pre.code")).toContainText("fl.sha2.digest");
  });

  test("Open in Forge loads the recipe with its two tabs, bakes it and shows the result", async ({
    page,
  }) => {
    await page.goto("/examples/");
    await page.getByRole("link", { name: "Open in Forge" }).click();
    await page
      .locator("forge-pack-offer-dialog")
      .getByRole("button", { name: "Turn on and open" })
      .click();
    await expect(cards(page)).toHaveCount(9);
    await expect(page.locator("forge-input [role=tab]")).toHaveText([
      /Input 1/,
      /events/,
      /customers/,
    ]);
    await expect(page.locator("forge-output .pill.stale")).toHaveCount(0, { timeout: 60_000 });
    await expect(grid(page)).toBeVisible({ timeout: 60_000 });
    await expect(grid(page)).toHaveAttribute("aria-label", "Table, 6 rows, 6 columns");
    for (const [r, row] of ROWS.entries()) {
      for (const [c, text] of row.entries()) {
        await expect(grid(page).locator(`[data-r="${r + 1}"][data-c="${c + 1}"]`)).toHaveText(text);
      }
    }
    await expect(page.locator("forge-output")).not.toContainText("example.com");
    // No parameter field reports an error once the checks are done: the `fl.*` calls are not unknown (ex3).
    await expect(page.locator("forge-param-form .ext-status", { hasText: "Checking" })).toHaveCount(
      0,
      { timeout: 60_000 },
    );
    await expect(page.locator("forge-param-form .ext-status .bad")).toHaveCount(0);
    await expect(page.locator("forge-param-form", { hasText: "Check:" })).toHaveCount(0);
  });

  test("with the pack already on, the link opens straight away", async ({ page }) => {
    await page.goto("/examples/");
    await page.getByRole("link", { name: "Open in Forge" }).click();
    await page
      .locator("forge-pack-offer-dialog")
      .getByRole("button", { name: "Turn on and open" })
      .click();
    await expect(cards(page)).toHaveCount(9);
    await page.goto("/examples/");
    await page.getByRole("link", { name: "Open in Forge" }).click();
    await expect(page.locator("forge-pack-offer-dialog dialog[open]")).toHaveCount(0);
    await expect(cards(page)).toHaveCount(9);
    await expect(grid(page)).toBeVisible({ timeout: 60_000 });
    await expect(grid(page)).toHaveAttribute("aria-label", "Table, 6 rows, 6 columns");
  });

  for (const [label, id] of THEMES) {
    test(`has no axe violations in the ${id} theme`, async ({ page }) => {
      await openApp(page);
      await setTheme(page, label, id);
      await page.goto("/examples/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await audit(page, `examples ${id}`);
    });
  }

  test("is readable at 320 px without scrolling sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/examples/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(wide).toBe(false);
    await audit(page, "examples 320");
  });
});
