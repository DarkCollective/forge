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
import { cards, expect, openApp, test } from "./fixtures";

// RX3 (UI-TOOLKIT.md section 4.6.1): the columns and row-count line of a Tree node, for a Relix recipe after a bake. It runs in
// the project `packs` (the file name ends in `-packs.spec.ts`, which playwright.config.ts matches), because the pack is internal.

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

const node = (page: Page, path: string): Locator =>
  page.locator(`forge-recipe-tree [role=treeitem][data-id="${path}"]`);
const columns = (page: Page, path: string): Locator =>
  node(page, path).locator('[data-line="columns"]');
const rows = (page: Page, path: string): Locator => node(page, path).locator('[data-line="rows"]');
const countButton = (page: Page, path: string): Locator =>
  node(page, path).getByRole("button", { name: "Count rows", exact: true });

async function showTree(page: Page, steps: unknown[]): Promise<void> {
  await openApp(page, await hashOf(steps));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(steps.length);
  await page.locator("forge-recipe").getByRole("tab", { name: "Tree", exact: true }).click();
  await expect(page.locator("forge-recipe-tree [role=tree]")).toBeVisible();
}

// parse -> select (a query) -> project (a query) -> select (a query) -> limit (a query, run by the end of the recipe)
const chain = [
  op("csv:parse"),
  op("relix:select", { cond: "total > 5" }),
  op("relix:project", { columns: "id, total" }),
  op("relix:select", { cond: "id > 0" }),
  op("relix:limit", { count: 10, offset: 0 }),
];

/** No node clips what it holds: the layout gave the line room. */
async function expectNoClipping(page: Page): Promise<void> {
  const clipped = await page
    .locator("forge-recipe-tree [role=treeitem]")
    .evaluateAll((els) =>
      els
        .filter((el) => el.scrollHeight > el.clientHeight + 1)
        .map((el) => (el as HTMLElement).dataset["id"]),
    );
  expect(clipped).toEqual([]);
}

test.describe("the schema and count line of a Tree node", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("each node shows its columns after a run, and the full list is its title and description", async ({
    page,
  }) => {
    await showTree(page, chain);
    await expect(columns(page, "/steps/0")).toHaveText("id, status, total");
    await expect(columns(page, "/steps/2")).toHaveText("id, total");
    await expect(columns(page, "/steps/2")).toHaveAttribute("title", "Columns: id num, total num");
    await expect(node(page, "/steps/2")).toHaveAttribute(
      "aria-description",
      /Columns: id num, total num/,
    );
    await expectNoClipping(page);
  });

  test("a table that ends the pipeline shows its rows, and a query offers Count rows, only on a click", async ({
    page,
  }) => {
    await showTree(page, chain);
    // the last step leaves a table, whose rows are known
    await expect(rows(page, "/steps/4")).toHaveText("2 rows.");
    await expect(node(page, "/steps/4")).toHaveAttribute("aria-label", /2 rows/);
    await expect(countButton(page, "/steps/4")).toHaveCount(0);
    // a step in the middle left a query: nothing is counted until the button is pressed
    await expect(countButton(page, "/steps/3")).toBeVisible();
    await expect(rows(page, "/steps/3")).toHaveText("");
    await page.waitForTimeout(500);
    await expect(rows(page, "/steps/3")).toHaveText("");

    await countButton(page, "/steps/3").click();
    await expect(rows(page, "/steps/3")).toHaveText("2 rows.");
    await expect(node(page, "/steps/3")).toHaveAttribute("aria-label", /2 rows/);
    // the select that is two steps up narrows the query on its own
    await countButton(page, "/steps/1").click();
    await expect(rows(page, "/steps/1")).toHaveText("2 rows.");
    await expectNoClipping(page);
    await audit(page, "tree schema and count line");
  });

  test("a step that failed says so on its line, and so does every step after it", async ({
    page,
  }) => {
    const bad = [
      op("csv:parse"),
      op("relix:select", { cond: "total > 5" }),
      op("csv:parse"),
      op("relix:select", { cond: "id > 0" }),
    ];
    // csv:parse on a table is not a valid input, so the third step fails
    await showTree(page, bad);
    await expect(columns(page, "/steps/2")).toHaveText("Columns are not known: step 3 failed.");
    await expect(columns(page, "/steps/3")).toHaveText("Columns are not known: step 3 failed.");
    await expect(columns(page, "/steps/0")).toHaveText("id, status, total");
    await audit(page, "tree schema failed line");
  });
});
