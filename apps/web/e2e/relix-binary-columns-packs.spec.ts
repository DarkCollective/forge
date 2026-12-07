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
import { cards, expect, openApp, test } from "./fixtures";

// RX2: the field of a binary step lists both of its inputs, each under its source (UI-TOOLKIT.md section 3.4). It runs in
// the project `packs`, against the build with the internal packs, because the pack is internal.

const CSV = "id,status,total\n1,paid,10\n2,open,5\n3,paid,7\n";

test.describe("the columns of a binary step", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a join lists the piped side and the lane, and a column on both sides is in both", async ({
    page,
  }) => {
    const recipe = {
      forge: 1,
      steps: [
        { kind: "op", op: "relix:input", params: { tab: "Input 1" } },
        {
          kind: "op",
          op: "relix:theta-join",
          params: { on: "" },
          pipe: "left",
          right: { steps: [{ kind: "op", op: "relix:input", params: { tab: "Input 1" } }] },
        },
      ],
    } as unknown as Recipe;
    const enc = await encodeShare({ recipe, input: new TextEncoder().encode(CSV) });
    if (!enc.ok) throw new Error(enc.error.message);
    await openApp(page, `#${enc.fragment}`);
    await page
      .locator("forge-pack-offer-dialog")
      .getByRole("button", { name: "Turn on and open" })
      .click();
    await expect(cards(page)).toHaveCount(3); // the lane step has a card too
    await cards(page).nth(1).click();
    await page.keyboard.press("Alt+3");

    const form = page.locator('forge-param-form[path="/steps/1"]');
    const columns = form.locator(".ext-columns");
    await expect(columns).toContainText("Left: from step 1. Columns: id", { timeout: 60_000 });
    await expect(columns).toContainText("Right: Input 1. Columns: id");

    // the same column is offered under each side, and the field adds no qualification
    await form.locator("textarea.ext").focus();
    await page.keyboard.type("to");
    const options = form.locator("ul.combo-list li[role=option][aria-label^='total, ']");
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toHaveAccessibleName(/^total, num, Left: from step 1/);
    await expect(options.nth(1)).toHaveAccessibleName(/^total, num, Right: Input 1/);
  });
});
