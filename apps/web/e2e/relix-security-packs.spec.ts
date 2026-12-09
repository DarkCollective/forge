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

// R14 (RELIX.md section 11.2, "text shown to the user"): what comes from a shared recipe or from data (column names, string
// literals, tab names, names in a script, engine messages) is shown as text, never as markup, in the relation viewer, the
// table viewer, the error panel, "View as Relix" and the import dialog. Each page carries a payload whose markup would set
// `window.__pwned` or add an element if it were read as HTML; the checks are that the text is there, literally, and that
// nothing else is (no element made by the payload, no flag, no script run). It runs in the project `packs`, against the build
// with the internal packs (`npm run build:internal`), because the pack is internal.

/** Markup that would run if it were read as HTML. It is a column name, a string, a tab name and a name in a script. */
const IMG = "<img src=x onerror=__pwned=1>";
const SCRIPT = "<script>__pwned=1</script>";

const op = (name: string, params: Record<string, unknown> = {}) => ({
  kind: "op",
  op: name,
  params,
});

async function hashOf(steps: unknown[], text: string): Promise<string> {
  const recipe = { forge: 1, steps } as unknown as Recipe;
  const enc = await encodeShare({ recipe, input: new TextEncoder().encode(text) });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

/** Opens a recipe from a link and turns the pack on from the offer. */
async function open(page: Page, steps: unknown[], text: string): Promise<void> {
  await openApp(page, await hashOf(steps, text));
  await page
    .locator("forge-pack-offer-dialog")
    .getByRole("button", { name: "Turn on and open" })
    .click();
  await expect(cards(page)).toHaveCount(steps.length);
}

/** Nothing the payload could have made is on the page, and nothing it could have run has. */
async function expectInert(page: Page, scope: string): Promise<void> {
  expect(
    await page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned),
  ).toBeUndefined();
  for (const tag of ["img", "script", "iframe", "svg", "style"]) {
    // `style` and `svg` are the app's own in places: only those the payload would make carry its attributes
    const found = page.locator(`${scope} ${tag}[src="x"], ${scope} ${tag}[onerror]`);
    await expect(found, `${scope} ${tag}`).toHaveCount(0);
  }
  await expect(page.locator(`${scope} img`)).toHaveCount(0);
}

const CSV = (header: string, cell: string): string =>
  `"${header.replace(/"/g, '""')}",b\n"${cell.replace(/"/g, '""')}",2\n`;

test.describe("text from a pipeline is text (RELIX.md section 11.2)", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("a step's output: a column name and a cell that a Relix condition keeps are shown as text", async ({
    page,
  }) => {
    // the viewer of the `relation` kind is not reached from a recipe (a relation ends as a table), so it is held by
    // `test/security/rendering.test.ts`; the output of a Relix step is the table viewer
    await open(
      page,
      [op("csv:parse"), op("relix:select", { cond: `\`${IMG}\` = '${SCRIPT}'` })],
      CSV(IMG, SCRIPT),
    );
    const out = page.locator("forge-output");
    await expect(out).toContainText(IMG, { timeout: 60_000 });
    await expect(out).toContainText(SCRIPT);
    await expectInert(page, "forge-output");
  });

  test("the table viewer: a column name and a cell are shown as text", async ({ page }) => {
    await open(page, [op("csv:parse"), op("relix:distinct"), op("relix:run")], CSV(IMG, SCRIPT));
    const out = page.locator("forge-output");
    await expect(out).toContainText(IMG, { timeout: 60_000 });
    await expect(out).toContainText(SCRIPT);
    await expectInert(page, "forge-output");
  });

  test("an engine message that names the column is shown as text", async ({ page }) => {
    await open(
      page,
      [op("csv:parse"), op("relix:select", { cond: `\`${IMG}x\` > 1` }), op("relix:run")],
      "a,b\n1,2\n",
    );
    const panel = page.locator("forge-output .error-panel");
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(panel).toContainText(`${IMG}x`);
    await expectInert(page, "forge-output");
    await expectInert(page, "forge-recipe");
  });

  test("View as Relix: a name, a string literal and a table of markup are shown as text", async ({
    page,
  }) => {
    await open(
      page,
      [
        op("relix:input", { tab: IMG }),
        op("relix:select", { cond: `a = '${SCRIPT}'` }),
        op("relix:distinct"),
      ],
      "a\n1\n",
    );
    await page.locator("forge-recipe button[data-action=view-text]").click();
    const dialog = page.locator("forge-fl-dialog");
    const code = dialog.locator("pre.code");
    await expect(code).toContainText(SCRIPT, { timeout: 60_000 });
    await expect(code).toContainText(IMG);
    await expectInert(page, "forge-fl-dialog");
    // the lost-content list and the dialog's own text carry names too
    await dialog.getByLabel("Include data").check();
    await expect(code).toContainText(SCRIPT);
    await expectInert(page, "forge-fl-dialog");
  });

  test("the import dialog: names, positions and messages of a script of markup are shown as text", async ({
    page,
  }) => {
    await open(page, [op("relix:input", { tab: "Input 1" }), op("relix:distinct")], "a\n1\n");
    await page.locator("forge-recipe button[data-action=import-text]").click();
    const dialog = page.locator("forge-import-dialog");
    const script = dialog.locator("textarea.script");
    await script.fill(
      [`import "${SCRIPT}";`, `query { DISTINCT (\`${IMG}\`) UNION (\`${SCRIPT}\`) };`].join("\n"),
    );
    const names = dialog.locator("[data-part=names]");
    await expect(names).toContainText(IMG, { timeout: 60_000 });
    await expect(dialog.locator("[data-part=refused]")).toBeVisible();
    await expectInert(page, "forge-import-dialog");
    // and the error state, which echoes what was found
    await script.fill(`query { SELECT \`${IMG}\` = (${SCRIPT}`);
    const err = dialog.locator("[data-part=syntax-error]");
    await expect(err).toBeVisible({ timeout: 60_000 });
    await expectInert(page, "forge-import-dialog");
  });
});
