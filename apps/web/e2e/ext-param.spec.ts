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
  await field(page).fill(text);
  await expect(field(page)).toHaveValue(text);
  await expect.poll(() => page.evaluate(() => location.hash.length)).toBeGreaterThan(8);
  await page.reload();
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  await page.keyboard.press("Alt+3");
  await expect(field(page)).toHaveValue(text);
});
