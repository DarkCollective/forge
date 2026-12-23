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
import { cards, expect, expectOutput, input, openApp, tabTo, test } from "./fixtures";

// The pipeline options control (MATH.md section 9, "Options in the UI"; UI.md section 1.7). It runs in the project
// `packs`, against the build with the math pack. `calc:polar` reads the angle unit and the mode.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const RAD = "1\n3.141592653589793";
const DEG = "1\n180";

async function hashOf(
  op: string,
  options: Record<string, string | boolean> | undefined,
  text: string,
): Promise<string> {
  const recipe = {
    forge: 1,
    ...(options === undefined ? {} : { options }),
    steps: [{ kind: "op", op }],
  } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

const strip = (page: Page) => page.locator("forge-pipeline-options[data-pack=math]");
const mathButton = (page: Page) => page.locator("forge-recipe button[data-options=math]");
const angle = (page: Page) => strip(page).getByRole("combobox", { name: "Angle unit" });
const mode = (page: Page) => strip(page).getByRole("combobox", { name: "Exact or approximate" });
const complex = (page: Page) => strip(page).getByRole("checkbox", { name: "Complex results" });
const notice = (page: Page) => page.locator("forge-statusbar .opts");
const banner = (page: Page) => page.locator("forge-pack-banner");

async function setPack(page: Page, id: string, on: boolean): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  await dialog.locator(`button[data-switch=${id}]`).click();
  const confirm = dialog.locator("button[data-confirm]");
  const row = dialog.locator(`li[data-pack=${id}]`);
  await expect(
    confirm.or(dialog.locator(`li[data-pack=${id}][data-status=${on ? "on" : "off"}]`)),
  ).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(row).toHaveAttribute("data-status", on ? "on" : "off");
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

/** Math on, then the pipeline of the link, run on `text`. */
async function openWithMath(
  page: Page,
  options?: Record<string, string | boolean>,
  text = "-1",
  op = "calc:polar",
): Promise<void> {
  await openApp(page);
  await setPack(page, "math", true);
  const hash = await hashOf(op, options, text);
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await expect(cards(page)).toHaveCount(1);
}

/** The pipeline as the JSON and the FL tabs of View FL show it. */
async function textForms(page: Page): Promise<{ options: unknown; fl: string }> {
  await page.getByRole("button", { name: "View FL" }).click();
  const dialog = page.locator("forge-fl-dialog");
  await dialog.getByRole("tab", { name: "FL" }).click();
  const fl = await dialog.locator("pre.code").innerText();
  await dialog.getByRole("tab", { name: "JSON" }).click();
  const json = JSON.parse(await dialog.locator("pre.code").innerText()) as { options?: unknown };
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-fl-dialog dialog[open]")).toHaveCount(0);
  return { options: json.options, fl };
}

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

test("the control is there only while a pack with options is on", async ({ page }) => {
  await openApp(page);
  await expect(page.locator("forge-recipe [data-options]")).toHaveCount(0);
  await expect(page.locator("forge-pipeline-options")).toHaveCount(0);
  await setPack(page, "math", true);
  await expect(mathButton(page)).toHaveText("Math");
  await expect(mathButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(strip(page)).toBeHidden();
  await mathButton(page).click();
  await expect(mathButton(page)).toHaveAttribute("aria-expanded", "true");
  await expect(angle(page)).toHaveValue("rad");
  await expect(mode(page)).toHaveValue("exact");
  await expect(complex(page)).toBeChecked();
  await expect(strip(page).getByRole("button", { name: "Reset" })).toHaveCount(0);
  await setPack(page, "math", false);
  await expect(page.locator("forge-recipe [data-options]")).toHaveCount(0);
  await expect(page.locator("forge-pipeline-options")).toHaveCount(0);
});

test("keyboard: the angle unit changes the output; undo, redo, Reset and the status bar", async ({
  page,
}) => {
  await openWithMath(page);
  await expectOutput(page, RAD);
  await expect(notice(page)).toHaveCount(0);

  await tabTo(page, mathButton(page), false, 120);
  await page.keyboard.press("Enter");
  await tabTo(page, angle(page));
  await page.keyboard.press("d");
  await expect(angle(page)).toHaveValue("deg");
  await expectOutput(page, DEG);
  await expect(notice(page)).toHaveText("Pipeline options: Angle unit: deg");
  await expect(mathButton(page)).toHaveAccessibleName("Math, 1 option changed");
  await expect(mathButton(page)).toContainText("1 changed");
  await expect(page.locator("forge-app [role=status]").getByText("Angle unit: deg")).toHaveCount(1);

  // Escape closes the strip and gives the focus back; the notice stays.
  await page.keyboard.press("Escape");
  await expect(strip(page)).toBeHidden();
  await expect(mathButton(page)).toBeFocused();
  await expect(notice(page)).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expectOutput(page, RAD);
  await expect(notice(page)).toHaveCount(0);
  await expect(mathButton(page)).toHaveAccessibleName("Math");
  await page.getByRole("button", { name: "Redo" }).click();
  await expectOutput(page, DEG);

  await mathButton(page).click();
  await expect(angle(page)).toHaveValue("deg");
  await complex(page).uncheck();
  await expect(mathButton(page)).toHaveAccessibleName("Math, 2 options changed");
  await expect(notice(page)).toContainText("Complex results: off");
  await strip(page).getByRole("button", { name: "Reset" }).click();
  await expectOutput(page, RAD);
  await expect(angle(page)).toHaveValue("rad");
  // The button is gone: the focus is on the first control of the strip.
  await expect(mode(page)).toBeFocused();
  await expect(complex(page)).toBeChecked();
  await expect(notice(page)).toHaveCount(0);
  // Reset is one step of the history.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(angle(page)).toHaveValue("deg");
  await expect(complex(page)).not.toBeChecked();
  // Undo by keyboard works from inside the strip too.
  await angle(page).focus();
  await page.keyboard.press("Control+z");
  await expect(complex(page)).toBeChecked();
});

test("an exact run is refused where approx answers", async ({ page }) => {
  await openWithMath(page, undefined, "3+4i");
  await expect(page.locator("forge-output")).toContainText("E_RANGE");
  await mathButton(page).click();
  await mode(page).selectOption("approx");
  await expectOutput(page, "5\n0.9272952180016122");
  await expect(notice(page)).toContainText("Exact or approximate: approx");
});

test("the share link keeps the options, in this profile and in a fresh one through the offer", async ({
  page,
  browser,
  baseURL,
}) => {
  await openWithMath(page);
  await mathButton(page).click();
  await angle(page).selectOption("deg");
  await mode(page).selectOption("approx");
  const want = { "math.angle": "deg", "math.mode": "approx" };
  const here = await textForms(page);
  expect(here.options).toEqual(want);
  expect(here.fl).toContain('\\ option "math.angle" "deg"');

  await page.getByRole("button", { name: "Share", exact: true }).click();
  const share = page.locator("forge-share-dialog");
  await share.getByRole("checkbox", { name: /Include the input/ }).check();
  await expect(share.locator("textarea.link")).toHaveValue(/&i=/);
  const link = await share.locator("textarea.link").inputValue();
  await page.keyboard.press("Escape");

  // The same profile: the pack is on.
  const problems: string[] = [];
  const watch = (p: Page) => {
    p.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") problems.push(m.text());
    });
    p.on("pageerror", (e) => problems.push(e.message));
  };
  const second = await page.context().newPage();
  watch(second);
  await second.goto(link);
  await expect(cards(second)).toHaveCount(1);
  await expectOutput(second, DEG);
  expect((await textForms(second)).options).toEqual(want);

  // A fresh profile: the pack is off, so the link goes through the offer, and keeps its options.
  const context = await browser.newContext({ baseURL: baseURL as string });
  const fresh = await context.newPage();
  watch(fresh);
  await fresh.goto(link);
  const offer = fresh.locator("forge-pack-offer-dialog");
  await expect(offer).toContainText('the options "Angle unit" and "Exact or approximate"');
  await offer.getByRole("button", { name: "Turn on and open" }).click();
  await expect(cards(fresh)).toHaveCount(1);
  await expectOutput(fresh, DEG);
  expect((await textForms(fresh)).options).toEqual(want);
  await context.close();
  expect(problems).toEqual([]);
});

