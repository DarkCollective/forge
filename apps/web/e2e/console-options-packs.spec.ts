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
import type { Page } from "@playwright/test";
import { cards, expect, openApp, test } from "./fixtures";

// The FL console runs with the current pipeline's options (MATH.md section 9, RECIPES.md E.6). It needs the build with
// the packs (`npm run build:internal`) and runs in the project `packs`.

async function hashOf(options?: Record<string, string>): Promise<string> {
  const recipe = {
    forge: 1,
    name: options === undefined ? "plain" : "degrees",
    ...(options === undefined ? {} : { options }),
    steps: [{ kind: "op", op: "algebra:approximate" }],
  } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode("1/2") });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const log = (page: Page) => page.locator("forge-console [role=log]");
const entries = (page: Page, text: string | RegExp) =>
  log(page).locator(".entry", { hasText: text });
const notices = (page: Page) => entries(page, "Options of the pipeline");

/** Types a line at the console and waits until it has run. */
async function run(page: Page, line: string): Promise<void> {
  const field = page.locator("forge-console input#cmd");
  await expect(field).not.toHaveAttribute("readonly");
  await field.fill(line);
  await field.press("Enter");
  await expect(field).not.toHaveAttribute("readonly");
}

/** Opens another pipeline's link in the same page, and waits until it is the current one. */
async function load(page: Page, options?: Record<string, string>): Promise<void> {
  const hash = await hashOf(options);
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await expect(page.getByRole("textbox", { name: "Pipeline name" })).toHaveValue(
    options === undefined ? "plain" : "degrees",
  );
}

/** Opens a link while the packs are off, turns them on from the offer, and opens the console. */
async function start(page: Page, options?: Record<string, string>): Promise<void> {
  await openApp(page, await hashOf(options));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: /^Turn on .*open$/ })
    .click();
  await expect(cards(page)).toHaveCount(1);
  await page.keyboard.press("Alt+5");
  await expect(log(page)).toContainText("Console ready.");
}

test("the console runs with the options of the current pipeline and says when they change", async ({
  page,
  internalBuild,
}) => {
  test.skip(!internalBuild, "needs the build with the packs");
  await start(page, { "math.angle": "deg" });

  // Degrees: the sine of the rational 30 is exactly one half.
  await run(page, 'rat"30" sin .');
  await expect(entries(page, /^\s*1\/2\s*$/)).toHaveCount(1);
  await expect(notices(page)).toHaveText(["Options of the pipeline: math.angle deg"]);

  // Said once only.
  await run(page, "41 1 + .");
  await expect(entries(page, /^\s*42\s*$/)).toHaveCount(1);
  await expect(notices(page)).toHaveCount(1);

  // Another pipeline without the option: the stack stays, the next line is in radians (no exact result).
  await run(page, "12345");
  await load(page);
  await run(page, 'rat"30" sin .');
  await expect(entries(page, "E_RANGE")).toHaveCount(1);
  await expect(notices(page)).toHaveText([
    "Options of the pipeline: math.angle deg",
    "Options of the pipeline: none (the defaults)",
  ]);
  await expect(page.locator("forge-console .stack")).toContainText("12345");

  // And back to degrees, in the same session.
  await load(page, { "math.angle": "deg" });
  await run(page, 'rat"30" sin .');
  await expect(entries(page, /^\s*1\/2\s*$/)).toHaveCount(2);
  await expect(notices(page)).toHaveCount(3);
  await expect(page.locator("forge-console .stack")).toContainText("12345");
});

test("a pipeline without options shows no entry and runs with the defaults", async ({
  page,
  internalBuild,
}) => {
  test.skip(!internalBuild, "needs the build with the packs");
  await start(page);
  await run(page, 'rat"30" sin .');
  await expect(entries(page, "E_RANGE")).toHaveCount(1);
  await expect(notices(page)).toHaveCount(0);
});
