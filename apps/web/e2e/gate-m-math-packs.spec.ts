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

/** The pipeline's document as the JSON tab of View FL shows it: its steps and its options. */
async function pipelineJson(page: Page): Promise<{ steps: unknown[]; options: unknown }> {
  await page.getByRole("button", { name: "View FL" }).click();
  const dialog = page.locator("forge-fl-dialog");
  await dialog.getByRole("tab", { name: "JSON" }).click();
  const code = dialog.locator("pre.code");
  await expect(code).toContainText('"steps"');
  // `hash` is left out: it is the pin of the word's version, which a share link and an export add to each op
  const { steps, options } = JSON.parse(await code.innerText(), (key, value: unknown) =>
    key === "hash" ? undefined : value,
  ) as { steps: unknown[]; options?: unknown };
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-fl-dialog dialog[open]")).toHaveCount(0);
  return { steps, options };
}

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
const MATHS_PACKS = [
  "math",
  "qty",
  "symbolic",
  "calculus",
  "solving",
  "statistics",
  "finance",
  "numtheory",
  "fields",
  "constants",
  "eqlib",
  "linalg",
  "dimensions",
  "chemistry",
];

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
    const item = page.getByRole("menuitem", { name: /Variable/ });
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
    await paramForm(page, 2).getByRole("button", { name: "Use a variable for b" }).focus();
    await page.keyboard.press("Enter");
    await expect(paramForm(page, 2)).toContainText("Supplied by variable value.");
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
    // the field keeps the focus while the button is down, so that nothing moves before it is up
    await paramForm(page, 2).getByRole("button", { name: "Show where" }).hover();
    await page.mouse.down();
    await expect(field).toBeFocused();
    await page.mouse.up();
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

  test("C: the angle unit and the mode change what runs, and the status bar names them", async ({
    page,
  }) => {
    await openApp(page);
    await packsOn(page, ["calculus"]);
    const math = page.locator("forge-recipe button[data-options=math]");
    const strip = page.locator("forge-pipeline-options[data-pack=math]");

    // exp(-x^2) has no elementary antiderivative: refused in exact mode. From 0 to 1 it is sqrt(pi)/2 * erf(1),
    // 0.7468241328124270...; the last digits of the double are not asserted.
    await openLink(page, [op("calculus:definite-integral"), op("algebra:show")], "exp(-x^2)");
    await expect(errorPanel(page)).toContainText("E_RANGE");
    await expect(notice(page)).toHaveCount(0);
    await math.click();
    await strip.getByRole("combobox", { name: "Exact or approximate" }).selectOption("approx");
    await expect(asText(page)).toHaveText(/^0\.7468241328124\d*$/);
    await expect(picture(page).locator("pre")).toContainText("0.7468241328124");
    await expect(notice(page)).toHaveText("Pipeline options: Exact or approximate: approx");

    // 2 at an angle of 90, typed into the ext{cplx} field: 90 radians has no exact cosine, 90 degrees gives 2i
    await openLink(page, [op("calc:rect", { theta: "0" })], "2");
    await expectOutput(page, "2");
    await expect(notice(page)).toHaveCount(0);
    const theta = paramForm(page, 0).locator("textarea.ext");
    await theta.fill("90");
    await expect(errorPanel(page)).toContainText("E_RANGE");
    if (!(await strip.isVisible())) await math.click();
    await strip.getByRole("combobox", { name: "Angle unit" }).selectOption("deg");
    await expectOutput(page, "2i");
    await expect(notice(page)).toHaveText("Pipeline options: Angle unit: deg");
  });

  test("a register, a typed parameter and two options survive a share link and a text export", async ({
    page,
    browser,
    baseURL,
    seen,
  }) => {
    // z = 3+4i from a register of the raw input, added to the input: 6+8i, of modulus 10 and argument atan(4/3),
    // which is 53.1301023541559787... degrees (0.927 in radians, and E_RANGE in exact mode)
    const data = "3+4i";
    const result = /^10\s+53\.1301023541559\d*$/;
    const options = { "math.angle": "deg", "math.mode": "approx" };
    await openApp(page);
    await packsOn(page, ["math"]);
    await openLink(
      page,
      [register("z"), op("calc:complex", { b: { ref: "z" } }), op("calc:polar")],
      data,
    );
    await expect(errorPanel(page)).toContainText("E_RANGE");
    await page.locator("forge-recipe button[data-options=math]").click();
    const strip = page.locator("forge-pipeline-options[data-pack=math]");
    await strip.getByRole("combobox", { name: "Angle unit" }).selectOption("deg");
    await strip.getByRole("combobox", { name: "Exact or approximate" }).selectOption("approx");
    await expect(outputText(page)).toHaveText(result);
    const text = await outputText(page).innerText();
    const original = await pipelineJson(page);
    expect(original.options).toEqual(options);
    expect(original.steps).toHaveLength(3);

    await page.getByRole("button", { name: "Share", exact: true }).click();
    const share = page.locator("forge-share-dialog");
    await share.getByRole("checkbox", { name: /Include the input/ }).check();
    await expect(share.locator("textarea.link")).toHaveValue(/&i=/);
    const link = await share.locator("textarea.link").inputValue();
    await page.keyboard.press("Escape");

    // a fresh profile: the pack is off, so the link goes through the offer
    const fresh = await browser.newContext({ baseURL: baseURL as string });
    await watch(fresh, seen, new URL(baseURL as string).origin);
    const other = await fresh.newPage();
    await other.goto(link);
    const offer = other.locator("forge-pack-offer-dialog");
    await expect(offer).toContainText('the options "Angle unit" and "Exact or approximate"');
    await expect(cards(other)).toHaveCount(0);
    await offer.getByRole("button", { name: "Turn on and open" }).click();
    await expect(cards(other)).toHaveCount(3);
    await expectOutput(other, text);
    expect(await pipelineJson(other)).toEqual(original);
    await fresh.close();

    // the text form: saved, exported as JSON, and imported in another fresh profile
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.locator("#save-name").fill("gate");
    await page.getByRole("button", { name: "Save", exact: true }).last().click();
    await expect(page.locator("#save-name")).toHaveCount(0);
    await page.getByRole("button", { name: "Open", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export gate as JSON" }).click();
    const exported = await readFile(await (await download).path(), "utf8");

    const second = await browser.newContext({ baseURL: baseURL as string });
    await watch(second, seen, new URL(baseURL as string).origin);
    const imported = await second.newPage();
    await openApp(imported);
    await packsOn(imported, ["math"]);
    await input(imported).fill(data);
    await imported.getByRole("button", { name: "Open", exact: true }).click();
    await imported.locator("forge-open-dialog input[type=file]").setInputFiles({
      name: "gate.json",
      mimeType: "application/json",
      buffer: Buffer.from(exported),
    });
    await expect(imported.locator("forge-open-dialog")).toContainText("Imported gate.");
    await imported.getByRole("button", { name: "Open gate" }).click();
    // an input was typed, so the dialog asks before replacing it
    await imported.getByRole("button", { name: "Discard and open" }).click();
    await expect(cards(imported)).toHaveCount(3);
    await expectOutput(imported, text);
    expect(await pipelineJson(imported)).toEqual(original);
    await second.close();
  });

  test("the twelve maths packs on at once: one operation of each gives its known result", async ({
    page,
  }) => {
    await openApp(page);
    await packsOn(page, MATHS_PACKS);
    const runs: [Step, string, string | RegExp][] = [
      // math: gcd(6, 4) = 2
      [op("calc:fraction"), "6/4", "3/2"],
      // qty: a mile is 5280 ft
      [op("quantity:convert", { to: "mi" }), "5280[ft]", "1[mi]"],
      // symbolic
      [op("algebra:simplify"), "x+x", "2*x"],
      // calculus: the power rule
      [op("calculus:derivative"), "x^3", "3*x^2"],
      // solving: (7 - 3) / 2
      [op("solving:isolate"), "2*x+3=7", "x = 2"],
      // statistics: (1 + 2 + 4) / 3
      [op("statistics:mean"), "1 2 4", "7/3"],
      // finance: -1000 / 1.1^2 = -826.446...
      [op("finance:present-value", { rate: "0.1", nper: "2", places: "2" }), "1000", "-826.45"],
      // numtheory: 97 has no divisor up to its square root
      [op("numtheory:primality"), "97", "prime"],
      // fields: in GF(7), 5 * 3 = 15 = 1, so 3/5 = 3 * 3 = 9 = 2
      [op("fields:gfp"), "3 / 5", "2"],
      // constants: the speed of light, exact by the definition of the metre
      [op("constants:describe"), "c0", /value: 299792458\[m\/s\]/],
      // eqlib: v = v0 + a*t solved for a
      [op("eqlib:solve", { var: "a" }), "kin-velocity", /a = t\^-1\*\(v-v0\)\s+if t != 0/],
      // linalg: the second row is twice the first
      [op("linalg:rank"), "[[1, 2], [2, 4]]", "1"],
      // dimensions: an energy is a force times a length
      [
        op("dimensions:check", { letters: "E [J], F [N], d [m]" }),
        "E = F*d",
        "consistent: both sides are kg*m^2/s^2",
      ],
      // chemistry: 3 C, 8 H and 10 O on each side
      [op("chemistry:balance"), "C3H8 + O2 -> CO2 + H2O", "C3H8 + 5 O2 -> 3 CO2 + 4 H2O"],
    ];
    expect(runs).toHaveLength(MATHS_PACKS.length);
    for (const [step, data, expected] of runs) {
      await openLink(page, [step], data);
      await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
      await expect(outputText(page)).toHaveText(expected);
    }
  });

  test("counts, an F test, least squares, a Fourier transform and hours and minutes give their known results", async ({
    page,
  }) => {
    await openApp(page);
    await packsOn(page, ["statistics", "linalg", "qty"]);
    const runs: [Step, string, string][] = [
      // 45 and 30 minutes carry an hour; 0.504 of a degree is 30' 14.4"
      [op("hms:arith", { b: "1:30" }), "7:45", "9:15:00"],
      [op("hms:from-decimal", { style: "degrees" }), "12.504", `12° 30' 14.4"`],
      // the hands of 5 cards of 52
      [op("statistics:combinations", { chosen: 5 }), "52", "2598960"],
      [op("statistics:factorial"), "20", "2432902008176640000"],
      [op("statistics:f-distribution", { what: "sf", df1: "3", df2: "10" }), "0", "1"],
      // the normal equations 3a + 6b = 5, 6a + 14b = 11
      [op("linalg:least-squares", { b: "[1 2 2]" }), "[[1, 1], [1, 2], [1, 3]]", "[2/3 1/2]"],
      [op("linalg:singular-values"), "[[2.0, 0], [0, -3]]", "3.0\n2.0"],
      [op("linalg:condition-number"), "[[1, 2], [3, 4]]", "21"],
      [op("linalg:fourier"), "[0 1 0 -1]", "[0 -2i 0 2i]"],
    ];
    for (const [step, data, expected] of runs) {
      await openLink(page, [step], data);
      await expect(page.locator("forge-output .pill.stale")).toHaveCount(0);
      await expect(outputText(page)).toHaveText(expected);
    }
  });

  test("hostile links end in a shown error, make no element, and leave the app usable", async ({
    page,
  }) => {
    const markup = "<img id=pwn src=x onerror=alert(1)>";
    await openApp(page);
    await packsOn(page, ["calculus"]);
    const attempts: [Step[], string, string][] = [
      // the exponent of a power of a sum is at most 64 (MATH.md section 10)
      [[op("algebra:expand")], "(x+1)^500", "E_LIMIT_VALUE"],
      // markup is no expression, matrix or number
      [[op("algebra:show")], markup, "E_COERCE"],
      [[op("calc:show-matrix")], `[[1, ${markup}]]`, "E_COERCE"],
      [[op("calc:multiply", { b: markup })], "[[1]]", "E_COERCE"],
      [[op("calculus:definite-integral", { to: markup })], "x", "E_COERCE"],
    ];
    for (const [steps, data, code] of attempts) {
      await openLink(page, steps, data);
      await expect(errorPanel(page)).toContainText(code);
      // selectors pierce the open shadow roots
      await expect(page.locator("#pwn, [onerror]")).toHaveCount(0);
      await openLink(page, [op("algebra:simplify")], "x+x");
      await expectOutput(page, "2*x");
    }
  });

  test("what a share link may do by itself: run when Auto-run is on, never turn on a pack", async ({
    page,
  }) => {
    await openApp(page);
    // the start-up run of the empty pipeline gives an empty output: wait for it, so that it cannot arrive later
    await expect(outputText(page)).toHaveText("");
    // the math pack is off: the link is held, nothing is loaded or run, and Cancel leaves it so
    await openLink(page, [op("calc:fraction")], "6/4");
    const offer = page.locator("forge-pack-offer-dialog");
    await expect(offer.getByRole("button", { name: "Turn on and open" })).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await offer.getByRole("button", { name: "Cancel" }).click();
    await expect(offer.locator("dialog[open]")).toHaveCount(0);
    await expect(cards(page)).toHaveCount(0);
    await expect(input(page)).toHaveValue("");
    await expect(outputText(page)).toHaveText("");

    await packsOn(page, ["math"]);
    // Auto-run is on by default: a link runs without a further step (in the bake Worker, as untrusted)
    await openLink(page, [op("calc:fraction")], "10/4");
    await expectOutput(page, "5/2");
    // with Auto-run off a link is loaded and waits for Run
    await page.getByRole("checkbox", { name: "Auto-run" }).uncheck();
    await openLink(page, [op("calc:inverse")], MATRIX);
    await expect(cards(page)).toHaveAttribute("aria-label", /inverse/);
    // the output is still the last run's, marked out of date: the link's pipeline has not run
    await expect(page.locator("forge-output .pill.stale")).toHaveCount(1);
    await expect(outputText(page)).toHaveText("5/2");
    await expect(page.locator("forge-bake-controls")).toContainText("(out of date)");
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await expectOutput(page, INVERSE);
  });
});

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

