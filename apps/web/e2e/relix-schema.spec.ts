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

// R8: the schema of a step that leaves a Relix query, and the count of its rows on request (RELIX.md RQ2). It runs in the
// project `packs`, against the build with the internal packs (`npm run build:internal`), because the pack is internal.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";

async function hashOf(steps: unknown[]): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  params,
});

// every card of the recipe holds the form of its own step, so each locator names the step it is about (0-based)
const form = (page: Page, step: number) => page.locator(`forge-param-form[path="/steps/${step}"]`);
const field = (page: Page, step: number) => form(page, step).locator("textarea.ext");
const columns = (page: Page, step: number) => form(page, step).locator(".ext-columns");
const rows = (page: Page, step: number) => form(page, step).locator(".ext-columns .rows");
const options = (page: Page, step: number) =>
  form(page, step).locator("ul.combo-list li[role=option]");
const countButton = (page: Page, step: number) =>
  form(page, step).getByRole("button", { name: "Count rows", exact: true });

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
  await expect(field(page, n)).toBeVisible();
}

/**
 * Types a text and leaves the field, so that it is committed and the bake it causes has run: a click on a button while the
 * field still holds a draft is the blur that commits it, and the page moves under the pointer.
 */
async function commit(page: Page, step: number, text: string): Promise<void> {
  await field(page, step).fill(text);
  await page.keyboard.press("Escape");
  await field(page, step).blur();
  await page.waitForTimeout(1500);
}

// parse -> select (a query) -> project (a query) -> select (a query) -> limit (a query, run by the end of the recipe)
const chain = [
  op("csv:parse"),
  op("relix:select", { cond: "total > 5" }),
  op("relix:project", { columns: "id, total" }),
  op("relix:select", { cond: "id > 0" }),
  op("relix:limit", { count: 10, offset: 0 }),
];

test.describe("the schema and the count of a Relix step", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a step that leaves a query reports its columns, and completion offers them", async ({
    page,
  }) => {
    // the project step reads the query that the first select left
    await open(page, chain, 2);
    await expect(columns(page, 2)).toContainText("Columns: id num, status str, total num");
    // the select that follows reads the columns the project left
    await expect(columns(page, 3)).toContainText("Columns: id num, total num");
    await cards(page).nth(3).click();
    await field(page, 3).fill("");
    await field(page, 3).focus();
    await page.keyboard.type("to");
    await expect(options(page, 3).first()).toHaveAccessibleName(/^total, num/);
  });

  test("the engine is fetched by a pipeline that makes a query, once, and not by one that makes none", async ({
    page,
  }) => {
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/relix-web/.test(r.url())) fetched.push(r.url());
    });
    // the pack is on, and the only Relix step is off: nothing makes a query, so nothing needs the engine
    const off = [op("csv:parse"), { ...op("relix:select", { cond: "total > 5" }), disabled: true }];
    await open(page, off, 1);
    // the bake has run: the columns of the table that enters the step are known without the engine
    await expect(columns(page, 1)).toContainText("Columns: id int, status str, total int");
    await page.waitForTimeout(1500);
    expect(fetched).toEqual([]);
  });

  test("the engine is fetched once for the schema of a query, in the run that makes it", async ({
    page,
  }) => {
    const fetched: string[] = [];
    page.on("request", (r) => {
      if (/relix-web/.test(r.url())) fetched.push(r.url());
    });
    await open(page, chain, 2);
    await expect(columns(page, 2)).toContainText("Columns: id num, status str, total num");
    expect(fetched).toHaveLength(1);
  });

  test("rows are counted only when asked, and a new run forgets the count", async ({ page }) => {
    await open(page, chain, 2);
    await expect(columns(page, 2)).toContainText("Columns:");
    await expect(rows(page, 2)).toHaveText("");
    await expect(countButton(page, 2)).toBeVisible();
    // the bake has run and nothing has been counted
    await page.waitForTimeout(500);
    await expect(rows(page, 2)).toHaveText("");

    await countButton(page, 2).click();
    await expect(rows(page, 2)).toHaveText("2 rows.");
    await audit(page, "relix count result");

    // an edit bakes again: the count belongs to the bake that is gone, and is not made again by itself
    await commit(page, 2, "id");
    await expect(columns(page, 2)).toContainText("Columns: id num, status str, total num");
    await expect(columns(page, 2)).not.toContainText("last run");
    await expect(rows(page, 2)).toHaveText("");
    await countButton(page, 2).click();
    await expect(rows(page, 2)).toHaveText("2 rows.");
    // the select before it narrows the query: one row
    await commit(page, 1, "total > 9");
    await expect(columns(page, 2)).not.toContainText("last run");
    await expect(rows(page, 2)).toHaveText("");
    await countButton(page, 2).click();
    await expect(rows(page, 2)).toHaveText("1 row.");
  });

  test("a count that is running can be cancelled, and the worker is still usable", async ({
    page,
  }) => {
    // a very large range that a select passes row by row: counting it takes seconds, so there is time to stop it
    const big = [
      op("relix:generate", { generator: "Range", lo: 1, hi: 200000000, step: 1 }),
      op("relix:select", { cond: "n > 0" }),
      op("relix:select", { cond: "n > 1" }),
      op("relix:limit", { count: 5, offset: 0 }),
    ];
    await open(page, big, 2);
    await expect(columns(page, 2)).toContainText("Columns: n num");
    await countButton(page, 2).click();
    await expect(rows(page, 2)).toHaveText("Counting rows.");
    await page.getByRole("button", { name: "Cancel count", exact: true }).click();
    await expect(rows(page, 2)).toHaveText("");
    await expect(countButton(page, 2)).toBeVisible();

    // the worker answers again after the stop: an edit bakes, and reports the columns once more
    await field(page, 2).fill("n > 2");
    await expect(columns(page, 2)).toContainText("Columns: n num");
    await expect(countButton(page, 2)).toBeVisible();
  });
});
