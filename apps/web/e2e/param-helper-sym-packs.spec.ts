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
import { audit } from "./audit";
import { cards, expect, openApp, test } from "./fixtures";

// The parameter helper of `ext{sym}` (MATH.md section 9, M6.3), on the limits of `calculus:definite-integral`. It runs in
// the project `packs`, against the build with the internal packs (the symbolic and calculus packs are internal).

const OP = "calculus:definite-integral";
// The integral of x from 0 to pi/2, as the pack writes it.
const RESULT = "1/2*(1/2*pi)^2";

const field = (page: Page, name: string) => page.locator(`forge-param-form textarea#p-${name}`);
const status = (page: Page, name: string) => page.locator(`forge-param-form #ext-status-${name}`);
const list = (page: Page) => page.locator("forge-param-form ul.combo-list");
const options = (page: Page) => list(page).locator("li[role=option]");
const output = (page: Page) => page.locator("forge-output pre.text");

async function calculusOn(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  await dialog.locator("button[data-switch=calculus]").click();
  const confirm = dialog.locator("button[data-confirm]");
  const on = dialog.locator("li[data-pack=calculus][data-status=on]");
  await expect(confirm.or(on)).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(on).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

/** The calculus pack on, then the pipeline of the link over `data` (the integrand `x`), with its last step selected. */
async function open(
  page: Page,
  params: Record<string, unknown>,
  before: unknown[] = [],
  data = "x",
) {
  const recipe = {
    forge: 1,
    steps: [...before, { kind: "op", op: OP, params }],
  } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(data) });
  if (!enc.ok) throw new Error(enc.error.message);
  await openApp(page);
  await calculusOn(page);
  await page.evaluate((h) => {
    location.hash = h;
  }, `#${enc.fragment}`);
  // the steps of a register are cards of their own, inside the register's
  const count = (steps: unknown[]): number =>
    steps.reduce<number>(
      (n, step) => n + 1 + count((step as { steps?: unknown[] }).steps ?? []),
      0,
    );
  await expect(cards(page)).toHaveCount(count(before) + 1);
  await cards(page).last().click();
  await expect(page.locator("forge-param-form .field[data-param=to]")).toBeVisible();
}

test.describe("the parameter helper of an algebraic expression", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a bad limit is shown where it is, and a good one runs", async ({ page }) => {
    await open(page, { to: "pi x" });
    await expect(status(page, "to")).toContainText("Check: Write * for a product, such as 2*x.");
    await expect(field(page, "to")).toHaveAttribute("aria-invalid", "true");
    await audit(page, "sym parameter with a failed check");
    await status(page, "to").getByRole("button", { name: "Show where" }).click();
    await expect(field(page, "to")).toBeFocused();
    const selected = await field(page, "to").evaluate((el) => {
      const area = el as HTMLTextAreaElement;
      return [area.selectionStart, area.selectionEnd];
    });
    expect(selected).toEqual([3, 4]);

    await field(page, "to").fill("pi/2");
    await expect(status(page, "to")).toHaveText("Valid.");
    await expect(field(page, "to")).toHaveAttribute("aria-invalid", "false");
    await expect(output(page)).toHaveText(RESULT);
    await audit(page, "sym parameter with a passed check");
  });

  test("the worker's parser finds what the page's check passes", async ({ page }) => {
    await open(page, { to: "1" });
    await expect(output(page)).toHaveText("1/2");
    // two arguments for sin are good syntax and no expression
    await field(page, "to").fill("sin(1, 2)");
    await expect(status(page, "to")).toContainText("Check: sin takes exactly one argument, got 2.");
  });

  test("a function is completed with Ctrl+Space, arrows and Enter", async ({ page }) => {
    await open(page, {});
    await field(page, "to").fill("");
    await field(page, "to").press("Control+Space");
    await expect(list(page)).toBeVisible();
    await expect(field(page, "to")).toHaveAttribute("aria-expanded", "true");
    await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
    await audit(page, "sym completion list");
    await page.keyboard.press("ArrowDown");
    await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(field(page, "to")).toHaveValue("abs(");
    await expect(list(page)).toHaveCount(0);

    // while typing, a list opens from two letters on
    await field(page, "to").fill("");
    await field(page, "to").pressSequentially("sq");
    await expect(options(page)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(field(page, "to")).toHaveValue("sqrt(");
  });

  test("a single letter opens no list, and Enter only adds a line break", async ({ page }) => {
    await open(page, {});
    await field(page, "to").fill("");
    await field(page, "to").pressSequentially("x");
    await expect(list(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(field(page, "to")).toHaveValue("x\n");
  });

  test("a register that supplies the limit turns the check off", async ({ page }) => {
    const toTwo = { kind: "op", op: "text:replace", params: { find: "x", replacement: "2" } };
    await open(page, { to: { ref: "top" } }, [{ kind: "register", name: "top", steps: [toTwo] }]);
    await expect(page.locator("forge-param-form .field[data-param=to]")).toContainText(
      "Supplied by register top.",
    );
    await expect(field(page, "to")).toHaveCount(0);
    await expect(status(page, "to")).toHaveCount(0);
    // from 0 to the register's "2"
    await expect(output(page)).toHaveText("2");
    await audit(page, "sym parameter from a register");
  });

  test("the raw input, stored in a register, is picked as a limit", async ({ page }) => {
    // The register takes the input "2" as it is, in bytes; the next step leaves the integrand.
    const toX = { kind: "op", op: "text:replace", params: { find: "2", replacement: "x" } };
    await open(page, {}, [{ kind: "register", name: "top", steps: [] }, toX], "2");
    await expect(output(page)).toHaveText("1/2");

    await page.getByRole("button", { name: "Use a register for to" }).click();
    const pick = page.locator("forge-param-form .field[data-param=to] select");
    await pick.selectOption("top");
    await expect(pick).toHaveValue("top");
    await expect(field(page, "to")).toHaveCount(0);
    await expect(output(page)).toHaveText("2");
    await audit(page, "sym parameter from the raw input");
  });
});
