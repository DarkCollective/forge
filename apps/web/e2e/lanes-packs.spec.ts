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

// RL3 (RELIX-LANES.md section 11.2): the lanes rendering of slot steps, against the build with the internal packs, where the
// Relix pack gives the binary operators. Each gesture is done by pointer and by keyboard alone, and each is announced. The
// specs run in the project `packs` (playwright.config.ts) and the `problems` fixture fails any console error or CSP block.

const live = (page: Page): Locator => page.locator("forge-app .live");
const slot = (page: Page, step: string, name: string): Locator =>
  page.locator(`forge-recipe .slot[data-step="${step}"][data-slot="${name}"]`);
const card = (page: Page, path: string): Locator =>
  page.locator(`forge-recipe .card[data-path="${path}"]`);
const opOf = async (page: Page, path: string): Promise<string> =>
  (await card(page, path).locator(":scope > .card-head .title").innerText()).split("\n")[0] ?? "";

/** A pointer drag; the target is scrolled into view first (a card with its parameters is taller than the pane). */
async function drag(page: Page, from: Locator, to: Locator): Promise<void> {
  await to.scrollIntoViewIfNeeded();
  await dragTo(page, from, to);
}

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

/** A second input tab named `name`. */
async function addTab(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "New input tab" }).click();
  const tab = page.locator("forge-input [role=tab]").last();
  await tab.dblclick();
  const rename = page.locator("forge-input input.rename");
  await rename.fill(name);
  await rename.press("Enter");
  await expect(page.locator("forge-input [role=tab]").last()).toContainText(name);
}

/**
 * A table row of the operations drawer (RL5). The search is cleared first: a search lists only the tables whose names
 * match it, and the helpers above leave their operation's name in the box.
 */
async function tableRow(page: Page, name: string): Promise<Locator> {
  await opSearch(page).fill("");
  const row = page.locator(`forge-operations [role=option][data-table='${name}']`);
  await expect(row).toBeVisible();
  return row;
}

async function ready(page: Page): Promise<void> {
  await openApp(page);
  await enableRelix(page);
  await addTab(page, "customers.csv");
}

/** csv:parse, then a theta join with an empty right side, by keyboard. */
async function parseAndJoin(page: Page): Promise<void> {
  await addOpByKeyboard(page, "csv:parse");
  await addOpByKeyboard(page, "relix:theta-join");
  await expect(card(page, "/steps/1")).toBeVisible();
  await expect(slot(page, "/steps/1", "left")).toHaveClass(/piped/);
  await expect(slot(page, "/steps/1", "right")).toHaveClass(/empty/);
}

/** The empty side's "Choose a table..." menu button, with the keyboard: open it and step to the table. */
async function chooseTable(page: Page, step: string, side: string, name: string): Promise<void> {
  const menu = slot(page, step, side).locator("forge-menu[data-action=choose-table]");
  await menu.getByRole("button").focus();
  await page.keyboard.press("Enter");
  const item = page.getByRole("menuitem", { name, exact: true });
  await expect(item).toBeVisible();
  for (let i = 0; i < 12 && !(await item.evaluate((el) => el.matches(":focus"))); i++) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(item).toBeFocused();
  await page.keyboard.press("Enter");
}

