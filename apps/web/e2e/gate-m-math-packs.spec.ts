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
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { audit } from "./audit";
import {
  addOpByKeyboard,
  cards,
  expect,
  expectOutput,
  input,
  openApp,
  outputText,
  tabTo,
  test as base,
} from "./fixtures";

// Gate M6 (MATH.md section 12, the M6 table), against the build with the internal packs under the production headers
// (the project `packs`). It proves the maths UI together; the pieces have specs of their own (options, matrix view, sym
// view, parameter helpers). The pipelines of the gate:
//
//   A  input a matrix; register `value` with no steps (the raw input); calc:inverse; calc:multiply, b from the register;
//      calc:show-matrix. The grid viewer shows the identity.
//   B  input `x`; calculus:definite-integral with a typed limit, a function completed from the list; algebra:show. The
//      expression viewer shows the picture and the canonical text.
//   C  math.angle and math.mode, set in the Math control, change the result of pipelines that pass through the above.

// det [[1,2],[3,4]] = 1*4 - 2*3 = -2, so the inverse is 1/-2 * [[4,-2],[-3,1]]. inverse * matrix = identity.
const MATRIX = "[[1, 2], [3, 4]]";
const INVERSE = "[[-2, 1], [3/2, -1/2]]";
const IDENTITY = ["1", "0", "0", "1"];
// The integral of x from 0 to ln(3) is F(ln 3) - F(0) with F = x^2/2; no rule rewrites ln(3), so it stays 1/2*ln(3)^2.
const INTEGRAL = "1/2*ln(3)^2";

// ---- guards -----------------------------------------------------------------------------------------------------
// The shared fixture (fixtures.ts) already fails on console errors and warnings, page errors, failed requests and
// `securitypolicyviolation` events of `page`, and openApp checks cross-origin isolation. This adds, for the whole
// context (so also for pages of a fresh profile): every console message of any level, workers' included, uncaught
// errors, a dialog (an `alert` of hostile text), CSP violations, and any request to another origin.

async function watch(context: BrowserContext, seen: string[], origin: string): Promise<void> {
  context.on("console", (m) => seen.push(`console.${m.type()}: ${m.text()}`));
  context.on("weberror", (e) => seen.push(`error: ${e.error().message}`));
  context.on("dialog", (d) => {
    seen.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  context.on("request", (r) => {
    const url = new URL(r.url());
    if (/^(https?|wss?):$/.test(url.protocol) && url.origin !== origin) {
      seen.push(`request to another origin: ${r.url()}`);
    }
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(`securitypolicyviolation: ${e.violatedDirective} ${e.blockedURI}`);
    });
  });
}

const test = base.extend<{ seen: string[] }>({
  seen: [
    async ({ context, baseURL }, use) => {
      const seen: string[] = [];
      await watch(context, seen, new URL(baseURL as string).origin);
      await use(seen);
      expect(seen, "console messages, errors, dialogs, CSP or foreign requests").toEqual([]);
    },
    { auto: true },
  ],
});

// ---- helpers ----------------------------------------------------------------------------------------------------

type Step = Record<string, unknown>;
const op = (name: string, params?: Record<string, unknown>): Step => ({
  kind: "op",
  op: name,
  ...(params === undefined ? {} : { params }),
});
const register = (name: string): Step => ({ kind: "register", name, steps: [] });

const output = (page: Page): Locator => page.locator("forge-output");
const cells = (page: Page): Locator => output(page).locator("table td:not(thead td)");
const summary = (page: Page): Locator => output(page).locator(".summary");
const region = (page: Page): Locator => output(page).getByRole("region", { name: "Matrix cells" });
const picture = (page: Page): Locator =>
  output(page).getByRole("group", { name: "Picture of the expression" });
const asText = (page: Page): Locator =>
  output(page).getByRole("group", { name: "Expression as text" });
const errorPanel = (page: Page): Locator => output(page).locator(".error-panel");
const notice = (page: Page): Locator => page.locator("forge-statusbar .opts");
const paramForm = (page: Page, step: number): Locator =>
  page.locator(`forge-param-form[path="/steps/${step}"]`);

async function fragmentFor(steps: Step[], text: string): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

/** Opens a share link of the steps over `text` in the running app. */
async function openLink(page: Page, steps: Step[], text: string): Promise<void> {
  const hash = await fragmentFor(steps, text);
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
}

/** Turns packs on in the Packs dialog, by pointer. */
async function packsOn(page: Page, ids: readonly string[]): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  for (const id of ids) {
    const row = dialog.locator(`li[data-pack=${id}]`);
    if ((await row.getAttribute("data-status")) !== "on") {
      await dialog.locator(`button[data-switch=${id}]`).click();
      const confirm = dialog.locator("button[data-confirm]");
      await expect(confirm.or(dialog.locator(`li[data-pack=${id}][data-status=on]`))).toBeVisible();
      if (await confirm.isVisible()) await confirm.click();
    }
    await expect(row).toHaveAttribute("data-status", "on");
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

/** Turns one pack on, with the keyboard alone. */
async function packOnByKeyboard(page: Page, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.locator("forge-packs-dialog");
  await expect(dialog.locator(`li[data-pack=${id}]`)).toBeVisible();
  await tabTo(page, dialog.locator(`button[data-switch=${id}]`), false, 200);
  await page.keyboard.press("Enter");
  const confirm = dialog.locator("button[data-confirm]");
  const on = dialog.locator(`li[data-pack=${id}][data-status=on]`);
  await expect(confirm.or(on)).toBeVisible();
  if (await confirm.isVisible()) {
    await tabTo(page, confirm, false, 200);
    await page.keyboard.press("Enter");
  }
  await expect(on).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

/** Counts every pointer, mouse and wheel event, and every click that no key made (gate-t4-packs.spec.ts). */
async function guardMouse(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __mouse: string[] };
    w.__mouse = [];
    for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "dblclick", "wheel"]) {
      document.addEventListener(type, (e) => w.__mouse.push(e.type), true);
    }
    document.addEventListener(
      "click",
      (e) => {
        if ((e as MouseEvent).detail > 0) w.__mouse.push("click");
      },
      true,
    );
  });
}

