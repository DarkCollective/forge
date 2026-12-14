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
// The reference pages of the optional packs in the production build (UI.md section 8.2, decision T45): a pack operation's
// page says it belongs to an optional pack that is off, the index marks it, and its Open in Forge link goes through the
// enable offer of the app. The production build has the stable packs only, so the internal demo pack has no pages.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

// enigma:encrypt is in the Cipher machines pack (machines), and has an example with an Open in Forge link.
const PAGE = "/ops/enigma/encrypt/";
const offer = (page: Page) => page.locator("forge-pack-offer-dialog dialog[open]");

test.describe("the reference pages of the optional packs", () => {
  test("a pack operation's page names its pack and says the pack is off until it is turned on", async ({
    page,
  }) => {
    const response = await page.goto(PAGE);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("enigma:encrypt");
    const notice = page.locator("p.pack-notice");
    await expect(notice).toHaveCount(1);
    await expect(notice).toContainText("optional Cipher machines pack (machines)");
    await expect(notice).toContainText("The pack is off until you turn it on in Forge.");
  });

  test("the index marks each pack operation with its pack, as text", async ({ page }) => {
    await page.goto("/ops/");
    const item = page.locator("li", { has: page.locator('a[href="/ops/enigma/encrypt/"]') });
    await expect(item).toHaveCount(1);
    await expect(item.locator("span.value-meta")).toHaveText("pack: Cipher machines");
    await expect(
      page.locator('li:has(a[href="/ops/analysis/entropy/"]) span.value-meta'),
    ).toHaveCount(0);
    await expect(page.locator("text=pack: Demo")).toHaveCount(0);
  });

  test("Open in Forge on a pack operation's example goes through the enable offer for its pack", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await page
      .getByRole("link", { name: /^Open in Forge/ })
      .first()
      .click();
    await expect(offer(page)).toBeVisible();
    await expect(
      offer(page).getByRole("heading", { name: "This pipeline needs the Cipher machines pack" }),
    ).toBeVisible();
  });
});
