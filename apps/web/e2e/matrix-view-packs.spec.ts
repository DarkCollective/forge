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
import { cards, expect, expectOutput, input, openApp, test } from "./fixtures";

// The matrix grid viewer (MATH.md section 9, UI-TOOLKIT.md sections 1.1 to 1.5). It runs in the project `packs`,
// against the build with the math pack.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const FRACTIONS = "[[1, 2/4], [-3/4, 4]]";
const SHOWN = "[[1, 1/2], [-3/4, 4]]";

const output = (page: Page) => page.locator("forge-output");
const summary = (page: Page) => output(page).locator(".summary");
const region = (page: Page) => output(page).getByRole("region", { name: "Matrix cells" });
const cells = (page: Page) => output(page).locator("table td:not(thead td)");
const columnHeaders = (page: Page) => output(page).locator("thead th[scope=col]");
const rowHeaders = (page: Page) => output(page).locator("tbody th[scope=row]");

async function mathOn(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  await dialog.locator("button[data-switch=math]").click();
  await expect(dialog.locator("li[data-pack=math]")).toHaveAttribute("data-status", "on");
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

type Step = Record<string, unknown>;
const op = (name: string, more: Step = {}): Step => ({ kind: "op", op: name, ...more });

/** Math on, then the pipeline of the link, run on `text`. */
async function open(page: Page, text: string, steps: Step[] = [op("calc:show-matrix")]) {
  await openApp(page);
  await mathOn(page);
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const shared = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!shared.ok) throw new Error(shared.error.message);
  await page.evaluate((h) => {
    location.hash = h;
  }, `#${shared.fragment}`);
  await expect(cards(page)).toHaveCount(steps.length);
}

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

async function downloaded(page: Page, button: string): Promise<{ name: string; text: string }> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    output(page).getByRole("button", { name: button, exact: true }).click(),
  ]);
  return {
    name: download.suggestedFilename(),
    text: await readFile(await download.path(), "utf8"),
  };
}

test("fractions under numbered headers; Copy and Download give the text", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, FRACTIONS);
  await expect(summary(page)).toHaveText("2 by 2 matrix, exact.");
  await expect(columnHeaders(page)).toHaveText(["1", "2"]);
  await expect(rowHeaders(page)).toHaveText(["1", "2"]);
  await expect(cells(page)).toHaveText(["1", "1/2", "-3/4", "4"]);
  await expect(output(page).getByRole("row", { name: "2 -3/4 4" })).toBeVisible();
  await expect(output(page).getByRole("table", { name: "2 by 2 matrix" })).toBeVisible();
  // the text is not printed under the grid
  await expect(output(page).locator("pre")).toHaveCount(0);
  await expect(page.locator("forge-operations")).toContainText("Data here: matrix (2 by 2)");

  await output(page).getByRole("button", { name: "Copy", exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SHOWN);
  expect(await downloaded(page, "Download")).toEqual({ name: "matrix.txt", text: SHOWN });
});

test("a vector is one row without row numbers, and approximate cells say so", async ({ page }) => {
  await open(page, "[1.5 2.0 3.0]");
  await expect(summary(page)).toHaveText("Vector of 3, approximate.");
  await expect(columnHeaders(page)).toHaveText(["1", "2", "3"]);
  await expect(rowHeaders(page)).toHaveCount(0);
  await expect(cells(page)).toHaveText(["1.5", "2.0", "3.0"]);
});

test("Convert to bytes adds the step and gives the text; an operation can follow", async ({
  page,
}) => {
  await open(page, FRACTIONS);
  await expect(cells(page)).toHaveCount(4);
  await output(page).getByRole("button", { name: "Convert to bytes" }).click();
  await page.getByRole("menuitem", { name: "Matrix to text" }).click();
  await expect(cards(page)).toHaveCount(2);
  await expectOutput(page, SHOWN);
  await expect(output(page).getByRole("button", { name: "Move to input" })).toBeVisible();
});

test("a calc operation after show-matrix reads the matrix: the conversion is inserted", async ({
  page,
}) => {
  await open(page, "[[1, 2], [3, 4]]", [op("calc:show-matrix"), op("calc:det")]);
  await expectOutput(page, "-2");
});

