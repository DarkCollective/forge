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

// xl3 (RELIX.md section 10.2): a Relix word has two or more help examples (the reference's own and a hand-written one), and
// Try it on a hand-written one loads and bakes. It runs in the project `packs`, against the build with the internal packs.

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

const TITLE = "Keep the open tickets older than a week";

test.describe("the help examples of a Relix word", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a word shows its reference example and a hand-written one, and Try it runs the latter", async ({
    page,
  }) => {
    await open(page);
    await openHelp(page, "relix:select");
    const examples = dialog(page).locator("section.example");
    await expect(examples).toHaveCount(2);
    await expect(examples.first()).toContainText("Reference example");

    const mine = dialog(page).locator("section.example", { hasText: TITLE });
    await expect(mine).toBeVisible();
    await mine.getByRole("button", { name: `Try it: ${TITLE}` }).click();
    await dialog(page).getByRole("button", { name: "Replace the pipeline" }).click();
    await expect(dialog(page)).toBeHidden();
    // the table and the word
    await expect(cards(page)).toHaveCount(2);
    await expect(cards(page).nth(0)).toContainText("inline");
    await expect(cards(page).nth(1)).toContainText("select");
    const out = page.locator("forge-output");
    await expect(out).toContainText("T3", { timeout: 60_000 });
    await expect(out).toContainText("T4");
    await expect(out).not.toContainText("T2");
  });
});