const expectNoMouse = async (page: Page): Promise<void> => {
  expect(await page.evaluate(() => (window as unknown as { __mouse: string[] }).__mouse)).toEqual(
    [],
  );
};

async function expectIdentity(page: Page): Promise<void> {
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
  await expect(summary(page)).toHaveText("2 by 2 matrix, exact.");
  await expect(cells(page)).toHaveText(IDENTITY);
}

async function expectIntegral(page: Page): Promise<void> {
  await expect(asText(page)).toHaveText(INTEGRAL);
  await expect(picture(page).locator("pre")).toContainText("ln(3)");
  // the fraction 1/2 is drawn with a bar
  await expect(picture(page).locator("pre")).toContainText("───");
}

const A_STEPS: Step[] = [
  register("value"),
  op("calc:inverse"),
  op("calc:multiply", { b: { ref: "value" } }),
  op("calc:show-matrix"),
];
const B_STEPS: Step[] = [op("calculus:definite-integral", { to: "ln(3)" }), op("algebra:show")];

test.describe("Gate M6: maths together", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("A by keyboard alone: the matrix times its inverse is the identity grid", async ({
    page,
  }) => {
    await guardMouse(page);
    await openApp(page);
    await packOnByKeyboard(page, "math");
    await page.keyboard.press("Alt+3");
    await expect(input(page)).toBeFocused();
    await page.keyboard.insertText(MATRIX);

    // a register with no steps, which holds the raw input
    await page.getByRole("button", { name: "Add block" }).focus();
    await page.keyboard.press("Enter");
    const item = page.getByRole("menuitem", { name: /Register/ });
    await expect(item).toBeVisible();
    for (let i = 0; i < 10 && !(await item.evaluate((el) => el.matches(":focus"))); i++) {
      await page.keyboard.press("ArrowDown");
    }
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(cards(page)).toHaveCount(1);

    await addOpByKeyboard(page, "calc:inverse");
    await expectOutput(page, INVERSE);
    await addOpByKeyboard(page, "calc:multiply");
    await paramForm(page, 2).getByRole("button", { name: "Use a register for b" }).focus();
    await page.keyboard.press("Enter");
    await expect(paramForm(page, 2)).toContainText("Supplied by register value.");
    await addOpByKeyboard(page, "calc:show-matrix");
    await expectIdentity(page);

    // the grid's scroll region is reached with Tab from the output pane
    await page.keyboard.press("Alt+4");
    await tabTo(page, region(page));
    await expect(region(page)).toBeFocused();
    expect(await region(page).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await expectNoMouse(page);
  });

  test("A with b typed: a ragged matrix is shown at the field, the right one gives the grid", async ({
    page,
  }) => {
    await openApp(page);
    await packsOn(page, ["math"]);
    // a link needs a value for b, so it starts as the identity matrix: the grid is the inverse
    const identity = "[[1, 0], [0, 1]]";
    await openLink(
      page,
      [
        register("value"),
        op("calc:inverse"),
        op("calc:multiply", { b: identity }),
        op("calc:show-matrix"),
      ],
      MATRIX,
    );
    await expect(cells(page)).toHaveText(["-2", "1", "3/2", "-1/2"]);
    const field = paramForm(page, 2).locator("textarea.ext");
    const status = paramForm(page, 2).locator(".ext-status");

    await field.fill("[[1, 2], [3]]");
    await expect(status).toContainText("Check: Give this row 2 numbers");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await paramForm(page, 2).getByRole("button", { name: "Show where" }).click();
    // offset 9 is the "[" that opens the short second row
    expect(
      await field.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
    ).toEqual([9, 10]);

    await field.fill(MATRIX);
    await expect(status).toContainText("Valid.");
    await expect(field).toHaveAttribute("aria-invalid", "false");
    await expectIdentity(page);
  });

  test("B by keyboard: a completed function in a typed limit, and the expression viewer", async ({
    page,
  }) => {
    await openApp(page);
    await packOnByKeyboard(page, "calculus");
    await page.keyboard.press("Alt+3");
    await expect(input(page)).toBeFocused();
    await page.keyboard.insertText("x");
    await addOpByKeyboard(page, "calculus:definite-integral");

    const field = paramForm(page, 0).locator("textarea#p-to");
    await cards(page).first().focus();
    await tabTo(page, field);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Control+Space");
    const options = page.locator("forge-param-form ul.combo-list li[role=option]");
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    // the functions are listed in the order sqrt, abs, exp, ln
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
    await expect(options.nth(3)).toHaveAttribute("aria-selected", "true");
    await expect(options.nth(3)).toContainText("natural logarithm");
    await page.keyboard.press("Enter");
    await expect(field).toHaveValue("ln(");
    await page.keyboard.type("3)");
    await expect(paramForm(page, 0).locator("#ext-status-to")).toHaveText("Valid.");

    await addOpByKeyboard(page, "algebra:show");
    await expectIntegral(page);
  });
});
