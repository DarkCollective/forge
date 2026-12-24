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
import { expect, expectOutput, openApp, test } from "./fixtures";

// The limits of the maths packs (MATH.md section 10) in the real bake Worker of the browser: a hostile share link ends in
// its documented error, the page stays usable and the next pipeline runs. The limits themselves are tested at their edges
// by packs/*/test/limits.test.ts. It needs the build with the packs (`npm run build:internal`) and runs in the project
// `packs`.

type Step = Record<string, unknown>;

/** Opens a share link of one op over `text` in the running app. */
async function openLink(page: Page, step: Step, text: string): Promise<void> {
  const recipe = { forge: 1, steps: [step] } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  await page.evaluate((h) => {
    location.hash = h;
  }, `#${enc.fragment}`);
}

async function symbolicOn(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Packs/ }).click();
  const dialog = page.locator("forge-packs-dialog");
  const row = dialog.locator("li[data-pack=symbolic]");
  await dialog.locator("button[data-switch=symbolic]").click();
  const confirm = dialog.locator("button[data-confirm]");
  await expect(confirm.or(dialog.locator("li[data-pack=symbolic][data-status=on]"))).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(row).toHaveAttribute("data-status", "on");
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
}

const op = (name: string, params?: Record<string, unknown>): Step => ({
  kind: "op",
  op: name,
  ...(params === undefined ? {} : { params }),
});

const sum = Array.from({ length: 40 }, (_, i) => `t${i}`).join("+");

const HOSTILE: readonly [name: string, step: Step, input: string, code: string][] = [
  ["a power of a sum", op("algebra:expand"), "(x+1)^500", "E_LIMIT_VALUE"],
  ["a tower of powers", op("algebra:expand"), "2^(2^40)", "E_LIMIT_VALUE"],
  ["a rule cycle", op("algebra:rewrite", { rules: "[simplify]\nx -> y\ny -> x" }), "x", "E_RANGE"],
  [
    "a rule that grows",
    op("algebra:rewrite", { rules: "[simplify]\nx -> f(x)" }),
    "x",
    "E_LIMIT_VALUE",
  ],
  [
    "exponential matching",
    op("algebra:rewrite", { rules: "[simplify]\n?a+?b+?c -> 0 if lt(1, 0)" }),
    sum,
    "E_LIMIT_STEPS",
  ],
  [
    "a matrix over the cell cap",
    op("calc:det"),
    `[${Array.from({ length: 33 }, () => `[${Array<number>(33).fill(1).join(",")}]`).join(",")}]`,
    "E_LIMIT_VALUE",
  ],
];

test("hostile links to the maths ops end in their limit errors and the next run works", async ({
  page,
  internalBuild,
}) => {
  test.skip(!internalBuild, "needs the build with the packs");
  await openApp(page);
  await symbolicOn(page);
  for (const [name, step, data, code] of HOSTILE) {
    await test.step(name, async () => {
      await openLink(page, step, data);
      await expect(page.locator("forge-output .error-panel")).toContainText(code);
      await openLink(page, op("algebra:simplify"), "x+x");
      await expectOutput(page, "2*x");
    });
  }
});