test("saved, reopened, exported and cleared pipelines keep the options", async ({ page }) => {
  await openWithMath(page, { "math.angle": "deg" });
  await expectOutput(page, DEG);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#save-name").fill("angles");
  await page.getByRole("button", { name: "Save", exact: true }).last().click();
  await expect(page.locator("#save-name")).toHaveCount(0);

  // Clear removes the steps only.
  await page.locator("forge-recipe").getByRole("button", { name: "Clear" }).click();
  await expect(cards(page)).toHaveCount(0);
  await expect(notice(page)).toContainText("Angle unit: deg");

  await page.reload();
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.getByRole("button", { name: "Open angles" }).click();
  const discard = page.getByRole("button", { name: "Discard and open" });
  await expect(discard.or(cards(page).first())).toBeVisible();
  if (await discard.isVisible()) await discard.click();
  await expect(cards(page)).toHaveCount(1);
  expect((await textForms(page)).options).toEqual({ "math.angle": "deg" });

  await page.getByRole("button", { name: "Open", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export angles as JSON" }).click();
  const file = await (await download).createReadStream();
  let text = "";
  for await (const chunk of file) text += String(chunk);
  expect((JSON.parse(text) as { options: unknown }).options).toEqual({ "math.angle": "deg" });

  // Promote: the note says that the word does not keep the options, and the word is made.
  await page.getByRole("button", { name: "Promote angles to a word" }).click();
  await expect(page.locator("forge-open-dialog [data-options-note]")).toHaveText(
    "The word does not keep the pipeline's options (Angle unit: deg). It uses the options of the pipeline that runs it.",
  );
  await page.locator("#word-name").fill("angles");
  await page.locator("#word-doc").fill("The modulus and argument");
  await page.getByRole("button", { name: "Add word" }).click();
  await expect(page.locator("forge-open-dialog")).toContainText("Added the word user:angles.");
});

test("a pack turned off under its option: the reason is shown, with both ways out", async ({
  page,
}) => {
  await openApp(page);
  await setPack(page, "math", true);
  // The option is the pipeline's only use of the pack.
  await input(page).fill("Hi");
  const hash = await hashOf("hex:encode", { "math.angle": "deg" }, "Hi");
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
  await expectOutput(page, "4869");

  await setPack(page, "math", false);
  await expect(banner(page)).toContainText(
    'The option "Angle unit" needs the Math pack, which is off.',
  );
  await expect(notice(page)).toContainText("math.angle: deg");
  await expect(mathButton(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator("forge-output")).toContainText(/pack/i);

  await banner(page).getByRole("button", { name: 'Remove the option "Angle unit"' }).click();
  await expect(banner(page).locator(".banner")).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
  await expectOutput(page, "4869");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(banner(page)).toContainText("which is off.");
  await banner(page).getByRole("button", { name: "Turn on the Math pack" }).click();
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: /^Turn on/ })
    .click();
  await expect(banner(page).locator(".banner")).toHaveCount(0);
  await expect(mathButton(page)).toHaveAccessibleName("Math, 1 option changed");
});

test("axe passes with the strip open, in the three themes", async ({ page }) => {
  await openWithMath(page, { "math.angle": "deg" });
  await expectOutput(page, DEG);
  await mathButton(page).click();
  await expect(angle(page)).toBeVisible();
  for (const [label, id] of THEMES) {
    await setTheme(page, label, id);
    await audit(page, `${id} pipeline options`);
  }
});

test("at 375 px the strip and the notice cause no horizontal overflow", async ({ page }) => {
  await openWithMath(page, { "math.angle": "deg", "math.complex": false, "math.mode": "approx" });
  await page.setViewportSize({ width: 375, height: 740 });
  await mathButton(page).click();
  await expect(angle(page)).toBeVisible();
  await expect(notice(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeInViewport({ ratio: 1 });
  const overflow = await page.evaluate(() => {
    const deep = (root: Document | ShadowRoot): Element[] =>
      [...root.querySelectorAll("*")].flatMap((e) =>
        e.shadowRoot === null ? [e] : [e, ...deep(e.shadowRoot)],
      );
    const out = deep(document)
      .filter((e) => e.closest("[inert]") === null)
      .filter((e) => e.matches("forge-recipe button, forge-pipeline-options *, forge-statusbar *"))
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5)
      .map((e) => e.tagName);
    return { page: document.documentElement.scrollWidth, out };
  });
  expect(overflow.page).toBeLessThanOrEqual(375);
  expect(overflow.out).toEqual([]);
  await audit(page, "compact pipeline options");
});
