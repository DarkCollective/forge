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
import type { Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import { addOpByKeyboard, cards, dragTo, expect, openApp, opSearch, tabTo, test } from "./fixtures";

// RL5 (RELIX-LANES.md section 11.2): the operations drawer with the Relix pack on. The Tables group (input tabs, each
// with the type it shows), the Relix group, "Suggested next" after a table and after a relation, and the fit of the rows
// at a slot lane while an operation is dragged over it. The specs run in the project `packs`, against the internal build.

const live = (page: Page): Locator => page.locator("forge-app .live");
const ops = (page: Page): Locator => page.locator("forge-operations");
const tablesGroup = (page: Page): Locator => ops(page).locator(".section[data-kind=tables]");
const table = (page: Page, name: string): Locator =>
  ops(page).locator(`[role=option][data-table='${name}']`);
const suggested = (page: Page): Locator => ops(page).locator(".section[data-kind=suggested]");
const slot = (page: Page, step: string, name: string): Locator =>
  page.locator(`forge-recipe .slot[data-step="${step}"][data-slot="${name}"]`);
const card = (page: Page, path: string): Locator =>
  page.locator(`forge-recipe .card[data-path="${path}"]`);

async function enableRelix(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More" }).focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name: "Packs..." });
  await expect(item).toBeVisible();
  for (let i = 0; i < 20 && !(await item.evaluate((el) => el.matches(":focus"))); i++) {
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  await tabTo(page, page.locator("forge-packs-dialog button[data-switch=relix]"));
  await page.keyboard.press("Enter");
  await expect(page.locator("forge-packs-dialog li[data-pack=relix]")).toHaveAttribute(
    "data-status",
    "on",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

async function addTab(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "New input tab" }).click();
  const tab = page.locator("forge-input [role=tab]").last();
  await tab.dblclick();
  const rename = page.locator("forge-input input.rename");
  await rename.fill(name);
  await rename.press("Enter");
  await expect(page.locator("forge-input [role=tab]").last()).toContainText(name);
}

async function ready(page: Page): Promise<void> {
  await openApp(page);
  await enableRelix(page);
  await addTab(page, "customers.csv");
  await addTab(page, "notes.b64");
}

test.describe("the operations drawer with the Relix pack", () => {
  test("the Tables group lists each input tab with the type it shows, and is absent without the pack", async ({
    page,
  }) => {
    await openApp(page);
    await expect(tablesGroup(page)).toHaveCount(0);
    await enableRelix(page);
    await addTab(page, "customers.csv");
    await addTab(page, "notes.b64");
    await expect(tablesGroup(page)).toBeVisible();
    await expect(tablesGroup(page).locator(".group-toggle")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // a CSV tab is read and parsed by relix:input: a lazy relation; a Base64 tab is bytes
    const customers = table(page, "customers.csv");
    await expect(customers).toContainText("relation · lazy");
    await expect(customers).toContainText("input tab");
    await expect(customers).toHaveAttribute(
      "aria-label",
      "customers.csv, input tab, relation · lazy",
    );
    await expect(table(page, "notes.b64")).toContainText("bytes");
    // the tables come under "Suggested next" and before every other group
    const kinds = await ops(page)
      .locator(".section")
      .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset["kind"]));
    expect(kinds.indexOf("tables")).toBeLessThanOrEqual(1);
    expect(kinds.indexOf("tables")).toBeLessThan(kinds.indexOf("vocab"));
  });

  test("a table is added by Enter and joins in on the second Enter, and the arrow keys pass from the tables to the operations", async ({
    page,
  }) => {
    await ready(page);
    await table(page, "customers.csv").focus();
    await page.keyboard.press("Enter");
    // an empty recipe: the table is its source
    await expect(cards(page)).toHaveCount(1);
    await expect(card(page, "/steps/0")).toContainText(/input\s+relix/);
    await table(page, "customers.csv").focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("Joined customers.csv in with Join");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    // the arrow keys pass from the last row of "Suggested next" to the first table, and back
    const first = ops(page).locator("[role=option][data-table]").first();
    await first.focus();
    await page.keyboard.press("ArrowUp");
    await expect(suggested(page).locator("[role=option]:focus")).toHaveCount(1);
    await page.keyboard.press("ArrowDown");
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(table(page, "customers.csv")).toBeFocused();
    // a table has no help and no favourite: F and ? do nothing
    await page.keyboard.press("f");
    await page.keyboard.press("?");
    await expect(page.locator("forge-op-help dialog[open]")).toHaveCount(0);
  });

  test("a table is dragged from the drawer onto an empty side and onto a gap", async ({ page }) => {
    await ready(page);
    await addOpByKeyboard(page, "csv:parse");
    await addOpByKeyboard(page, "relix:theta-join");
    await opSearch(page).fill("");
    await expect(slot(page, "/steps/1", "right")).toHaveClass(/empty/);
    const to = slot(page, "/steps/1", "right");
    await to.scrollIntoViewIfNeeded();
    await dragTo(page, table(page, "customers.csv"), to);
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    await expect(live(page)).toContainText("customers.csv");
  });

  test("a search lists only the tables it matches", async ({ page }) => {
    await ready(page);
    await opSearch(page).fill("customers");
    await expect(table(page, "customers.csv")).toBeVisible();
    await expect(table(page, "notes.b64")).toHaveCount(0);
    await opSearch(page).fill("select");
    await expect(tablesGroup(page)).toHaveCount(0);
    // the first row of a search is still an operation
    await expect(ops(page).locator("[role=option]").first()).not.toHaveAttribute(
      "data-table",
      /.*/,
    );
  });

  test("the Relix group lists the relix operators once, folded until opened", async ({ page }) => {
    await ready(page);
    const group = ops(page).locator(".section[data-kind=vocab]");
    await expect(group).toBeVisible();
    await expect(group.locator(".group-toggle")).toHaveAttribute("aria-expanded", "false");
    await expect(group.locator(".group-toggle")).toContainText("Relix");
    await expect(
      ops(page).locator(".section[data-kind=category] .group-toggle", { hasText: /^\s*Relix:/ }),
    ).toHaveCount(0);
    await group.locator(".group-toggle").click();
    await expect(group.locator("[role=option][title='relix:select']")).toHaveCount(1);
    await expect(group.locator("[role=option][title='relix:theta-join']")).toHaveCount(1);
    // the row names its category in place of the vocabulary
    await expect(group.locator("[role=option][title='relix:select']")).toContainText("rows");
    // an operator of the group is added by Enter, like any row
    await group.locator("[role=option][title='relix:select']").focus();
    await page.keyboard.press("Enter");
    await expect(cards(page)).toHaveCount(1);
  });

  test("Suggested next offers the relational operators after a table and after a relation", async ({
    page,
  }) => {
    await ready(page);
    // a table (csv:parse) lifts into a relation: the relix operators are offered
    await addOpByKeyboard(page, "csv:parse");
    await opSearch(page).fill("");
    await expect(ops(page).locator(".data-type")).toContainText("table");
    await expect(suggested(page).locator("[role=option][title='table:to-csv']")).toHaveCount(1);
    await expect(suggested(page).locator("[role=option][title^='relix:']").first()).toBeVisible();
    // a relation (relix:select) suggests relational operators and no byte-only operator
    await addOpByKeyboard(page, "relix:select");
    await opSearch(page).fill("");
    await expect(ops(page).locator(".data-type")).toContainText("relation");
    await expect(suggested(page).locator("[role=option][title^='relix:']").first()).toBeVisible();
    await expect(suggested(page).locator("[role=option][title='base64:decode']")).toHaveCount(0);
  });

  test("dragging an operation over a slot judges the rows against the data there", async ({
    page,
  }) => {
    await ready(page);
    await addOpByKeyboard(page, "csv:parse");
    await addOpByKeyboard(page, "relix:theta-join");
    await opSearch(page).fill("parse");
    const row = ops(page).locator("[role=option][title='csv:parse']");
    await expect(row).toBeVisible();
    const right = slot(page, "/steps/1", "right");
    await right.scrollIntoViewIfNeeded();
    const a = (await row.boundingBox())!;
    const b = (await right.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2 + 20, a.y + a.height / 2 + 20, { steps: 4 });
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
    // the empty right side reads a copy of the table above the join: Parse CSV needs bytes, so it does not fit there
    await expect(ops(page).locator(".data-type")).toContainText(
      "Over the right side of Join: table",
    );
    await expect(row).toHaveAttribute("data-fit-here", "no");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(ops(page).locator(".data-type")).not.toContainText("Over the");
    await expect(row).not.toHaveAttribute("data-fit-here", /.*/);
  });

  for (const [id, label] of [
    ["light", "Light"],
    ["dark", "Dark"],
    ["contrast", "High contrast"],
  ] as const) {
    test(`axe: the drawer with its tables and the Relix group open, ${label} theme`, async ({
      page,
    }) => {
      await ready(page);
      await addOpByKeyboard(page, "csv:parse");
      await opSearch(page).fill("");
      await ops(page).locator(".section[data-kind=vocab] .group-toggle").click();
      await page.getByRole("button", { name: /^Theme/ }).click();
      await page.getByRole("menuitemradio", { name: label }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", id);
      await audit(page, `drawer ${id}`);
    });
  }
});
