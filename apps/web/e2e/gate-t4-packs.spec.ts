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
import { addOpByKeyboard, dragTo, expect, input, openApp, opSearch, tabTo, test } from "./fixtures";

// RL7, Gate T4 (RELIX-LANES.md section 11.3, TOOLKIT.md section 13.6), against the build with the internal packs, under the
// production headers (the project `packs`). One recipe, built three ways: with the pointer, with the keyboard alone (a guard
// counts every mouse event and the test fails on one), and imported back from the text of "View as Relix".
//
//   Input 1        the Base64 of a CSV of orders
//   customers.csv  a second input tab, CSV
//   recipe         base64:decode, csv:parse, relix:select, relix:join (right side: customers.csv), relix:group

const ORDERS =
  "id,customer,status,total\n1,c1,paid,10\n2,c2,open,5\n3,c1,paid,7\n4,c3,paid,20\n5,c2,paid,30\n";
const CUSTOMERS = "customer,region\nc1,north\nc2,south\nc3,north\n";
const BASE64 = Buffer.from(ORDERS).toString("base64");
const COND = "status = 'paid'";
const SPEC = "region, SUM(total) -> revenue";
/** The rows of the baked table: the paid orders joined to their customer, summed per region. */
const ROWS = [
  ["north", "37"],
  ["south", "30"],
];
// the header cell reads the column name and its type; the first column is the row number
const HEADER = ["regionstr", "revenueint"];

const live = (page: Page): Locator => page.locator("forge-app .live");
const card = (page: Page, path: string): Locator =>
  page.locator(`forge-recipe .card[data-path="${path}"]`);
const slot = (page: Page, step: string, name: string): Locator =>
  page.locator(`forge-recipe .slot[data-step="${step}"][data-slot="${name}"]`);
const tab = (page: Page, name: "Lanes" | "Tree"): Locator =>
  page.locator("forge-recipe").getByRole("tab", { name, exact: true });
const treeItem = (page: Page, id: string): Locator =>
  page.locator(`forge-recipe-tree [role=treeitem][data-id="${id}"]`);
const treeItems = (page: Page): Locator => page.locator("forge-recipe-tree [role=treeitem]");
const inputTabs = (page: Page): Locator => page.locator("forge-input [role=tab]");

/** A guard for the keyboard-only tests: counts every pointer, mouse and wheel event, and every click that is not a key's. */
async function guardMouse(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __mouse: string[] };
    w.__mouse = [];
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "wheel"]) {
      document.addEventListener(type, (e) => w.__mouse.push(e.type), true);
    }
    // a click made by Enter or Space on a button has `detail` 0; a real one has 1 or more
    document.addEventListener(
      "click",
      (e) => {
        if ((e as MouseEvent).detail > 0) w.__mouse.push("click");
      },
      true,
    );
  });
}

async function expectNoMouse(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __mouse: string[] }).__mouse)).toEqual(
    [],
  );
}

/** Turns the Relix pack on from the Packs dialog, with the keyboard. */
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

/** The cells of the baked table: the header row, then the data rows, as text. */
async function readTable(page: Page): Promise<string[][]> {
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
  const grid = page.locator("forge-output [role=grid]");
  await expect(grid).toBeAttached();
  return grid.evaluate((g) => {
    const rows = new Map<number, Map<number, string>>();
    for (const c of Array.from(g.querySelectorAll<HTMLElement>("[data-r][data-c]"))) {
      const r = Number(c.dataset["r"]);
      const cols = rows.get(r) ?? new Map<number, string>();
      cols.set(Number(c.dataset["c"]), (c.textContent ?? "").trim());
      rows.set(r, cols);
    }
    return [...rows.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, cols]) =>
        [...cols.entries()]
          .sort((a, b) => a[0] - b[0])
          .slice(1)
          .map(([, t]) => t),
      );
  });
}

/** Waits until the table has settled on the expected rows (in any order: a group has no order). */
async function expectRows(page: Page, rows = ROWS, header = HEADER): Promise<void> {
  await expect
    .poll(
      async () => {
        const t = await readTable(page);
        return JSON.stringify({ header: t[0], rows: t.slice(1).sort() });
      },
      { timeout: 60_000 },
    )
    .toBe(JSON.stringify({ header, rows: [...rows].sort() }));
}

// ---- building by pointer ----------------------------------------------------------------------------------------

