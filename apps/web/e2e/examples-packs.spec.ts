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
import type { Page } from "@playwright/test";
import { packExamples } from "../src/pages/content-fs";
import { countSteps, listExamples, readExample } from "../src/pages/examples-fs";
import type { ExampleFiles } from "../src/pages/examples-fs";
import { examplePath } from "../src/pages/examples-page";
import { showCell } from "../src/io/table-model";
import { audit } from "./audit";
import { cards, expect, openApp, outputText, test } from "./fixtures";
import { turnOnLabel } from "./offer-label";

// The Examples pages (UI.md sections 8.3 and 8.4), in the project `packs`: the pages are static, but the link of an example
// opens a recipe that may need packs, so the whole path is followed for every example directory, core and pack (there is no
// list of examples here: adding a directory adds its tests): the index, the page, Open in Forge, the offer to turn the packs
// on (only for an example whose pipeline needs packs, and naming exactly those), the bake and the result. The rows and the text expected are those of result.json,
// which examples.test.ts checks against a run in node.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const EXAMPLES: ExampleFiles[] = [
  ...listExamples().map((slug) => readExample(slug)),
  ...packExamples(),
];
// The tags are "Forge" and the name of each pack the pipeline needs (examples.test.ts derives and checks them).
const packsNeeded = (ex: ExampleFiles): readonly string[] => ex.meta.tags.slice(1);
const needsPack = (ex: ExampleFiles): boolean => packsNeeded(ex).length > 0;
const needsRelix = (ex: ExampleFiles): boolean => ex.meta.tags.includes("Relix");
const pathOf = examplePath;

const grid = (page: Page) => page.locator("forge-output [role=grid]");

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

/** Follows Open in Forge from the page of an example, turning the pack on from the offer when the example needs it. */
async function openExample(page: Page, ex: ExampleFiles, packOn = false): Promise<void> {
  await page.goto(pathOf(ex));
  await page.getByRole("link", { name: "Open in Forge" }).click();
  const offer = page.locator("forge-pack-offer-dialog");
  if (needsPack(ex) && !packOn) {
    // The offer names exactly the packs the pipeline needs.
    for (const name of packsNeeded(ex)) await expect(offer).toContainText(name);
    await offer.getByRole("button", { name: turnOnLabel(ex.recipe), exact: true }).click();
  }
  await expect(cards(page)).toHaveCount(countSteps(ex.recipe));
  // An example that needs no pack is never offered one, and a pack that is on is not offered again.
  await expect(offer.locator("dialog[open]")).toHaveCount(0);
}

/** The result in the output of the app: the cells of the grid for a table, else the text of the output. */
async function expectResult(page: Page, ex: ExampleFiles): Promise<void> {
  const result = ex.result;
  if (result === null) throw new Error(`${ex.slug}: no result.json`);
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0, { timeout: 60_000 });
  if (result.kind === "table") {
    await expect(grid(page)).toBeVisible({ timeout: 60_000 });
    await expect(grid(page)).toHaveAttribute(
      "aria-label",
      `Table, ${result.rows.length} rows, ${result.columns.length} columns`,
    );
    for (const [r, row] of result.rows.entries()) {
      for (const [c, value] of row.entries()) {
        await expect(grid(page).locator(`[data-r="${r + 1}"][data-c="${c + 1}"]`)).toHaveText(
          typeof value === "string" || value === null ? showCell(value).text : String(value),
        );
      }
    }
  } else if (result.kind === "value") {
    // The pane shows a record or a list as a tree. What Copy gives for it is the text that the page shows.
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await expect(page.locator("forge-output ul.tree")).toBeVisible({ timeout: 60_000 });
    await page.locator("forge-output").getByRole("button", { name: "Copy", exact: true }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(result.text);
  } else if (ex.meta.result.view === "hex") {
    // Bytes in any encoding: the output pane shows UTF-8 bytes as text first, so switch it to its hex view.
    const hex = page.locator("forge-output forge-hex-view");
    if (result.text !== null) {
      await page
        .getByRole("group", { name: "Output view" })
        .getByRole("button", { name: "Hex" })
        .click();
    }
    await expect(hex.locator(".row").first()).toBeVisible({ timeout: 60_000 });
    const first = (await hex.locator(".row .hex").first().innerText()).replace(/\s+/g, "");
    expect(first.length).toBeGreaterThan(0);
    expect(result.hex.startsWith(first), `${ex.slug}: the first row of the hex view`).toBe(true);
  } else if (result.text !== null) {
    // Text, a str, a number or a bool: the pane shows the text.
    await expect(outputText(page)).toHaveText(result.text, { timeout: 60_000 });
  } else {
    throw new Error(`${ex.slug}: the result is not text, so its view in example.json must be hex`);
  }
}

