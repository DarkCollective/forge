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
import { cards, expect, openApp, opSearch, test } from "./fixtures";

// rx4 (RELIX.md section 10.2): the help dialog shows `use-when` and the examples of a pack word from the pack's help
// fragment, which is fetched when help for one of its words is first opened. It runs in the project `packs`, against the
// build with the internal packs.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n";

async function hashOf(steps: unknown[]): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const dialog = (page: Page): Locator => page.locator("forge-op-help dialog");

async function open(page: Page): Promise<void> {
  const steps = [
    { kind: "op", op: "csv:parse", params: {} },
    { kind: "op", op: "relix:select", params: { cond: "total > 5" } },
  ];
  await openApp(page, await hashOf(steps));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(steps.length);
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

test.describe("the help fragment of a pack word", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("shows use-when (the pack has no examples yet), fetched when help is first opened", async ({
    page,
  }) => {
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/assets\/help-[^/]*\.json$/.test(r.url())) fetched.push(r.url());
    });
    await open(page);
    await page.waitForTimeout(500);
    expect(fetched).toEqual([]);

    await openHelp(page, "relix:select");
    await expect(dialog(page).locator("p.use-when")).toBeVisible();
    await expect(dialog(page).getByRole("heading", { name: "Use this when" })).toBeVisible();
    expect(fetched).toHaveLength(1);

    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await openHelp(page, "relix:group");
    await expect(dialog(page).locator("p.use-when")).toBeVisible();
    expect(fetched).toHaveLength(1);
  });

  test("a core word's help is unchanged and fetches no pack fragment", async ({ page }) => {
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/assets\/help-[^/]*\.json$/.test(r.url())) fetched.push(r.url());
    });
    await open(page);
    await openHelp(page, "base64:decode");
    await expect(dialog(page).getByRole("heading", { name: "Parameters" })).toBeVisible();
    expect(fetched).toEqual([]);
  });
});