test("the paused data and a register are drawn as grids", async ({ page }) => {
  await open(page, FRACTIONS, [
    op("calc:show-matrix"),
    { kind: "register", name: "m", steps: [] },
    op("value:to-json", { breakpoint: true }),
  ]);
  await page.getByRole("button", { name: "Debug", exact: true }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator("forge-bake-controls")).toContainText("Paused at step");
  const register = output(page).locator(".registers li");
  await expect(register.locator("summary")).toHaveText(/matrix, 2 by 2/);
  await register.locator("summary").click();
  await expect(register.locator("tbody td")).toHaveText(["1", "1/2", "-3/4", "4"]);
  // two grids: the paused data and the register
  await expect(output(page).getByRole("region", { name: "Matrix cells" })).toHaveCount(2);
  await audit(page, "matrix at a pause");
});

/** `rows` by `cols`, cell (i, j) = i * cols + j. */
const counting = (rows: number, cols: number): string =>
  `[${Array.from(
    { length: rows },
    (_, i) => `[${Array.from({ length: cols }, (_, j) => i * cols + j).join(", ")}]`,
  ).join(", ")}]`;

test("a wide matrix scrolls inside its region by keyboard, with sticky headers", async ({
  page,
}) => {
  await open(page, counting(3, 100));
  await expect(columnHeaders(page)).toHaveCount(100);
  await region(page).focus();
  await expect(region(page)).toBeFocused();
  expect(await region(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  const before = await rowHeaders(page).first().boundingBox();
  for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => region(page).evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  const after = await rowHeaders(page).first().boundingBox();
  expect(after?.x).toBeCloseTo(before?.x as number, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

for (const [rows, cols, shown] of [
  [64, 64, 64],
  [256, 16, 100],
] as const) {
  test(`the largest matrix, ${rows} by ${cols}`, async ({ page }, testInfo) => {
    await open(page, "[1]");
    await expect(cells(page)).toHaveCount(1);
    const text = counting(rows, cols);
    const start = Date.now();
    await input(page).fill(text);
    await expect(summary(page)).toHaveText(
      `${rows} by ${cols} matrix, exact.` +
        (shown < rows ? ` Showing the first ${shown} rows.` : ""),
    );
    await expect(cells(page)).toHaveCount(shown * cols);
    const total = Date.now() - start;
    await expect(cells(page).last()).toHaveText(String(shown * cols - 1));
    // the DOM and layout alone: the grid is built again from a copy and measured
    const layout = await region(page).evaluate((el) => {
      const table = el.firstElementChild as HTMLElement;
      const from = performance.now();
      el.replaceChildren(table.cloneNode(true));
      void el.scrollHeight;
      return performance.now() - from;
    });
    testInfo.annotations.push({
      type: "time",
      description: `bake and draw ${total} ms, DOM and layout ${layout.toFixed(0)} ms`,
    });
    console.log(
      `${rows}x${cols}: bake and draw ${total} ms, DOM and layout ${layout.toFixed(0)} ms`,
    );
    expect(layout).toBeLessThan(2000);
  });
}

test("hostile text in a matrix is refused as text and makes no element", async ({ page }) => {
  await open(page, "[<img src=x onerror=alert(1)>]");
  await expect(output(page).locator(".error-panel")).toContainText("E_COERCE");
  await expect(output(page).locator("img, script, table")).toHaveCount(0);
});

for (const [label, id] of THEMES) {
  test(`axe is clean, ${label} theme, wide and at 375 px`, async ({ page }) => {
    await open(page, counting(30, 20));
    await expect(cells(page)).toHaveCount(600);
    await setTheme(page, label, id);
    await region(page).focus();
    // the grid ends above the footer of the pane
    const grid = await region(page).boundingBox();
    const footer = await output(page).locator(".footer").boundingBox();
    expect((grid?.y ?? 0) + (grid?.height ?? 0)).toBeLessThanOrEqual(footer?.y ?? 0);
    await audit(page, `matrix ${id}`);

    await page.setViewportSize({ width: 375, height: 800 });
    await page.getByRole("tab", { name: "Output", exact: true }).click();
    await expect(summary(page)).toHaveText("30 by 20 matrix, exact.");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    const box = await region(page).boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
    expect(await region(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
    await audit(page, `matrix compact ${id}`);
  });
}

test("forced colours keep a visible focus ring on the region", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, FRACTIONS);
  await region(page).focus();
  const ring = await region(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.outlineStyle, s.outlineWidth];
  });
  expect(ring).toEqual(["solid", "2px"]);
});