async function enableRelixByPointer(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Packs..." }).click();
  await page.locator("forge-packs-dialog button[data-switch=relix]").click();
  await expect(page.locator("forge-packs-dialog li[data-pack=relix]")).toHaveAttribute(
    "data-status",
    "on",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

/** The two input tabs, by pointer: Input 1 holds the Base64, a second tab named customers.csv the customers. */
async function fillTabsByPointer(page: Page): Promise<void> {
  await input(page).fill(BASE64);
  await page.getByRole("button", { name: "New input tab" }).click();
  await inputTabs(page).last().dblclick();
  const rename = page.locator("forge-input input.rename");
  await rename.fill("customers.csv");
  await rename.press("Enter");
  await expect(inputTabs(page).last()).toContainText("customers.csv");
  await input(page).fill(CUSTOMERS);
  await inputTabs(page).first().click();
  await expect(inputTabs(page).first()).toHaveAttribute("aria-selected", "true");
}

/** Drags the first row that the drawer lists for `query` onto `target` at `at` (a fraction of its height). */
async function dragOp(page: Page, query: string, target: Locator, at?: number): Promise<void> {
  await opSearch(page).fill(query);
  const row = page.locator("forge-operations [role=option]").first();
  await expect(row).toBeVisible();
  await dropOn(page, row, target, at);
}

async function dropOn(page: Page, from: Locator, target: Locator, at?: number): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  if (at === undefined) return dragTo(page, from, target);
  const a = (await from.boundingBox())!;
  const b = (await target.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 40, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height - at, { steps: 12 });
  await page.mouse.up();
}

/** A table row of the drawer; the search is cleared first, since a search lists only the tables whose names match. */
async function tableRow(page: Page, name: string): Promise<Locator> {
  await opSearch(page).fill("");
  const row = page.locator(`forge-operations [role=option][data-table='${name}']`);
  await expect(row).toBeVisible();
  return row;
}

async function buildByPointer(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1400, height: 3000 });
  await openApp(page);
  await enableRelixByPointer(page);
  await fillTabsByPointer(page);
  // the operations are dragged from the drawer: the first onto the empty pane, each next into the gap under the last
  await dragOp(page, "input:tab", page.locator("forge-recipe"));
  await expect(card(page, "/steps/0")).toBeVisible();
  await card(page, "/steps/0").locator("textarea").first().click();
  await card(page, "/steps/0").locator("textarea").first().fill("Input 1");
  await dragOp(page, "base64:decode", card(page, "/steps/0"), 4);
  await expect(card(page, "/steps/1")).toBeVisible();
  await dragOp(page, "csv:parse", card(page, "/steps/1"), 4);
  await expect(card(page, "/steps/2")).toBeVisible();
  await dragOp(page, "relix:select", card(page, "/steps/2"), 4);
  await expect(card(page, "/steps/3")).toBeVisible();
  // the table is dragged onto the gap under the select: it is joined in
  await dropOn(page, await tableRow(page, "customers.csv"), card(page, "/steps/3"), 4);
  await expect(live(page)).toContainText("Joined customers.csv in with Join");
  await expect(slot(page, "/steps/4", "right").locator(".card")).toHaveCount(1);
  await dragOp(page, "relix:group", card(page, "/steps/4"), 4);
  await expect(card(page, "/steps/5")).toBeVisible();
  // the parameters, with the pointer
  await card(page, "/steps/3").locator("textarea.ext").click();
  await card(page, "/steps/3").locator("textarea.ext").fill(COND);
  await card(page, "/steps/5").locator("textarea.ext").click();
  await card(page, "/steps/5").locator("textarea.ext").fill(SPEC);
  await card(page, "/steps/4").locator(".slot-op select").selectOption("relix:join");
  await expect(live(page)).toContainText("Changed Join to Join");
}

// ---- building by keyboard ---------------------------------------------------------------------------------------

/** Sets the field of a card's parameter by keyboard: the card is focused, Tab goes to its field, the text is typed. */
async function typeParam(page: Page, path: string, text: string): Promise<void> {
  await card(page, path).focus();
  await tabTo(page, card(page, path).locator("textarea.ext"));
  await page.keyboard.insertText(text);
  await page.keyboard.press("Escape");
}

