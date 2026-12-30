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
import { test, expect, openApp } from "./fixtures";

async function run(page: import("@playwright/test").Page, line: string): Promise<void> {
  const field = page.locator("forge-console input#cmd");
  await field.fill(line);
  await page.keyboard.press("Enter");
}

test("the console evaluates, defines words and recovers from a runaway loop", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  await expect(page.locator("forge-console input#cmd")).toBeFocused();
  const log = page.locator("forge-console [role=log]");

  await run(page, "2 3 + .s");
  await expect(log).toContainText("<1> 5");

  await run(page, ": sq ( n:int -- int ) n n * ;");
  await run(page, "7 sq .");
  await expect(log).toContainText("49");

  // A runaway loop is stopped (by the Stop button or the watchdog) and the console recovers.
  await run(page, "[ true ] [ ] while");
  const stop = page.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(stop).toBeHidden({ timeout: 20_000 });
  await run(page, "10 20 + .");
  await expect(log).toContainText("30", { timeout: 20_000 });
});

test("the stack has levels to pick, roll and drop, undo, and is kept only when asked", async ({
  page,
}) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  const stack = page.locator("forge-console").getByRole("group", { name: "Stack" });
  const levels = stack.getByRole("listitem");
  const button = (name: string) => stack.getByRole("button", { name, exact: true });

  await run(page, "10 20 30");
  await expect(levels).toHaveText([/3:\s*10/, /2:\s*20/, /1:\s*30/]);
  await stack.getByRole("button", { name: "Level 3: 10" }).click();
  await button("Roll").click();
  await expect(levels).toHaveText([/3:\s*20/, /2:\s*30/, /1:\s*10/]);
  await run(page, "+");
  await expect(levels).toHaveText([/2:\s*20/, /1:\s*40/]);
  await button("Last args").click();
  await expect(levels).toHaveCount(4);
  await button("Undo").click();
  await expect(levels).toHaveText([/2:\s*20/, /1:\s*40/]);

  await stack.getByRole("checkbox", { name: "Keep stack" }).check();
  await expect(page.locator("forge-console [role=log]")).toContainText("now kept in this browser");
  await button("Drop").click();
  await expect(levels).toHaveText([/1:\s*20/]);
  await page.reload();
  await page.keyboard.press("Alt+5");
  await expect(levels).toHaveText([/1:\s*20/]);
  await stack.getByRole("checkbox", { name: "Keep stack" }).uncheck();
  await expect(page.locator("forge-console [role=log]")).toContainText("kept copy is deleted");
  await page.reload();
  await page.keyboard.press("Alt+5");
  await expect(stack).toContainText("Stack (empty)");
});

test("the stack shows numbers in a chosen style and keeps their digits", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  const pane = page.locator("forge-console");
  const levels = pane.getByRole("list", { name: "Levels, the top last" });
  await run(page, "20000.0 3.0 /");
  await expect(levels.getByRole("button")).toContainText("6666.666666666667");
  await pane.getByLabel("Numbers", { exact: true }).selectOption("fixed");
  await expect(levels.getByRole("button")).toHaveAccessibleName("Level 1: 6666.67");
  await pane.getByLabel("Digits", { exact: true }).fill("4");
  await page.keyboard.press("Tab");
  await expect(levels.getByRole("button")).toHaveAccessibleName("Level 1: 6666.6667");
  // the chosen level shows them all
  await levels.getByRole("button").click();
  await expect(levels.getByRole("button")).toHaveAccessibleName("Level 1: 6666.666666666667");
  await levels.getByRole("button").click();
  await run(page, ".eng 3");
  await expect(levels.getByRole("button")).toHaveAccessibleName("Level 1: 6.667e3");
  await expect(pane.getByLabel("Numbers", { exact: true })).toHaveValue("engineering");
  await page.reload();
  await page.keyboard.press("Alt+5");
  await expect(pane.getByLabel("Numbers", { exact: true })).toHaveValue("engineering");
  await run(page, ".std");
  await expect(pane.getByLabel("Digits", { exact: true })).toBeHidden();
});

test("every level can be reached when the font makes the buttons of the stack wide", async ({
  page,
}) => {
  // Wide letters, as the font of another system may have, in the low console of a wide window.
  await openApp(page);
  await page.evaluate(() => document.documentElement.style.setProperty("--font-ui", "monospace"));
  await page.keyboard.press("Alt+5");
  const stack = page.locator("forge-console").getByRole("group", { name: "Stack" });
  await run(page, "10 20 30 40 50 60");
  await expect(stack.getByRole("button", { name: "Level 1: 60" })).toBeInViewport({ ratio: 0.9 });
  for (const name of ["Level 6: 10", "Level 1: 60"]) {
    await stack.getByRole("button", { name }).click({ timeout: 5_000 });
    await expect(stack.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  }
  await stack.getByRole("button", { name: "Drop", exact: true }).click({ timeout: 5_000 });
  await expect(stack.getByRole("listitem")).toHaveCount(5);
});
