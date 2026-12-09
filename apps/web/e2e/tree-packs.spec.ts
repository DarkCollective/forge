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
import { encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import { addOpByKeyboard, cards, expect, openApp, tabTo, test } from "./fixtures";

// RL4 (RELIX-LANES.md section 11.2): the Tree view of a recipe with slot steps, against the build with the internal packs.
// The specs run in the project `packs` (playwright.config.ts) and the `problems` fixture fails any console error or CSP block.

const live = (page: Page): Locator => page.locator("forge-app .live");
const tab = (page: Page, name: "Lanes" | "Tree"): Locator =>
  page.locator("forge-recipe").getByRole("tab", { name, exact: true });
const item = (page: Page, id: string): Locator =>
  page.locator(`forge-recipe-tree [role=treeitem][data-id="${id}"]`);
const items = (page: Page): Locator => page.locator("forge-recipe-tree [role=treeitem]");
const card = (page: Page, path: string): Locator =>
  page.locator(`forge-recipe .card[data-path="${path}"]`);
const slot = (page: Page, step: string, name: string): Locator =>
  page.locator(`forge-recipe .slot[data-step="${step}"][data-slot="${name}"]`);

async function enableRelix(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More" }).focus();
  await page.keyboard.press("Enter");
  const menuItem = page.getByRole("menuitem", { name: "Packs..." });
  await expect(menuItem).toBeVisible();
  for (let i = 0; i < 20 && !(await menuItem.evaluate((el) => el.matches(":focus"))); i++) {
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
  const t = page.locator("forge-input [role=tab]").last();
  await t.dblclick();
  const rename = page.locator("forge-input input.rename");
  await rename.fill(name);
  await rename.press("Enter");
  await expect(page.locator("forge-input [role=tab]").last()).toContainText(name);
}

async function chooseTable(page: Page, step: string, side: string, name: string): Promise<void> {
  const menu = slot(page, step, side).locator("forge-menu[data-action=choose-table]");
  await menu.getByRole("button").focus();
  await page.keyboard.press("Enter");
  const menuItem = page.getByRole("menuitem", { name, exact: true });
  await expect(menuItem).toBeVisible();
  for (let i = 0; i < 12 && !(await menuItem.evaluate((el) => el.matches(":focus"))); i++) {
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
}

/** csv:parse, then a join with an empty right side, built in Lanes by keyboard. */
async function parseAndJoin(page: Page): Promise<void> {
  await openApp(page);
  await enableRelix(page);
  await addTab(page, "customers.csv");
  await addOpByKeyboard(page, "csv:parse");
  await addOpByKeyboard(page, "relix:theta-join");
  await expect(slot(page, "/steps/1", "right")).toHaveClass(/empty/);
}

/** The same, with customers.csv on the right side. */
async function parseAndJoinTable(page: Page): Promise<void> {
  await parseAndJoin(page);
  await chooseTable(page, "/steps/1", "right", "customers.csv");
  await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
}

async function showTree(page: Page): Promise<void> {
  await tab(page, "Tree").click();
  await expect(tab(page, "Tree")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("forge-recipe-tree [role=tree]")).toBeVisible();
}

test.describe("the Tree view of slot steps", () => {
  test("the default is Lanes, and the Tree shows the same pipeline: sources up, the join in the middle, the result at the bottom", async ({
    page,
  }) => {
    await parseAndJoinTable(page);
    await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("forge-recipe-tree")).toHaveCount(0);

    await showTree(page);
    // the same three steps as Lanes: the parse, the join and customers.csv
    await expect(items(page)).toHaveCount(3);
    const join = item(page, "/steps/1");
    await expect(join).toHaveAttribute("aria-level", "1");
    await expect(join).toHaveAttribute(
      "aria-label",
      /^Step 2, .*, 2 inputs, takes the data above on the left/,
    );
    await expect(item(page, "/steps/0")).toHaveAttribute("aria-level", "2");
    await expect(item(page, "/steps/1/right/steps/0")).toHaveAttribute("aria-level", "2");
    await expect(join).toHaveAttribute("aria-expanded", "true");
    // data flows down: the sources are above the join
    const top = async (id: string): Promise<number> => (await item(page, id).boundingBox())!.y;
    expect(await top("/steps/0")).toBeLessThan(await top("/steps/1"));
    expect(await top("/steps/1/right/steps/0")).toBeLessThan(await top("/steps/1"));
    // two sockets, the left one filled
    await expect(join.locator("button.socket")).toHaveCount(2);
    await expect(join.locator("button.socket[data-slot=left]")).toHaveClass(/piped/);
    await expect(join.locator("button.socket[data-slot=right]")).not.toHaveClass(/piped/);
    // the tree has no drag: no drag handles
    await expect(page.locator("forge-recipe-tree .handle")).toHaveCount(0);

    // and back
    await tab(page, "Lanes").click();
    await expect(card(page, "/steps/1")).toBeVisible();
    await expect(page.locator("forge-recipe-tree")).toHaveCount(0);
  });

  test("Swap sides, the sockets and Main line call the Lanes actions, announce, and share undo", async ({
    page,
  }) => {
    await parseAndJoinTable(page);
    await showTree(page);
    const join = item(page, "/steps/1");

    // the Swap sides button
    const swap = join.locator("button[data-action=swap]");
    await swap.click();
    await expect(live(page)).toContainText("Swapped the sides of");
    await expect(join).toHaveAttribute("aria-label", /takes the data above on the right/);
    await expect(join.locator("button.socket[data-slot=right]")).toHaveClass(/piped/);
    await expect(swap).toBeFocused();

    // a socket swaps too, by keyboard, and the focus stays on it
    const socket = join.locator("button.socket[data-slot=left]");
    await socket.focus();
    await page.keyboard.press("Enter");
    await expect(join).toHaveAttribute("aria-label", /takes the data above on the left/);
    await expect(socket).toBeFocused();

    // undo is shared: one Ctrl+Z undoes the last swap, from the Tree
    await page.keyboard.press("Control+z");
    await expect(join).toHaveAttribute("aria-label", /takes the data above on the right/);
    await page.keyboard.press("Control+z");
    await expect(join).toHaveAttribute("aria-label", /takes the data above on the left/);

    // Main line: customers.csv becomes the line down the middle
    await join.locator("button[data-action=main-line]").click();
    await expect(live(page)).toContainText(
      "Redrew the pipeline with customers.csv as the main line.",
    );
    await expect(item(page, "/steps/1")).toBeFocused();
    await expect(item(page, "/steps/1")).toHaveAttribute(
      "aria-label",
      /takes the data above on the right/,
    );
    await page.keyboard.press("Control+z");
    await expect(item(page, "/steps/1")).toHaveAttribute(
      "aria-label",
      /takes the data above on the left/,
    );

    // the Lanes view shows the same state
    await tab(page, "Lanes").click();
    await expect(slot(page, "/steps/1", "left")).toHaveClass(/piped/);
    await expect(card(page, "/steps/0")).toContainText("csv");
  });

  test("Main line says why it is not available, as Lanes does", async ({ page }) => {
    await openApp(page);
    await enableRelix(page);
    await addOpByKeyboard(page, "relix:theta-join");
    await showTree(page);
    const main = page.locator("forge-recipe-tree button[data-action=main-line]");
    await expect(main).toHaveAttribute("aria-disabled", "true");
    await main.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("first in its lane");
    // a join that is first in its lane has two placeholders and no pipe
    await expect(page.locator("forge-recipe-tree [data-kind=placeholder]")).toHaveCount(2);
  });

  test("an empty side is a placeholder node, and Enter on it opens its step in Lanes", async ({
    page,
  }) => {
    await parseAndJoin(page);
    await showTree(page);
    const ph = item(page, "/steps/1|right");
    await expect(ph).toHaveAttribute(
      "aria-label",
      /^right side of step 2, .*, is empty\. Choose a table in Lanes\.$/,
    );
    await expect(ph).toContainText("Right side is empty");
    await ph.focus();
    await page.keyboard.press("Enter");
    await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
    await expect(card(page, "/steps/1")).toBeFocused();
  });

  test("Enter on a node selects the step and goes to Lanes with the focus on its card; a click does the same", async ({
    page,
  }) => {
    await parseAndJoinTable(page);
    await showTree(page);
    await item(page, "/steps/0").focus();
    await page.keyboard.press("Enter");
    await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
    await expect(card(page, "/steps/0")).toBeFocused();
    await expect(card(page, "/steps/0")).toHaveClass(/selected/);
    await expect(live(page)).toContainText("Showing step 1");

    // the selection also carries into the Tree, and a click on a slot lane's node opens that card
    await showTree(page);
    await expect(item(page, "/steps/0")).toHaveAttribute("aria-selected", "true");
    await item(page, "/steps/1/right/steps/0").click({ position: { x: 20, y: 40 } });
    await expect(tab(page, "Lanes")).toHaveAttribute("aria-selected", "true");
    await expect(card(page, "/steps/1/right/steps/0")).toBeFocused();
  });

  test("the tree keys: arrows move among nodes, Right and Left open and close, Home and End jump", async ({
    page,
  }) => {
    await parseAndJoinTable(page);
    await showTree(page);
    const join = item(page, "/steps/1");
    await join.focus();
    await page.keyboard.press("ArrowDown");
    await expect(item(page, "/steps/0")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(item(page, "/steps/1/right/steps/0")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(join).toBeFocused();
    await page.keyboard.press("End");
    await expect(item(page, "/steps/1/right/steps/0")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(join).toBeFocused();
    // Left on an open node closes it; Right opens it; Right again enters its first input; Left leaves
    await page.keyboard.press("ArrowLeft");
    await expect(join).toHaveAttribute("aria-expanded", "false");
    await expect(items(page)).toHaveCount(1);
    await expect(join).toContainText("2 hidden");
    await page.keyboard.press("ArrowRight");
    await expect(join).toHaveAttribute("aria-expanded", "true");
    await expect(items(page)).toHaveCount(3);
    await page.keyboard.press("ArrowRight");
    await expect(item(page, "/steps/0")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(join).toBeFocused();
    // one tab stop for the tree: the active node
    await expect(page.locator('forge-recipe-tree [role=treeitem][tabindex="0"]')).toHaveCount(1);
  });
});

// R8 on the Tree: the schema line of a node, and the count of its rows on request (RELIX.md RQ2).
const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";
const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  params,
});
const chain = [
  op("csv:parse"),
  op("relix:select", { cond: "total > 5" }),
  op("relix:project", { columns: "id, total" }),
  op("relix:select", { cond: "id > 0" }),
  op("relix:limit", { count: 10, offset: 0 }),
];

test.describe("the schema and the count on Tree nodes", () => {
  test("a node says its columns, and counts its rows only when asked", async ({ page }) => {
    const recipe = { forge: 1, steps: chain } as unknown as Recipe;
    const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
    if (!enc.ok) throw new Error(enc.error.message);
    await openApp(page, `#${enc.fragment}`);
    await page
      .locator("forge-pack-offer-dialog")
      .getByRole("button", { name: "Turn on and open" })
      .click();
    await expect(cards(page)).toHaveCount(chain.length);
    await showTree(page);
    const project = item(page, "/steps/2");
    await expect(project.locator(".node-detail")).toContainText("2 columns", { timeout: 30_000 });
    await expect(project).toHaveAttribute("aria-label", /relation \u00b7 lazy \u00b7 2 columns$/);
    // a table already shows its rows, so it offers no count; a lazy query does, and only on request
    await expect(item(page, "/steps/0").locator("button[data-action=count]")).toHaveCount(0);
    const count = project.locator("button[data-action=count]");
    await expect(count).toBeVisible();
    await expect(project.locator(".rows")).toHaveText("");
    await count.click();
    await expect(project.locator(".rows")).toHaveText("2 rows.");
    await expect(project).toHaveAttribute("aria-label", /2 columns, 2 rows$/);
    await project.focus();
    await audit(page, "tree with a count");
    // an edit bakes again, and the count is forgotten with the bake it belonged to
    await page.locator("forge-recipe").getByRole("button", { name: "Clear" }).click();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(items(page)).toHaveCount(chain.length);
    await expect(project.locator(".rows")).toHaveText("");
    await expect(project.locator(".node-detail")).toContainText("2 columns", { timeout: 30_000 });
    await expect(project.locator("button[data-action=count]")).toBeVisible();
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
  test.describe(`${label} theme`, () => {
    test.use({ viewport: { width: 1400, height: 1000 } });

    test("axe: the Tree with a join, a placeholder and a selected node", async ({ page }) => {
      await parseAndJoinTable(page);
      await setTheme(page, label, id);
      // a second, empty join: the placeholders are audited too
      await addOpByKeyboard(page, "relix:theta-join");
      await showTree(page);
      await expect(page.locator("forge-recipe-tree [data-kind=placeholder]")).toHaveCount(1);
      await item(page, "/steps/1").focus();
      await audit(page, `${id} tree`);
    });
  });
}

test.describe("the compact layout", () => {
  test("is Lanes only, even after Tree was chosen: no Tree tab, and axe is clean", async ({
    page,
  }) => {
    await openApp(page);
    await enableRelix(page);
    await addOpByKeyboard(page, "relix:theta-join");
    await showTree(page);
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole("tab", { name: "Pipeline", exact: true }).click();
    await expect(slot(page, "/steps/0", "left")).toBeVisible();
    await expect(page.locator("forge-recipe .view-tabs")).toHaveCount(0);
    await expect(page.locator("forge-recipe-tree")).toHaveCount(0);
    await audit(page, "compact lanes after tree");
    // back at the desktop size the Tree is still the chosen view
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect(page.locator("forge-recipe-tree [role=tree]")).toBeVisible();
  });
});