test.describe("the Examples pages", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("the index is served, has one h1, and one card for each example", async ({ page }) => {
    const response = await page.goto("/examples/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Examples");
    await expect(page.getByRole("link", { name: "Examples", exact: true }).first()).toHaveAttribute(
      "aria-current",
      "page",
    );
    const items = page.locator("main ul.cards > li");
    await expect(items).toHaveCount(EXAMPLES.length);
    for (const [i, ex] of EXAMPLES.entries()) {
      const card = items.nth(i);
      await expect(card.getByRole("link", { name: ex.meta.title })).toHaveAttribute(
        "href",
        pathOf(ex),
      );
      await expect(card).toContainText(ex.meta.summary);
      await expect(card.locator(".tag")).toHaveText(ex.meta.tags.join(" + "));
    }
  });

  for (const ex of EXAMPLES) {
    test.describe(ex.slug, () => {
      test("is served from its card, has one h1 and holds the steps, the result and the notes", async ({
        page,
      }) => {
        await page.goto("/examples/");
        await page.getByRole("link", { name: ex.meta.title }).click();
        await expect(page).toHaveURL(new RegExp(`${pathOf(ex)}$`));
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(ex.meta.title);
        await expect(
          page.getByRole("link", { name: "Examples", exact: true }).first(),
        ).toHaveAttribute("aria-current", "true");
        await expect(page.getByText("in the clear")).toBeVisible();
        await expect(page.getByRole("heading", { level: 2, name: "The steps" })).toBeVisible();
        await expect(page.getByRole("heading", { level: 2, name: "The result" })).toBeVisible();
        // Every operation links to its reference page; a Relix word also leaves for the Relix site.
        const ops = page.locator("main ul.ops-used > li");
        expect(await ops.count()).toBeGreaterThan(0);
        await expect(ops.locator('a[href^="/ops/"]').first()).toBeVisible();
        const external = page.locator('main a[href^="https://"]');
        for (const a of await external.all()) {
          await expect(a).toHaveAttribute("rel", "noopener noreferrer");
        }
        if (!needsRelix(ex)) await expect(external).toHaveCount(0);
      });

      test("Open in Forge loads the pipeline and its inputs, runs it and shows the result", async ({
        page,
      }) => {
        await openExample(page, ex);
        // The first tab is always the main input; the others are the named tabs of the link.
        const names = [/Input 1/, ...ex.meta.tabs.map((t) => new RegExp(t.name))];
        await expect(page.locator("forge-input [role=tab]")).toHaveText(names);
        await expectResult(page, ex);
        // No parameter field reports an error once the checks are done: the `fl.*` calls are not unknown (ex3).
        await expect(
          page.locator("forge-param-form .ext-status", { hasText: "Checking" }),
        ).toHaveCount(0, { timeout: 60_000 });
        await expect(page.locator("forge-param-form .ext-status .bad")).toHaveCount(0);
        await expect(page.locator("forge-param-form", { hasText: "Check:" })).toHaveCount(0);
      });
    });
  }

  const first = EXAMPLES.find(needsPack);
  test("with the pack already on, the link opens straight away", async ({ page }) => {
    test.skip(first === undefined, "no example needs the pack");
    const ex = first as ExampleFiles;
    await openExample(page, ex);
    await openExample(page, ex, true);
    await expectResult(page, ex);
  });

  test("an example that needs no pack never offers one", async ({ page }) => {
    const forgeOnly = EXAMPLES.find((ex) => !needsPack(ex));
    test.skip(forgeOnly === undefined, "every example needs a pack");
    await openExample(page, forgeOnly as ExampleFiles);
    await expect(page.locator("forge-pack-offer-dialog dialog[open]")).toHaveCount(0);
  });

  for (const [label, id] of THEMES) {
    test(`has no axe violations in the ${id} theme, on the index and on every example`, async ({
      page,
    }) => {
      await openApp(page);
      await setTheme(page, label, id);
      for (const path of ["/examples/", ...EXAMPLES.map(pathOf)]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await audit(page, `${path} ${id}`);
      }
    });
  }

  test("every page is readable at 320 px without scrolling sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of ["/examples/", ...EXAMPLES.map(pathOf)]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(wide, path).toBe(false);
      await audit(page, `${path} 320`);
    }
  });
});