async function buildByKeyboard(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1400, height: 3000 });
  await guardMouse(page);
  await openApp(page);
  await enableRelix(page);
  // Input 1: the Base64
  await page.keyboard.press("Alt+3");
  await expect(input(page)).toBeFocused();
  await page.keyboard.insertText(BASE64);
  // the second tab: the + button, F2 on the tab, the name, then the CSV
  await page.getByRole("button", { name: "New input tab" }).focus();
  await page.keyboard.press("Enter");
  await expect(inputTabs(page)).toHaveCount(2);
  await inputTabs(page).last().focus();
  await page.keyboard.press("F2");
  await expect(page.locator("forge-input input.rename")).toBeFocused();
  await page.keyboard.type("customers.csv");
  await page.keyboard.press("Enter");
  await expect(inputTabs(page).last()).toContainText("customers.csv");
  await page.keyboard.press("Alt+3");
  await expect(input(page)).toBeFocused();
  await page.keyboard.insertText(CUSTOMERS);
  // back to Input 1, which the recipe reads
  await inputTabs(page).last().focus();
  await page.keyboard.press("Home");
  await expect(inputTabs(page).first()).toHaveAttribute("aria-selected", "true");
  // the steps: search, Enter, Enter
  for (const q of ["input:tab", "base64:decode", "csv:parse", "relix:select"]) {
    await addOpByKeyboard(page, q);
  }
  // the table row of the drawer joins the table in
  await opSearch(page).fill("");
  const row = page.locator("forge-operations [role=option][data-table='customers.csv']");
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(live(page)).toContainText("Joined customers.csv in with Join");
  await addOpByKeyboard(page, "relix:group");
  await expect(card(page, "/steps/5")).toBeVisible();
  // the parameters: the tab that the first step reads, the condition and the grouping
  await card(page, "/steps/0").focus();
  await tabTo(page, card(page, "/steps/0").locator("textarea").first());
  await page.keyboard.insertText("Input 1");
  await typeParam(page, "/steps/3", COND);
  await typeParam(page, "/steps/5", SPEC);
  // the operator: a natural join, chosen by type-ahead on the select
  const op = card(page, "/steps/4").locator(".slot-op select");
  await op.focus();
  await page.keyboard.type("join");
  await expect(op).toHaveValue("relix:join");
  await expect(live(page)).toContainText("Changed Join to Join");
}

