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

// R5b: the field of a `relix-expr` parameter (UI-TOOLKIT.md section 3): tier 2 through the bake Worker, the columns of the
// last bake, the completion list, and the announcement of a failure. It runs in the project `packs`, against the build with
// the internal packs (`npm run build:internal`), because the pack is internal.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";

async function hashOf(steps: unknown[]): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const parse = { kind: "op", op: "csv:parse" };
const select = (cond: string) => ({ kind: "op", op: "relix:select", params: { cond } });

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

const field = (page: Page) => page.locator("forge-param-form textarea.ext");
const status = (page: Page) => page.locator("forge-param-form .ext-status");
const columns = (page: Page) => page.locator("forge-param-form .ext-columns");
const list = (page: Page) => page.locator("forge-param-form ul.combo-list");
const options = (page: Page) => page.locator("forge-param-form ul.combo-list li[role=option]");
const spoken = (page: Page) => page.locator("forge-param-form p.sr-only[role=status]");

/** Opens the recipe from a link, turns the pack on from the offer, and selects the card of step `n` (0-based). */
async function open(page: Page, steps: unknown[], n: number): Promise<void> {
  await openApp(page, await hashOf(steps));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(steps.length);
  await cards(page).nth(n).click();
  await page.keyboard.press("Alt+3");
  await expect(field(page).first()).toBeVisible();
}

test.describe("the relix-expr field", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("tier 2 reports a bad clause at its position, and the columns and the announcement follow", async ({
    page,
  }) => {
    await open(page, [parse, select("total > 7")], 1);
    // the first bake loaded the engine; the columns are those of the table that enters the step
    await expect(columns(page)).toContainText("Columns: id int, status str, total int");
    await expect(status(page)).toContainText("Valid.");

    // a syntax error: tier 1 passes, the engine says where (the end of the text)
    await field(page).fill("total >");
    await expect(status(page)).toContainText("Check:");
    await expect(field(page)).toHaveAttribute("aria-invalid", "true");
    await page.getByRole("button", { name: "Show where" }).click();
    expect(
      await field(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
    ).toEqual([7, 7]);
    // announced once, after a pause in typing (UI-TOOLKIT.md section 3.3)
    await expect(spoken(page)).toContainText("Check:");

    // an unknown column is found with the schema, before any bake of this text
    await field(page).fill("zz > 1");
    await expect(status(page)).toContainText("zz");
    await page.getByRole("button", { name: "Show where" }).click();
    expect(
      await field(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
    ).toEqual([0, 1]);

    // valid again: the status clears the announcement
    await field(page).fill("total > 7 AND status = 'paid'");
    await expect(status(page)).toContainText("Valid.");
    await expect(field(page)).toHaveAttribute("aria-invalid", "false");
    await expect(spoken(page)).toHaveText("");
  });

  test("completion: typing opens the list, the keys move and accept, the Columns button opens it", async ({
    page,
  }) => {
    await open(page, [parse, select("total > 7")], 1);
    await expect(columns(page)).toContainText("Columns:");
    await field(page).fill("");
    await field(page).focus();
    await expect(field(page)).toHaveAttribute("role", "combobox");
    await expect(field(page)).toHaveAttribute("aria-expanded", "false");

    // typing an identifier character opens the list with the matching columns first
    await page.keyboard.type("to");
    await expect(list(page)).toBeVisible();
    await expect(field(page)).toHaveAttribute("aria-expanded", "true");
    await expect(options(page).first()).toHaveAccessibleName(/^total, int/);
    await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
    await expect(field(page)).toHaveAttribute(
      "aria-activedescendant",
      (await options(page).first().getAttribute("id")) as string,
    );

    // Down moves, Escape closes without changing the text
    await page.keyboard.press("ArrowDown");
    await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(list(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue("to");

    // Ctrl+Space opens it again; Enter accepts the first item in place of the prefix
    await page.keyboard.press("Control+Space");
    await expect(list(page)).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(list(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue("total");

    // Tab accepts only while the list is open: a function, with its opening parenthesis
    await page.keyboard.type(" > Abs");
    await expect(list(page)).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(field(page)).toHaveValue("total > Abs(");
    await expect(field(page)).toBeFocused();
    // and with the list closed, Tab leaves the field (it is not trapped)
    await page.keyboard.press("Tab");
    await expect(field(page)).not.toBeFocused();

    // a name that is not an identifier is written in backticks; the Columns button gives a mouse the same list
    await field(page).fill("");
    await page.getByRole("button", { name: "Columns", exact: true }).click();
    await expect(list(page)).toBeVisible();
    await expect(options(page).first()).toHaveAccessibleName(/^id, int/);
    await options(page).nth(1).click();
    await expect(field(page)).toHaveValue("status");
    await expect(list(page)).toHaveCount(0);
  });

  test("a step after a failed one has no columns, and says which step failed", async ({ page }) => {
    // the text is not Base64, so step 1 fails and nothing after it has a schema
    await open(page, [{ kind: "op", op: "base64:decode" }, select("total > 1")], 1);
    await expect(columns(page)).toContainText("Columns are not known: step 1 failed.");
  });

  test("axe passes on the field, with the list open, in the three themes", async ({ page }) => {
    await open(page, [parse, select("total > 7")], 1);
    await expect(columns(page)).toContainText("Columns:");
    for (const [label, id] of THEMES) {
      await setTheme(page, label, id);
      await field(page).fill("total >");
      await expect(status(page)).toContainText("Check:");
      await audit(page, `${id} relix-expr field, invalid`);
      await field(page).fill("");
      await field(page).focus();
      await page.keyboard.type("st");
      await expect(list(page)).toBeVisible();
      await audit(page, `${id} relix-expr field, list open`);
      await page.keyboard.press("Escape");
    }
  });
});
