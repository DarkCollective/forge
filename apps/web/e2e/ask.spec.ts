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
import type { Page } from "@playwright/test";
import { audit } from "./audit";
import { expect, openApp, test } from "./fixtures";

// Programs that ask for values (UI.md section 5.7): a form in the console, fields on a pipeline step.

const pane = (page: Page) => page.locator("forge-console");
const form = (page: Page) => page.locator("forge-ask form");
const command = (page: Page) => pane(page).locator("input#cmd");
const top = (page: Page) =>
  pane(page).getByRole("list", { name: "Levels, the top last" }).getByRole("listitem").last();

async function type(page: Page, line: string): Promise<void> {
  await expect(command(page)).not.toHaveAttribute("readonly");
  await command(page).fill(line);
  await command(page).press("Enter");
}

const TIP = `: tip ( any people:int=2 -- num )
  "The tip that each person pays." doc
  "Mine" category
  drop "Tip on a bill bill:num[0..] rate:num=15" ask:ask * 100 / people / ;`;

test("the console shows a form, asks again for a bad answer and goes on by keyboard", async ({
  page,
}) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  await type(page, "1000");
  await type(page, '"Tip on a bill bill:num[0..] rate:num=15 split-it:bool" ask drop * 100 /');
  await expect(form(page)).toBeVisible();
  await expect(command(page)).toBeHidden();
  await expect(form(page).getByRole("heading")).toHaveText("Tip on a bill");
  const bill = form(page).getByLabel("Bill", { exact: true });
  await expect(bill).toBeFocused();
  await expect(form(page).getByLabel("Rate")).toHaveValue("15");
  await expect(form(page).getByLabel("Split it")).not.toBeChecked();
  await audit(page, "console with the form of ask");

  await bill.fill("sixty");
  await bill.press("Enter");
  await expect(form(page).getByRole("alert")).toHaveText("write a number");
  await expect(bill).toBeFocused();
  await expect(bill).toHaveValue("sixty");
  await bill.fill("60");
  await bill.press("Enter");
  await expect(form(page)).toBeHidden();
  await expect(top(page)).toContainText("9.0");
  await expect(command(page)).toBeFocused();
  await expect(pane(page).getByRole("log")).toContainText("bill: 60");

  // Escape cancels and leaves the stack
  await type(page, 'drop drop "Really?" message');
  await expect(form(page).getByRole("button", { name: "Continue" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(form(page)).toBeHidden();
  await expect(top(page)).toContainText("9.0");
  await expect(pane(page).getByRole("log")).toContainText("Cancelled.");
});

test("a field can be left blank, and a label names a result", async ({ page }) => {
  await openApp(page);
  await page.keyboard.press("Alt+5");
  await type(page, '"Trip km:num litres?:num fuel?:choice{petrol|diesel}" ask');
  await expect(form(page).locator(".field").filter({ hasText: "Litres" })).toContainText(
    "Can be left blank",
  );
  await expect(form(page).getByLabel("Fuel")).toHaveValue("");
  await form(page).getByLabel("Km").fill("120");
  await form(page).getByLabel("Km").press("Enter");
  await expect(form(page)).toBeHidden();
  await expect(top(page)).toContainText("null");

  await type(page, 'drop null? drop 2 / "half the way" label');
  await expect(top(page)).toContainText("half the way: 60.0");
  await type(page, "dup 2 *");
  await expect(top(page)).toContainText("120.0");
  await expect(top(page)).not.toContainText("half");
});

test("a word that asks has fields on its pipeline step, which a link keeps", async ({ page }) => {
  await openApp(page);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("tab", { name: "My words" }).click();
  await page.getByRole("textbox", { name: "Source" }).fill(TIP);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.keyboard.press("Escape");

  await page.locator("forge-operations input#op-search").fill("tip");
  const option = page
    .locator("forge-operations .section:not([data-kind=suggested]) [role=option]")
    .filter({ hasText: /^\s*tip\s*user/ });
  await option.focus();
  await page.keyboard.press("Enter");
  const step = page.locator("forge-param-form");
  await expect(step.getByLabel("people", { exact: true })).toBeVisible();
  await expect(step).toContainText("The word asks for this.");
  const output = page.locator("forge-output");
  await step.getByLabel("bill", { exact: true }).fill("60");
  await expect(output).toContainText("4.5");
  await step.getByLabel("rate", { exact: true }).fill("20");
  await expect(output).toContainText(/\b6\b/);
  await expect(form(page)).toHaveCount(0);

  await expect.poll(() => page.url()).toContain("#");
  await page.waitForTimeout(1500); // the word and the settings are written after a short wait
  await page.reload();
  await expect(step.getByLabel("bill", { exact: true })).toHaveValue("60");
  await expect(output).toContainText(/\b6\b/);

  // the same word in the console asks
  await page.keyboard.press("Alt+5");
  await type(page, "0 1 tip");
  await form(page).getByLabel("Bill", { exact: true }).fill("10");
  await form(page).getByRole("button", { name: "OK" }).click();
  await expect(top(page)).toContainText("1.5");
});

test("the guide to programs gives what it says", async ({ page }) => {
  await page.goto("/calculator/programs/");
  const lines = await page.locator(".lines dt").evaluateAll((all) =>
    all.map((dt) => {
      const dd = dt.nextElementSibling as HTMLElement;
      const codes = [...dd.querySelectorAll("code")];
      return {
        line: dt.textContent.replace(/\s+/g, " ").trim(),
        said: dd.textContent,
        gives: codes.at(-1)?.textContent ?? "",
        answers: JSON.parse(dd.dataset["answers"] ?? "{}") as Record<string, string>,
      };
    }),
  );
  const word = (await page.locator("#tip-word").textContent()) ?? "";
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(lines.length).toBeGreaterThan(3);

  await openApp(page);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("tab", { name: "My words" }).click();
  await page.getByRole("textbox", { name: "Source" }).fill(word);
  await page.getByRole("button", { name: "Apply" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Alt+5");
  for (const { line, said, gives, answers } of lines) {
    await type(page, line);
    for (const [label, text] of Object.entries(answers)) {
      expect(said).toContain(text);
      await form(page).getByLabel(label, { exact: true }).fill(text);
    }
    await form(page).getByRole("button", { name: "OK" }).click();
    await expect(form(page)).toBeHidden();
    await expect(top(page).getByRole("button")).toHaveAccessibleName(`Level 1: ${gives}`);
  }
  await type(page, "0 tip");
  await form(page).getByLabel("Bill", { exact: true }).fill("80");
  await form(page).getByRole("button", { name: "OK" }).click();
  await expect(top(page)).toContainText("12.0");
});