test.describe("slot steps in the lanes", () => {
  test("a binary step shows its slots, the chip, the order note and the type badges", async ({
    page,
  }) => {
    await ready(page);
    await parseAndJoin(page);
    const left = slot(page, "/steps/1", "left");
    await expect(left).toHaveAttribute("role", "group");
    await expect(left).toHaveAttribute(
      "aria-label",
      "Step 2, Join, left side, takes the data above",
    );
    await expect(left.locator("button[data-action=pipe]")).toBeVisible();
    await expect(slot(page, "/steps/1", "right")).toHaveAttribute(
      "aria-label",
      "Step 2, Join, right side, empty, choose a table",
    );
    await expect(card(page, "/steps/1")).toContainText("same rows either way round");
    // the type badges: the parse leaves a table, the join a lazy relation
    await expect(card(page, "/steps/0").locator(".chip.type")).toContainText("Output: table");
    await expect(card(page, "/steps/1").locator(".chip.type").first()).toContainText(
      "Output: relation · lazy",
    );
    // the table that the join takes from the parse converts to a relation: a badge, not a red mark
    await expect(card(page, "/steps/1").locator(".chip.type").nth(1)).toContainText(
      "table → relation",
    );
    await expect(card(page, "/steps/1").locator(".chip.error", { hasText: "Input:" })).toHaveCount(
      0,
    );
    // the slot parameter is a lane, not a field
    await expect(card(page, "/steps/1").locator("forge-param-form")).not.toContainText("right");
  });

  test("keyboard: choose a table for the empty side, swap with the chip, main line, undo, with announcements", async ({
    page,
  }) => {
    await ready(page);
    await parseAndJoin(page);
    await chooseTable(page, "/steps/1", "right", "customers.csv");
    await expect(live(page)).toContainText("Put customers.csv on the right side of Join.");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    await expect(card(page, "/steps/1/right/steps/0").locator(".chip.type")).toContainText(
      "relation · lazy",
    );
    expect(await opOf(page, "/steps/1/right/steps/0")).toContain("input");

    // the chip is a button: Enter swaps sides, and the focus stays on the chip
    const chip = slot(page, "/steps/1", "left").locator("button[data-action=pipe]");
    await chip.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("Swapped the sides of Join.");
    await expect(slot(page, "/steps/1", "right")).toHaveClass(/piped/);
    await expect(slot(page, "/steps/1", "left")).not.toHaveClass(/piped/);
    await expect(slot(page, "/steps/1", "right").locator("button[data-action=pipe]")).toBeFocused();
    // and Space swaps back
    await page.keyboard.press("Space");
    await expect(slot(page, "/steps/1", "left")).toHaveClass(/piped/);

    // the Swap sides button does the same
    const swap = card(page, "/steps/1").locator("button[data-action=swap]");
    await swap.focus();
    await page.keyboard.press("Enter");
    await expect(slot(page, "/steps/1", "right")).toHaveClass(/piped/);
    await expect(swap).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(slot(page, "/steps/1", "left")).toHaveClass(/piped/);

    // Main line: customers.csv becomes the line down the middle, the steps above go into the left side
    const main = card(page, "/steps/1").locator("button[data-action=main-line]");
    await main.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText(
      "Redrew the pipeline with customers.csv as the main line. The steps that were above now read the customers.csv data, so the result may change.",
    );
    await expect(card(page, "/steps/0")).toContainText("input");
    await expect(slot(page, "/steps/1", "left").locator(".card")).toHaveCount(1);
    await expect(slot(page, "/steps/1", "right")).toHaveClass(/piped/);
    // undo brings the old layout back in one step
    await page.keyboard.press("Control+z");
    await expect(slot(page, "/steps/1", "left")).toHaveClass(/piped/);
    await expect(card(page, "/steps/0")).toContainText("csv");
  });

  test("Main line says why it is not available", async ({ page }) => {
    await ready(page);
    await addOpByKeyboard(page, "relix:theta-join");
    const main = card(page, "/steps/0").locator("button[data-action=main-line]");
    await expect(main).toHaveAttribute("aria-disabled", "true");
    await expect(card(page, "/steps/0")).toContainText("first in its lane");
    await main.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("first in its lane");
    await expect(slot(page, "/steps/0", "left")).not.toHaveClass(/piped/);
    await expect(slot(page, "/steps/0", "right")).not.toHaveClass(/piped/);
    // a join with an empty side
    await addOpByKeyboard(page, "relix:theta-join");
    await expect(card(page, "/steps/1").locator("button[data-action=main-line]")).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await expect(card(page, "/steps/1")).toContainText("needs a step on the right side");
  });

  test("keyboard: a table row of the drawer joins a table in, and the operator select announces a change", async ({
    page,
  }) => {
    await ready(page);
    await addOpByKeyboard(page, "csv:parse");
    const chip = await tableRow(page, "customers.csv");
    await chip.focus();
    await page.keyboard.press("Enter");
    await expect(live(page)).toContainText("Joined customers.csv in with Join");
    await expect(live(page)).toContainText("Use Swap sides to change that");
    await expect(slot(page, "/steps/1", "left")).toHaveClass(/piped/);
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    // the table is a relix:input source: it parses, so its side has no red mark
    await expect(slot(page, "/steps/1", "right").locator(".slot-msg")).toHaveCount(0);

    const op = card(page, "/steps/1").locator(".slot-op select");
    await op.focus();
    await op.selectOption("relix:left-join");
    await expect(live(page)).toContainText("Changed Join to Left join. Order matters");
    await expect(card(page, "/steps/1")).toContainText("order matters");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
  });

  test("keyboard: lift a step, move it into a slot with Right and out with Left", async ({
    page,
  }) => {
    await ready(page);
    await parseAndJoin(page);
    await addOpByKeyboard(page, "relix:select");
    await expect(card(page, "/steps/2")).toBeVisible();
    const handle = card(page, "/steps/2").locator("button[data-action=handle]");
    await handle.focus();
    await page.keyboard.press("Space");
    await expect(live(page)).toContainText("Lifted");
    await page.keyboard.press("ArrowRight");
    await expect(live(page)).toContainText("Step 1 of 1 in the right side of Join");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    await page.keyboard.press("ArrowLeft");
    await expect(live(page)).toContainText("Step 3 of 3");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(0);
    await page.keyboard.press("ArrowUp");
    await expect(live(page)).toContainText("Step 2 of 3");
    await page.keyboard.press("Escape");
    await expect(live(page)).toContainText("Move cancelled");
    await expect(card(page, "/steps/2")).toBeVisible();
    // a step is never offered its own slots: the join lifted has nothing to enter
    const join = card(page, "/steps/1").locator(":scope > .toolbar button[data-action=handle]");
    await join.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowRight");
    await expect(live(page)).toContainText("Cannot move into a block");
    await page.keyboard.press("Escape");
  });

  test("pointer: drag the chip to the other side to swap, a table onto a slot, an operation onto the right side", async ({
    page,
  }) => {
    await ready(page);
    await parseAndJoin(page);
    // a table dragged from the drawer onto the empty right side fills it
    await drag(page, await tableRow(page, "customers.csv"), slot(page, "/steps/1", "right"));
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    await expect(live(page)).toContainText("customers.csv");

    // the chip dragged to the other side swaps sides
    await drag(
      page,
      slot(page, "/steps/1", "left").locator("button[data-action=pipe]"),
      slot(page, "/steps/1", "right").locator(".slot-title"),
    );
    await expect(live(page)).toContainText("Swapped the sides of Join.");
    await expect(slot(page, "/steps/1", "right")).toHaveClass(/piped/);

    // an operation dropped on the piped side is refused, with the reason
    await opSearch(page).fill("relix:select");
    const row = page.locator("forge-operations [role=option]").first();
    await drag(page, row, slot(page, "/steps/1", "right").locator(".slot-title"));
    await expect(live(page)).toContainText(
      "takes the data above. Drop the operation on the main line",
    );
    await expect(cards(page)).toHaveCount(3);

    // dropped on the lane of the other side, it is added there
    await drag(page, row, slot(page, "/steps/1", "left").locator(".slot-title"));
    await expect(slot(page, "/steps/1", "left").locator(".card")).toHaveCount(2);
  });

  test("pointer: a table dropped on a gap of the main line joins in; a step is dragged into a slot and out", async ({
    page,
  }) => {
    // tall, so that the join card and the step below it are both on screen
    await page.setViewportSize({ width: 1400, height: 2600 });
    await ready(page);
    await addOpByKeyboard(page, "base64:decode");
    await addOpByKeyboard(page, "relix:select");
    // dropped in the lower half of the first card: the gap between the two steps
    const first = card(page, "/steps/0");
    const box = (await first.boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    const chip = await tableRow(page, "customers.csv");
    const from = (await chip.boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + 40, { steps: 4 });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 4, { steps: 12 });
    await page.mouse.up();
    await expect(live(page)).toContainText("Joined customers.csv in with Join");
    await expect(card(page, "/steps/1")).toContainText("same rows either way round");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(1);
    // the Select that followed is now step 3: drag its handle into the right side
    const handle = card(page, "/steps/2").locator("button[data-action=handle]");
    await drag(page, handle, slot(page, "/steps/1", "right").locator(".slot-title"));
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(2);
    await expect(live(page)).toContainText("in the right side of Join");
    // a step dragged to its own slot is refused, with the reason
    const join = card(page, "/steps/1").locator(":scope > .toolbar button[data-action=handle]");
    await drag(page, join, slot(page, "/steps/1", "right").locator(".slot-title"));
    await expect(live(page)).toContainText("A step can't be moved into its own slot.");
    await expect(slot(page, "/steps/1", "right").locator(".card")).toHaveCount(2);
  });

  test("the traffic light: bytes above a join, and a side that ends as bytes", async ({ page }) => {
    await ready(page);
    // a join straight after the raw input: the data above is bytes
    await addOpByKeyboard(page, "base64:decode");
    await addOpByKeyboard(page, "relix:theta-join");
    await expect(slot(page, "/steps/1", "left").locator(".slot-msg.no")).toContainText(
      "The data above is bytes. Add",
    );
    await expect(
      card(page, "/steps/1").locator(".chip.error", { hasText: "Input:" }),
    ).toBeVisible();
    // its right side takes a tab that is not a relation format: input:tab leaves bytes
    await page.getByRole("button", { name: "New input tab" }).click();
    await chooseTable(page, "/steps/1", "right", "Input 3");
    await expect(slot(page, "/steps/1", "right").locator(".slot-msg.no")).toContainText(
      "This side ends as bytes. Add",
    );
  });

  for (const [label, id] of [
    ["Light", "light"],
    ["Dark", "dark"],
    ["High contrast", "contrast"],
  ] as const) {
    test(`axe: a pipeline with a join, ${label} theme`, async ({ page }) => {
      await ready(page);
      await parseAndJoin(page);
      await chooseTable(page, "/steps/1", "right", "customers.csv");
      await addOpByKeyboard(page, "relix:select");
      await page.getByRole("button", { name: /^Theme/ }).click();
      await page.getByRole("menuitemradio", { name: label }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", id);
      await audit(page, `lanes ${id}`);
    });
  }

  test("axe: an empty side, the traffic light and the compact layout", async ({ page }) => {
    await ready(page);
    await addOpByKeyboard(page, "base64:decode");
    await addOpByKeyboard(page, "relix:theta-join");
    await audit(page, "lanes with messages");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.getByRole("tab", { name: "Pipeline", exact: true }).click();
    await expect(slot(page, "/steps/1", "left")).toBeVisible();
    await audit(page, "lanes compact");
  });
});
