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
// The search box of the reference pages (UI.md section 8.2) in the production build: any operation of the build is found,
// pack operations included, with the scope control of the Operations pane. The shared fixture fails every test on a console
// message or a CSP violation, so a clean run also shows the page script and its fetch of the index obey the CSP.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const box = (page: Page) => page.getByRole("searchbox", { name: "Search operations" });
const results = (page: Page) => page.locator("[data-site-search-results] li");
const status = (page: Page) => page.locator("[data-site-search-status]");
const scopeButton = (page: Page) => page.locator("#site-search-scope-button");

/** Types a query and waits for the index to have loaded (the scope control appears with it). */
async function search(page: Page, query: string): Promise<void> {
  await box(page).fill(query);
  await expect(scopeButton(page)).toBeVisible();
}

test.describe("search on the reference site", () => {
  test("a search box is on the index and on an operation page, and the index still lists everything", async ({
    page,
  }) => {
    for (const path of ["/ops/", "/ops/enigma/encrypt/"]) {
      await page.goto(path);
      await expect(page.getByRole("search")).toBeVisible();
      await expect(box(page)).toBeVisible();
    }
    await page.goto("/ops/");
    await expect(page.locator('a[href="/ops/enigma/encrypt/"]')).toHaveCount(1);
  });

  test("the index is fetched on first use, not on load", async ({ page }) => {
    const requests: string[] = [];
    page.on("request", (r) => requests.push(new URL(r.url()).pathname));
    await page.goto("/ops/");
    await expect(box(page)).toBeVisible();
    expect(requests).not.toContain("/ops/search-index.json");
    await box(page).focus();
    await expect(scopeButton(page)).toBeVisible();
    expect(requests).toContain("/ops/search-index.json");
  });

  test("typing enigma lists enigma:encrypt with its pack, under All packs, the default", async ({
    page,
  }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await expect(scopeButton(page)).toContainText("All packs");
    const row = results(page).filter({ has: page.locator('a[href="/ops/enigma/encrypt/"]') });
    await expect(row).toHaveCount(1);
    await expect(row.locator("code")).toHaveText("enigma:encrypt");
    await expect(row).toContainText("in the Cipher machines pack");
    // guides may match the word too, and are counted in the same line
    await expect(status(page)).toHaveText(/^\d+ operations?( and \d+ guides?)? found/);
  });

  test("a core operation has no pack note", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "entropy");
    const row = results(page).filter({ has: page.locator('a[href="/ops/analysis/entropy/"]') });
    await expect(row).toHaveCount(1);
    await expect(row.locator("span.value-meta")).toHaveCount(0);
  });

  test("Turned on, in a fresh browser, leaves out pack operations; All packs brings them back; the choice is remembered", async ({
    page,
  }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await expect(results(page).first()).toBeVisible();

    await scopeButton(page).click();
    const menu = page.locator("#site-search-scope-menu");
    await expect(menu).toBeVisible();
    await menu.getByRole("radio", { name: "Turned on" }).check();
    await expect(scopeButton(page)).toContainText("Turned on");
    await expect(results(page)).toHaveCount(0);
    await expect(status(page)).toContainText('No operations or guides match "enigma"');

    await page.reload();
    await search(page, "enigma");
    await expect(scopeButton(page)).toContainText("Turned on");
    await expect(results(page)).toHaveCount(0);

    await scopeButton(page).click();
    await page.locator("#site-search-scope-menu").getByRole("radio", { name: "All packs" }).check();
    await expect(results(page).first()).toContainText("in the Cipher machines pack");
    expect(await page.evaluate(() => localStorage.getItem("forge.siteOpsScope"))).toBe(
      '{"kind":"all"}',
    );
    expect(await page.evaluate(() => localStorage.getItem("forge.opsScope"))).toBeNull();
  });

  test("Turned on reads the packs this browser has turned on from the app's store, and writes nothing", async ({
    page,
  }) => {
    await page.goto("/ops/");
    // What the app stores (persist/db.ts, packs/store.ts), put there the way the app would.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("forge", 1);
          open.onupgradeneeded = () => {
            open.result.createObjectStore("recipes", { keyPath: "id" });
            open.result.createObjectStore("kv", { keyPath: "key" });
          };
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction("kv", "readwrite");
            tx.objectStore("kv").put({
              key: "packs",
              value: {
                v: 1,
                packs: {
                  machines: {
                    enabled: true,
                    version: "1",
                    granted: { effects: [], csp: {} },
                    at: 1,
                  },
                },
                pending: null,
              },
            });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await page.reload();
    await search(page, "enigma");
    await scopeButton(page).click();
    await page.locator("#site-search-scope-menu").getByRole("radio", { name: "Turned on" }).check();
    await expect(results(page).filter({ hasText: "enigma:encrypt" })).toHaveCount(1);
    // another pack, which is off in this browser, stays out
    await box(page).fill("bip39");
    await expect(page.getByText("No operations or guides match")).toBeVisible();
    await expect(results(page)).toHaveCount(0);
  });

  test("the first visit does not create the app's database", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    expect(
      await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
    ).not.toContain("forge");
  });

  test("pack: words work, and a query of only pack: words lists that source's operations", async ({
    page,
  }) => {
    await page.goto("/ops/");
    await search(page, "pack:identifiers");
    const links = page.locator("[data-site-search-results] a");
    await expect(links.first()).toBeVisible();
    const hrefs = await links.evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).pathname));
    expect(hrefs.length).toBeGreaterThan(1);
    expect(hrefs).toContain("/ops/bip39/decode/");
    await expect(results(page).locator("span.value-meta")).toHaveCount(hrefs.length);
    await expect(results(page).locator("span.value-meta").first()).toContainText("in the");
    await expect(page.locator("[data-site-search-results] a", { hasText: "enigma:" })).toHaveCount(
      0,
    );
    await expect(page.locator(".site-search__note")).toContainText("pack:");

    await box(page).fill("pack:machines enigma");
    await expect(results(page).first().locator("code")).toHaveText("enigma:encrypt");
    await expect(results(page).locator("span.value-meta").first()).toContainText(
      "in the Cipher machines pack",
    );
    await box(page).fill("pack:nope");
    await expect(status(page)).toContainText("no pack called nope");
  });

  test("Specific packs: tick Core and a pack", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await scopeButton(page).click();
    const menu = page.locator("#site-search-scope-menu");
    await menu.getByRole("radio", { name: "Specific packs" }).check();
    await expect(scopeButton(page)).toContainText("Core");
    await expect(results(page)).toHaveCount(0);
    await menu.getByRole("checkbox", { name: "Cipher machines" }).check();
    await expect(results(page).filter({ hasText: "enigma:encrypt" })).toHaveCount(1);
    await menu.getByRole("checkbox", { name: "Cipher machines" }).uncheck();
    await expect(results(page)).toHaveCount(0);
  });

  test("Escape closes the scope menu and returns to its button", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await scopeButton(page).click();
    await expect(scopeButton(page)).toHaveAttribute("aria-expanded", "true");
    await page.locator("#site-search-scope-menu").getByRole("radio", { name: "All packs" }).focus();
    await page.keyboard.press("Escape");
    await expect(scopeButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(scopeButton(page)).toBeFocused();
    await expect(page.locator("#site-search-scope-menu")).toBeHidden();
  });

  test("the scope menu is a popover: it does not move the results, and a click outside closes it", async ({
    page,
  }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    const first = results(page).first();
    await expect(first).toBeVisible();
    const before = await first.boundingBox();
    await scopeButton(page).click();
    await expect(page.locator("#site-search-scope-menu")).toBeVisible();
    expect(await first.boundingBox()).toEqual(before);
    await page.getByRole("heading", { level: 1 }).click();
    await expect(page.locator("#site-search-scope-menu")).toBeHidden();
    await expect(scopeButton(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("a pack note is its own label, apart from the description", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    const row = results(page).filter({ has: page.locator('a[href="/ops/enigma/encrypt/"]') });
    await expect(row.locator(".site-search__pack")).toHaveText("in the Cipher machines pack");
    await expect(row.locator(".site-search__text")).not.toContainText("in the Cipher");
  });

  test("a result link opens its operation page", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await results(page).locator('a[href="/ops/enigma/encrypt/"]').click();
    await expect(page).toHaveURL(/\/ops\/enigma\/encrypt\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("enigma:encrypt");
    // and the box is on that page too
    await search(page, "entropy");
    await expect(results(page).first()).toBeVisible();
  });

  test("keyboard: arrows move through the results, Enter opens, Escape goes back to the field", async ({
    page,
  }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await expect(results(page).first()).toBeVisible();
    await box(page).press("ArrowDown");
    await expect(results(page).first().locator("a")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(box(page)).toBeFocused();

    await search(page, "entropy");
    await expect(results(page).nth(1)).toBeVisible();
    await box(page).press("ArrowDown");
    await expect(results(page).nth(0).locator("a")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(results(page).nth(1).locator("a")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(box(page)).toBeFocused();

    await search(page, "enigma");
    await expect(results(page).first()).toBeVisible();
    await box(page).press("Enter");
    await expect(page).toHaveURL(/\/ops\/enigma\/encrypt\/$/);
  });

  test("the results are a list with a live status line", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, "enigma");
    await expect(page.locator("ul[data-site-search-results]")).toBeVisible();
    await expect(status(page)).toHaveAttribute("role", "status");
    await box(page).fill("zzzzqqqq");
    await expect(status(page)).toHaveText('No operations or guides match "zzzzqqqq".');
    await expect(page.locator("ul[data-site-search-results]")).toBeHidden();
    await box(page).fill("");
    await expect(status(page)).toHaveText("");
  });

  test("hostile text in a query is shown as text, never as markup", async ({ page }) => {
    await page.goto("/ops/");
    await search(page, '<img src=x onerror="alert(1)">');
    await expect(status(page)).toContainText("No operations or guides match");
    await expect(page.locator("[data-site-search] img")).toHaveCount(0);
  });
});