test.describe("Gate M6: axe and the narrow layout", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  for (const [label, id] of THEMES) {
    test(`axe on the pipelines A and B, ${label} theme`, async ({ page }) => {
      await openApp(page);
      await packsOn(page, ["calculus"]);
      await setTheme(page, label, id);
      await openLink(page, A_STEPS, MATRIX);
      await expectIdentity(page);
      await region(page).focus();
      await audit(page, `gate m6 A ${id}`);
      await openLink(page, B_STEPS, "x");
      await expectIntegral(page);
      await audit(page, `gate m6 B ${id}`);
    });
  }

  test("A and B at 375 px have no horizontal overflow", async ({ page }) => {
    await openApp(page);
    await packsOn(page, ["calculus"]);
    for (const [steps, data, shown] of [
      [A_STEPS, MATRIX, expectIdentity],
      [B_STEPS, "x", expectIntegral],
    ] as const) {
      await page.setViewportSize({ width: 1400, height: 900 });
      await openLink(page, steps, data);
      await shown(page);
      await page.setViewportSize({ width: 375, height: 740 });
      for (const pane of ["Pipeline", "Output"]) {
        await page.getByRole("tab", { name: pane, exact: true }).click();
        if (pane === "Output") await shown(page);
        else await expect(cards(page)).toHaveCount(steps.length);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `${pane} of ${data}`,
        ).toBeLessThanOrEqual(375);
      }
      const view = data === "x" ? picture(page) : region(page);
      const box = (await view.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      await audit(page, `gate m6 compact ${data}`);
    }
  });
});
