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

// R10 (RELIX.md section 10): the help dialog shows the page of a Relix word as plain text, in the sections of the reference.
// It runs in the project `packs`, against the build with the internal packs (`npm run build:internal`), because the pack is
// internal.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n";

async function hashOf(steps: unknown[]): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const dialog = (page: Page): Locator => page.locator("forge-op-help dialog");
const reference = (page: Page): Locator => dialog(page).locator("section.reference");

/** Opens the app with a Relix recipe and turns the pack on from the offer. */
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

/** Alt+1, search for the exact name, Enter into the list, `?`: keyboard only. */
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

test.describe("the help of a Relix word", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("shows the reference page as plain text in its sections, fetched when help is opened", async ({
    page,
  }) => {
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/relix-reference/.test(r.url())) fetched.push(r.url());
    });
    await open(page);
    await page.waitForTimeout(500);
    // nothing of the reference is fetched until a Relix word's help is opened
    expect(fetched).toEqual([]);

    await openHelp(page, "relix:select");
    await expect(reference(page)).toBeVisible();
    // the sections of the page, under the reference's own names
    const headings = reference(page).getByRole("heading");
    await expect(headings.first()).toHaveText("Name");
    for (const name of ["Syntax", "Description", "Technical Description", "Examples"]) {
      await expect(headings.filter({ hasText: new RegExp(`^${name}$`) })).toHaveCount(1);
    }
    // plain text: the page's own lines, markup kept as written, nothing rendered
    await expect(reference(page)).toContainText("σ <condition> (Relation)");
    await expect(reference(page)).toContainText(
      "Selection keeps only the rows that match a condition",
    );
    await expect(reference(page)).toContainText("three-valued");
    expect(await reference(page).locator("a, img, code, ul, table").count()).toBe(0);
    // where the text is from, and its licence
    await expect(reference(page)).toContainText("relix-core 1.0.0-rc13");
    await expect(reference(page)).toContainText("Apache-2.0");
    // the catalogue's own help is still there, from the generated doc and parameter lines
    await expect(dialog(page).getByRole("heading", { name: "Parameters" })).toBeVisible();
    await expect(dialog(page)).toContainText("cond");
    expect(fetched).toHaveLength(1);

    await audit(page, "help for relix:select");

    // a second word reads the file once only
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await openHelp(page, "relix:group");
    await expect(reference(page)).toContainText("Syntax");
    expect(fetched).toHaveLength(1);
  });

  test("a word the reference has no page for shows no reference section", async ({ page }) => {
    await open(page);
    await openHelp(page, "relix:from");
    await expect(dialog(page).getByRole("heading", { name: "Parameters" })).toBeVisible();
    await expect(reference(page)).toHaveCount(0);
  });

  test("a core operation's help is as it was, and fetches nothing of the reference", async ({
    page,
  }) => {
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/relix-reference/.test(r.url())) fetched.push(r.url());
    });
    await open(page);
    await openHelp(page, "base64:decode");
    await expect(dialog(page).getByRole("heading", { name: "Parameters" })).toBeVisible();
    await expect(reference(page)).toHaveCount(0);
    expect(fetched).toEqual([]);
  });
});
