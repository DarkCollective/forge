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
import { CALCULATOR_TRY } from "../src/welcome/content";
import { audit } from "./audit";
import { expect, input, openApp, addOpByKeyboard, test } from "./fixtures";

test("the welcome is there while nothing is, and goes with the first input or step", async ({
  page,
}) => {
  await openApp(page);
  const welcome = page.locator("forge-welcome");
  await expect(welcome.getByRole("heading", { name: "Maths and units" })).toBeVisible();
  await input(page).fill("x");
  await expect(welcome).toHaveCount(0);
  await input(page).fill("");
  await expect(welcome).toHaveCount(1);
  await addOpByKeyboard(page, "base64 encode");
  await expect(welcome).toHaveCount(0);
});

test("the calculator button turns the packs on, and its lines give what they say", async ({
  page,
}) => {
  await openApp(page);
  await page.getByRole("button", { name: "Open the calculator" }).click();
  const field = page.locator("forge-console input#cmd");
  await expect(field).toBeFocused();
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  const levels = page.locator("forge-console .levels li");
  for (const [i, { line, gives }] of CALCULATOR_TRY.entries()) {
    await field.fill(line);
    await page.keyboard.press("Enter");
    await expect(levels).toHaveCount(i + 1);
    await expect(levels.last().getByRole("button")).toHaveAccessibleName(`Level 1: ${gives}`);
  }
  // The console is tall enough for the first levels.
  for (const i of [-1, -2, -3]) await expect(levels.nth(i)).toBeInViewport({ ratio: 1 });
  await expect(page.locator("forge-topbar")).toContainText(/9\s*on/);
  await levels.first().getByRole("button").click();
  await audit(page, "the calculator with a chosen level");
});

test("the lines of the calculator page give what the page says", async ({ page }) => {
  await page.goto("/calculator/");
  const lines = await page.locator(".lines dt").evaluateAll((all) =>
    all.map((dt) => ({
      line: dt.textContent.trim(),
      gives: dt.nextElementSibling?.querySelector("code")?.textContent ?? "",
      stores: dt.nextElementSibling?.textContent.startsWith("stores") ?? false,
    })),
  );
  expect(lines.length).toBeGreaterThan(8);
  await openApp(page);
  await page.getByRole("button", { name: "Open the calculator" }).click();
  const field = page.locator("forge-console input#cmd");
  await expect(page.locator("forge-console [role=log]")).toContainText("Console ready");
  const levels = page.locator("forge-console .levels li");
  let depth = 0;
  for (const { line, gives, stores } of lines) {
    await field.fill(line);
    await page.keyboard.press("Enter");
    await expect(page.locator("forge-console [role=log]")).toContainText(line);
    if (stores) continue;
    depth += 1;
    await expect(levels).toHaveCount(depth);
    await expect(levels.last().getByRole("button")).toHaveAccessibleName(`Level 1: ${gives}`);
  }
});
