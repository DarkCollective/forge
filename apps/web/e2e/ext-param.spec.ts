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
// X3 (UI-TOOLKIT.md section 3): an ext parameter in the form. The production build has no packs, so the catalogue is
// served with one extra op whose parameter is `ext{x3-expr}`, a kind with no helper: the field is plain text, nothing is
// checked, and the text goes through the share link and back.
import type { Page } from "@playwright/test";
import { audit } from "./audit";
import { addOpByKeyboard, expect, openApp, test } from "./fixtures";

async function withExtOp(page: Page): Promise<void> {
  await page.route(/\/assets\/catalogue-[^/]*\.json/, async (route) => {
    const response = await route.fetch();
    const doc = (await response.json()) as { ops: Record<string, unknown>[] };
    const base = doc.ops.find((o) => o.qname === "base64:encode") as Record<string, unknown>;
    doc.ops.push({
      ...base,
      qname: "x3:extparam",
      name: "extparam",
      vocab: "x3",
      aliases: [],
      doc: "A test op with an ext parameter.",
      params: [{ name: "expr", type: "ext", kind: "x3-expr", required: false, index: 0 }],
    });
    doc.ops.sort((a, b) => ((a.qname as string) < (b.qname as string) ? -1 : 1));
    await route.fulfill({ response, json: doc });
  });
}

const field = (page: Page) => page.locator("forge-param-form textarea.ext");

/** Registers a helper with completion for the test kind, as a pack's page entry would, with or without its own words. */
async function registerHelper(page: Page, completeLabel?: string): Promise<void> {
  await page.evaluate((label) => {
    const Form = customElements.get("forge-param-form") as unknown as {
      registerHelperLoader(kind: string, load: () => Promise<unknown>): void;
    };
    Form.registerHelperLoader("x3-expr", () =>
      Promise.resolve({
        kind: "x3-expr",
        check: () => ({ ok: true }),
        complete: () => [{ label: "sqrt", insert: "sqrt(", detail: "function" }],
        ...(label === null ? {} : { completeLabel: label }),
      }),
    );
  }, completeLabel ?? null);
}

/** The ids of `aria-describedby` that name no element, or an element with no text. */
function emptyDescriptions(page: Page): Promise<string[]> {
  return field(page).evaluate((el) => {
    const root = el.getRootNode() as ShadowRoot;
    return (el.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter((id) => id !== "" && (root.getElementById(id)?.textContent ?? "").trim() === "");
  });
}

async function openWithHelper(page: Page, completeLabel?: string): Promise<void> {
  await withExtOp(page);
  await openApp(page);
  await addOpByKeyboard(page, "extparam");
  await page.keyboard.press("Alt+3");
  await expect(field(page)).toBeVisible();
  await registerHelper(page, completeLabel);
  // Typing asks for the helper, which then loads.
  await field(page).fill("1 + ");
  await expect(field(page)).toHaveAttribute("role", "combobox");
}

const form = (page: Page) => page.locator("forge-param-form");

/**
 * Holds the bake worker's script, so that no run can finish and there is no result until the returned function is
 * called. The client gives a worker 20 s to start, so release it well within that.
 */
async function holdRuns(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/worker-[^/]*\.js/, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test("a helper with its own words shows only the button that opens the completions", async ({
  page,
}) => {
  await openWithHelper(page, "Functions");
  const button = form(page).getByRole("button", { name: "Functions", exact: true });
  await expect(button).toBeVisible();
  await expect(form(page).locator(".ext-columns button")).toHaveCount(1);
  await expect(form(page).locator(".ext-columns")).toHaveText("Functions");
  await expect(form(page)).not.toContainText(/columns?|Count rows/i);
  expect(await emptyDescriptions(page)).not.toContain("ext-status-expr");
  expect(await emptyDescriptions(page)).not.toContain("ext-columns-expr");
  await expect(field(page)).not.toHaveAttribute("aria-describedby", /ext-columns/);
  await button.click();
  await expect(form(page).getByRole("option", { name: "sqrt, function" })).toBeVisible();
  await expect(page.locator("forge-app .live")).toHaveText("1 suggestions");
  await audit(page, "ext field with its own completion words");
  await page.keyboard.press("Enter");
  await expect(field(page)).toHaveValue("1 + sqrt(");
});

test("a helper without its own words completes columns, with the columns line and button", async ({
  page,
}) => {
  // The columns line says to run only while there is no result, so hold the first run back.
  const release = await holdRuns(page);
  await openWithHelper(page);
  const button = form(page).getByRole("button", { name: "Columns", exact: true });
  const line = form(page).locator(".ext-columns");
  await expect(button).toBeVisible();
  await expect(line).toContainText("Run the pipeline to see the columns.");
  await expect(field(page)).toHaveAttribute("aria-describedby", /ext-columns-expr/);
  await audit(page, "ext field that completes columns");

  // After a run the first step has no columns: the line goes, and nothing names it. The button stays.
  release();
  await expect(line).toHaveText("Columns");
  await expect(field(page)).not.toHaveAttribute("aria-describedby", /ext-columns-expr/);
  await expect(button).toBeVisible();
});

test("an ext parameter is a text field that keeps what is typed, with no check when the kind has no helper", async ({
  page,
}) => {
  await withExtOp(page);
  await openApp(page);
  await addOpByKeyboard(page, "extparam");
  await page.keyboard.press("Alt+3");
  await expect(field(page)).toBeVisible();
  await expect(field(page)).toHaveAttribute("aria-invalid", "false");
  const text = 'age > 30\nand name <> "Bob" \u{1F600}';
  await field(page).fill(text);
  await expect(field(page)).toHaveValue(text);
  // No helper for the kind: the status line is empty and says nothing.
  await expect(page.locator("forge-param-form .ext-status")).toBeHidden();
  await audit(page, "ext parameter field");
});

test("the text of an ext parameter comes back from the share link", async ({ page }) => {
  await withExtOp(page);
  await openApp(page);
  await addOpByKeyboard(page, "extparam");
  await page.keyboard.press("Alt+3");
  const text = "a & b = c # d";
  const hash = () => page.evaluate(() => location.hash);
  // The link is written after a pause: wait for the one with the step, then for the one that replaces it.
  await expect.poll(async () => (await hash()).length).toBeGreaterThan(8);
  const withoutText = await hash();
  await field(page).fill(text);
  await expect(field(page)).toHaveValue(text);
  await expect.poll(hash).not.toBe(withoutText);
  await page.reload();
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  await page.keyboard.press("Alt+3");
  await expect(field(page)).toHaveValue(text);
});
