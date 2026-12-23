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
import { readFile } from "node:fs/promises";
import { encodeShare } from "@forge/recipe";
import type { Recipe } from "@forge/recipe";
import type { Page } from "@playwright/test";
import { audit } from "./audit";
import { cards, expect, openApp, tabTo, test } from "./fixtures";

// The viewer of an algebraic expression (MATH.md section 9, M6.1), reached by `algebra:show`. It runs in the project
// `packs`, against the build with the internal packs (the symbolic pack is internal).

const EXPRESSION = "(x^2+1)/sqrt(y)";
// What `sym:>str` writes for EXPRESSION (its canonical form).
const CANONICAL = "sqrt(y)^-1*(1+x^2)";
const WIDE = Array.from({ length: 22 }, (_, i) => `v${String(i)}`).join("*");

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const output = (page: Page) => page.locator("forge-output");
const picture = (page: Page) =>
  output(page).getByRole("group", { name: "Picture of the expression" });
const asText = (page: Page) => output(page).getByRole("group", { name: "Expression as text" });

async function symbolicOn(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  await dialog.locator("button[data-switch=symbolic]").click();
  const confirm = dialog.locator("button[data-confirm]");
  const on = dialog.locator("li[data-pack=symbolic][data-status=on]");
  await expect(confirm.or(on)).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(on).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

/** The symbolic pack on, then the pipeline of the link over `text`. */
async function open(
  page: Page,
  text: string,
  steps?: unknown[],
  cardCount = steps?.length ?? 1,
): Promise<void> {
  const recipe = {
    forge: 1,
    steps: steps ?? [{ kind: "op", op: "algebra:show" }],
  } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page);
  await symbolicOn(page);
  await page.evaluate((h) => {
    location.hash = h;
  }, `#${enc.fragment}`);
  // a register's body step is a card of its own
  await expect(cards(page)).toHaveCount(cardCount);
}

/** The compact layout, which shows one pane at a time: turned to after the pipeline is set up. */
async function compact(page: Page): Promise<void> {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.getByRole("tab", { name: "Output", exact: true }).click();
}

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

/** How far the page and a scroll region reach sideways. */
async function widths(page: Page) {
  const region = await picture(page).evaluate((el) => ({
    client: el.clientWidth,
    scroll: el.scrollWidth,
  }));
  const whole = await page.evaluate(() => document.documentElement.scrollWidth);
  return { region, page: whole };
}

test.describe("the viewer of an algebraic expression", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("show draws the picture, hidden from readers, and the text", async ({ page }) => {
    await open(page, EXPRESSION);
    await expect(picture(page)).toBeVisible();
    await expect(picture(page).locator("pre")).toHaveAttribute("aria-hidden", "true");
    await expect(picture(page).locator("pre")).toContainText("───");
    await expect(picture(page).locator("pre")).toContainText("√");
    await expect(asText(page)).toHaveText(CANONICAL);
    await expect(output(page).locator(".footer")).toContainText("Type: ext{sym}");
    await expect(output(page).locator(".hint")).toHaveCount(0);
    await expect(page.locator("forge-operations")).toContainText(
      "Data here: algebraic expression (10 nodes)",
    );
    await audit(page, "sym viewer");
  });

  test("both regions are reached by keyboard, show a focus ring and scroll", async ({ page }) => {
    await open(page, WIDE);
    await expect(picture(page)).toBeVisible();
    await compact(page);
    await expect(picture(page)).toBeVisible();
    await output(page).getByRole("button", { name: "Copy", exact: true }).focus();
    await tabTo(page, picture(page));
    expect(await picture(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    const before = await picture(page).evaluate((el) => el.scrollLeft);
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => picture(page).evaluate((el) => el.scrollLeft)).toBeGreaterThan(before);
    await page.keyboard.press("Tab");
    await expect(asText(page)).toBeFocused();
    expect(await asText(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  });

  test("Copy and Download give the canonical text", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, EXPRESSION);
    await expect(asText(page)).toHaveText(CANONICAL);
    await output(page).getByRole("button", { name: "Copy", exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(CANONICAL);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      output(page).getByRole("button", { name: "Download", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("expression.txt");
    expect(await readFile(await download.path(), "utf8")).toBe(CANONICAL);
  });

  test("Convert to bytes adds the step and gives the text", async ({ page }) => {
    await open(page, EXPRESSION);
    await expect(asText(page)).toHaveText(CANONICAL);
    await output(page).getByRole("button", { name: "Convert to bytes" }).click();
    await page.getByRole("menuitem", { name: "Expression to text" }).click();
    await expect(cards(page)).toHaveCount(2);
    await expect(output(page).locator("pre.text")).toHaveText(CANONICAL);
    await expect(output(page).locator(".pill.stale")).toHaveCount(0);
    await expect(output(page).getByRole("button", { name: "Move to input" })).toBeVisible();
  });

  test("an operation after show gets the text", async ({ page }) => {
    await open(page, "x+x", [
      { kind: "op", op: "algebra:show" },
      { kind: "op", op: "algebra:simplify" },
    ]);
    await expect(output(page).locator("pre.text")).toHaveText("2*x");
  });

  test("the value is drawn at a pause and in a register", async ({ page }) => {
    await open(
      page,
      EXPRESSION,
      [
        { kind: "register", name: "e", steps: [{ kind: "op", op: "algebra:show" }] },
        { kind: "op", op: "algebra:show" },
        { kind: "op", op: "algebra:to-text", breakpoint: true },
      ],
      4,
    );
    await page.getByRole("button", { name: "Debug", exact: true }).click();
    await page.getByRole("button", { name: "Run", exact: true }).click();
    const paused = output(page).locator("section[aria-labelledby=paused-title]");
    await expect(paused.getByRole("group", { name: "Picture of the expression" })).toBeVisible();
    await expect(paused.getByRole("group", { name: "Expression as text" })).toHaveText(CANONICAL);
    const register = output(page).locator("section[aria-labelledby=regs-title] details");
    await register.locator("summary").click();
    await expect(register.getByRole("group", { name: "Picture of the expression" })).toBeVisible();
    await expect(register.getByRole("group", { name: "Expression as text" })).toHaveText(CANONICAL);
    await audit(page, "sym viewer at a pause");
  });

  test("a term wider than the layout says the picture is cut", async ({ page }) => {
    await open(page, `${"a".repeat(64)}*${"b".repeat(64)}`);
    await expect(output(page).locator(".hint")).toHaveText(
      "The picture is cut. The text is complete.",
    );
  });

  test("a wide expression scrolls inside its region, at 375 px too", async ({ page }) => {
    await open(page, WIDE);
    await expect(picture(page)).toBeVisible();
    let w = await widths(page);
    expect(w.page).toBeLessThanOrEqual(1400);
    await compact(page);
    await expect(picture(page)).toBeVisible();
    await expect.poll(async () => (await widths(page)).page).toBeLessThanOrEqual(375);
    w = await widths(page);
    expect(w.region.client).toBeLessThanOrEqual(375);
    expect(w.region.scroll).toBeGreaterThan(w.region.client);
    await audit(page, "sym viewer at 375 px");
  });

  test("axe passes in the three themes, and forced colours keep a focus ring", async ({ page }) => {
    await open(page, WIDE);
    await expect(picture(page)).toBeVisible();
    for (const [label, id] of THEMES) {
      await setTheme(page, label, id);
      await audit(page, `${id} sym viewer`);
    }
    await page.emulateMedia({ forcedColors: "active" });
    await output(page).getByRole("button", { name: "Copy", exact: true }).focus();
    await tabTo(page, picture(page));
    expect(await picture(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  });
});