test.describe("Gate T4: the pipeline", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");
  test.use({ viewport: { width: 1400, height: 3000 } });

  test("built with pointer gestures, it runs the table", async ({ page }) => {
    await buildByPointer(page);
    await expectRows(page);
    // the steps are the ones of the recipe
    for (const [path, name] of [
      ["/steps/0", "tab"],
      ["/steps/1", "decode"],
      ["/steps/2", "parse"],
      ["/steps/3", "select"],
      ["/steps/4", "join"],
      ["/steps/5", "group"],
    ] as const) {
      await expect(card(page, path)).toHaveAttribute("aria-label", new RegExp(`: ${name}`));
    }
    await expect(slot(page, "/steps/4", "right").locator(".card")).toHaveCount(1);
  });

  test("built with the keyboard alone, it runs the same table, and no mouse event was seen", async ({
    page,
  }) => {
    await buildByKeyboard(page);
    await expectRows(page);
    await expectNoMouse(page);
  });

  test("by keyboard: swap the sides, then re-root on the main line, with the announcements, and undo", async ({
    page,
  }) => {
    await buildByKeyboard(page);
    await expectRows(page);
    const join = card(page, "/steps/4");
    await expect(slot(page, "/steps/4", "left")).toHaveClass(/piped/);

    // the chip swaps the sides, and the focus stays on the chip
    const chip = slot(page, "/steps/4", "left").locator("button[data-action=pipe]");
    await chip.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("Swapped the sides of Join.");
    await expect(slot(page, "/steps/4", "right")).toHaveClass(/piped/);
    await expect(slot(page, "/steps/4", "right").locator("button[data-action=pipe]")).toBeFocused();
    await expectRows(page);
    // the Swap sides button swaps them back
    const swap = join.locator("button[data-action=swap]");
    await swap.focus();
    await page.keyboard.press("Enter");
    await expect(slot(page, "/steps/4", "left")).toHaveClass(/piped/);
    await expect(swap).toBeFocused();
    await expectRows(page);

    // Main line: customers.csv becomes the line down the middle; the steps above go into the left side
    const main = join.locator("button[data-action=main-line]");
    await main.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText(
      "Redrew the pipeline with customers.csv as the main line. The result is unchanged",
    );
    await expect(card(page, "/steps/0")).toContainText("input");
    await expect(card(page, "/steps/1")).toContainText("join");
    await expect(card(page, "/steps/2")).toContainText("group");
    await expect(slot(page, "/steps/1", "right")).toHaveClass(/piped/);
    await expect(slot(page, "/steps/1", "left").locator(".card")).toHaveCount(4);
    await expectRows(page);

    // the Tree reads the re-rooted recipe: customers.csv is the line, the three steps are the left side
    await tab(page, "Tree").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("forge-recipe-tree [role=tree]")).toBeVisible();
    await expect(treeItems(page)).toHaveCount(7);
    await expect(treeItem(page, "/steps/1")).toHaveAttribute(
      "aria-label",
      /takes the data above on the right/,
    );
    await expect(treeItem(page, "/steps/0")).toHaveAttribute("aria-label", /^Step 1, input,/);
    await tab(page, "Lanes").focus();
    await page.keyboard.press("Enter");

    // undo brings the old layout back in one step
    await card(page, "/steps/1").locator("button[data-action=main-line]").focus();
    await page.keyboard.press("Control+z");
    await expect(slot(page, "/steps/4", "left")).toHaveClass(/piped/);
    await expect(card(page, "/steps/1")).toContainText("decode");
    await expectRows(page);
    await expectNoMouse(page);
  });

  test("the Tree view reads the pipeline, by keyboard: the structure, the walk, and a swap", async ({
    page,
  }) => {
    await buildByKeyboard(page);
    await expectRows(page);
    await tab(page, "Tree").focus();
    await page.keyboard.press("Enter");
    await expect(tab(page, "Tree")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("forge-recipe-tree [role=tree]")).toBeVisible();

    // the same six steps as Lanes: the result at the root, the sources at the leaves
    await expect(treeItems(page)).toHaveCount(7);
    const expected: [string, number, RegExp][] = [
      ["/steps/5", 1, /^Step 6, group, 1 input, table · 2 columns/],
      ["/steps/4", 2, /^Step 5, join, 2 inputs, takes the data above on the left/],
      ["/steps/3", 3, /^Step 4, select, 1 input, relation · lazy/],
      ["/steps/2", 4, /^Step 3, parse, 1 input, table/],
      ["/steps/1", 5, /^Step 2, decode, 1 input, bytes/],
      ["/steps/0", 6, /^Step 1, tab, bytes/],
      ["/steps/4/right/steps/0", 3, /^Step 5\.1, input, relation · lazy/],
    ];
    for (const [id, level, label] of expected) {
      await expect(treeItem(page, id)).toHaveAttribute("aria-level", String(level));
      await expect(treeItem(page, id)).toHaveAttribute("aria-label", label);
    }
    // the join has two sockets, the left one filled
    const join = treeItem(page, "/steps/4");
    await expect(join.locator("button.socket")).toHaveCount(2);
    await expect(join.locator("button.socket[data-slot=left]")).toHaveClass(/piped/);

    // the arrow keys walk the nodes from the root to the leaves, in the order of the structure
    await treeItem(page, "/steps/5").focus();
    for (const [id] of expected.slice(1)) {
      await page.keyboard.press("ArrowDown");
      await expect(treeItem(page, id)).toBeFocused();
    }
    await page.keyboard.press("Home");
    await expect(treeItem(page, "/steps/5")).toBeFocused();

    // Swap sides from the Tree: announced, the result is the same, and undo is shared with Lanes
    const swap = join.locator("button[data-action=swap]");
    await swap.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("Swapped the sides of Join.");
    await expect(join).toHaveAttribute("aria-label", /takes the data above on the right/);
    await expectRows(page);
    await page.keyboard.press("Control+z");
    await expect(join).toHaveAttribute("aria-label", /takes the data above on the left/);
    await expectRows(page);
    await expectNoMouse(page);
  });

  test("View as Relix: the text, imported again with its tabs bound, runs the same rows", async ({
    page,
  }) => {
    await buildByKeyboard(page);
    await expectRows(page);
    // the text of the recipe
    const view = page.locator("forge-recipe button[data-action=view-text]");
    await view.focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator("forge-fl-dialog");
    await expect(dialog.getByRole("tab", { name: "Relix" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const code = dialog.locator("pre.code");
    await expect(code).toContainText("GROUP region, SUM(total) -> revenue", { timeout: 30_000 });
    const text = (await code.evaluate((e) => e.textContent ?? "")).replace(/^\s*1\s*/, "").trim();
    expect(text).toContain('(SELECT status = "paid" (`Input 1`))');
    // a tab name with a dot is one name between backticks, not the qualified name `customers` then `csv`
    expect(text).toContain("JOIN (`customers.csv`)");
    // what the text cannot say: the tab read, the Base64 and the CSV reading before the first Relix step
    await expect(dialog.locator(".lost")).toContainText("3 steps before `Input 1` are not Relix");
    await page.keyboard.press("Escape");
    await expect(dialog.locator("dialog[open]")).toHaveCount(0);

    // a third tab holds the orders as CSV, which is what the name `Input 1` of the text is bound to
    await page.getByRole("button", { name: "New input tab" }).focus();
    await page.keyboard.press("Enter");
    await inputTabs(page).last().focus();
    await page.keyboard.press("F2");
    await expect(page.locator("forge-input input.rename")).toBeFocused();
    await page.keyboard.type("orders.csv");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Alt+3");
    await page.keyboard.insertText(ORDERS);

    // the text is imported, with its tabs bound to the names
    const importButton = page.locator("forge-recipe button[data-action=import-text]");
    await importButton.focus();
    await page.keyboard.press("Enter");
    const imp = page.locator("forge-import-dialog");
    await imp.locator("textarea.script").fill(text);
    const names = imp.locator("[data-part=names]");
    await expect(names).toContainText("customers.csv", { timeout: 30_000 });
    await expect(names.locator("[data-name='customers.csv'] select").first()).toHaveValue(
      "tab:customers.csv",
    );
    const orders = names.locator("[data-name='Input 1'] select").first();
    await orders.focus();
    await orders.selectOption("tab:orders.csv");
    await imp.getByRole("button", { name: "Import", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(imp.locator("dialog[open]")).toHaveCount(0);

    // the recipe is now the Relix steps alone, and it bakes the same rows
    await expectRows(page);
    await expect(card(page, "/steps/3")).toContainText("group");
    // and its own text is the same query, over the tab it is bound to
    await view.focus();
    await page.keyboard.press("Enter");
    await expect(code).toContainText("GROUP region, SUM(total) -> revenue", { timeout: 30_000 });
    const again = (await code.evaluate((e) => e.textContent ?? ""))
      .replace(/^\s*1\s*/, "")
      .trim()
      .replaceAll("`", "");
    expect(again).toBe(text.replaceAll("`", "").replace("Input 1", "orders.csv"));
    await page.keyboard.press("Escape");
    await expectNoMouse(page);
  });
});

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

for (const [label, id] of THEMES) {
  test.describe(`Gate T4: axe, ${label} theme`, () => {
    test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

    test("Lanes and Tree at the desktop size, Lanes and the output at the compact size", async ({
      page,
    }) => {
      await buildByKeyboard(page);
      await expectRows(page);
      await setTheme(page, label, id);
      await page.setViewportSize({ width: 1400, height: 1000 });
      await expect(card(page, "/steps/4")).toBeVisible();
      await audit(page, `gate t4 lanes ${id}`);

      await tab(page, "Tree").click();
      await expect(page.locator("forge-recipe-tree [role=tree]")).toBeVisible();
      await treeItem(page, "/steps/4").focus();
      await audit(page, `gate t4 tree ${id}`);
      await tab(page, "Lanes").click();

      // the compact layout is Lanes alone
      await page.setViewportSize({ width: 390, height: 800 });
      await page.getByRole("tab", { name: "Pipeline", exact: true }).click();
      await expect(slot(page, "/steps/4", "left")).toBeVisible();
      await expect(page.locator("forge-recipe .view-tabs")).toHaveCount(0);
      await expect(page.locator("forge-recipe-tree")).toHaveCount(0);
      await audit(page, `gate t4 compact lanes ${id}`);
      await page.getByRole("tab", { name: "Output", exact: true }).click();
      await expectRows(page);
      await audit(page, `gate t4 compact output ${id}`);
    });
  });
}
