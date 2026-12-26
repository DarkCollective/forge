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
import { guidePath, packGuides, readPacks } from "../src/pages/content-fs";
import { countSteps, opNames } from "../src/pages/examples-fs";
import type { ResultFile } from "../src/pages/examples-fs";
import type { GuideFiles, StageFiles } from "../src/pages/guides-fs";
import { showCell } from "../src/io/table-model";
import { audit } from "./audit";
import { cards, expect, openApp, outputText, test } from "./fixtures";
import { turnOnLabel } from "./offer-label";

// The guide pages (UI.md section 8.4), in the project `packs`: there is no list of guides here, they come from the packs of
// the checkout (content-fs.ts), so adding a guide adds its tests, and a checkout with no guides has none. Each guide page is
// visited directly at its path, `/packs/<id>/guides/<slug>/`: the walk from the pack index and the pack page is the test just before the axe ones.
// For every stage: the outline link and the heading, Open in Forge (the offer when the pipeline needs packs, naming exactly
// those, and none when it does not), the cards of the pipeline, the run and the result, and each `next` link. The rows and the
// text expected are those of result.json, which guides.test.ts checks against a run in node.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const GUIDES: GuideFiles[] = packGuides();
const PACKS = readPacks();
const nameOf = (id: string): string => PACKS.find((p) => p.id === id)?.name ?? id;
const pathOf = (g: GuideFiles): string => guidePath(g.pack, g.slug);
const stageHash = (to: string): string | null => /^stage-(\d+)$/.exec(to)?.[0] ?? null;

/** The packs a stage's pipeline needs: the packs whose vocabularies its operations belong to, in id order. */
function packsOf(s: StageFiles): string[] {
  const vocabs = new Set(opNames(s.recipe).map((q) => q.slice(0, q.indexOf(":"))));
  return PACKS.filter((p) => p.vocabularies.some((v) => vocabs.has(v))).map((p) => p.id);
}

const grid = (page: Page) => page.locator("forge-output [role=grid]");

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

/** The result in the output of the app: the cells of the grid for a table, else the text or the hex view. */
async function expectResult(page: Page, result: ResultFile, view: string): Promise<void> {
  await expect(page.locator("forge-output .pill.stale")).toHaveCount(0, { timeout: 60_000 });
  if (result.kind === "table") {
    await expect(grid(page)).toBeVisible({ timeout: 60_000 });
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
  } else if (view === "hex") {
    const hex = page.locator("forge-output forge-hex-view");
    if (result.text !== null) {
      await page
        .getByRole("group", { name: "Output view" })
        .getByRole("button", { name: "Hex" })
        .click();
    }
    await expect(hex.locator(".row").first()).toBeVisible({ timeout: 60_000 });
    const first = (await hex.locator(".row .hex").first().innerText()).replace(/\s+/g, "");
    expect(result.hex.startsWith(first)).toBe(true);
  } else if (result.text !== null) {
    await expect(outputText(page)).toHaveText(result.text, { timeout: 60_000 });
  } else {
    throw new Error("the result is not text, so its view in guide.json must be hex");
  }
}

test.describe("the guide pages", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  for (const g of GUIDES) {
    test.describe(`${g.pack}/${g.slug}`, () => {
      test("is served, has one h1, an outline and a section for each stage", async ({ page }) => {
        const response = await page.goto(pathOf(g));
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(g.meta.title);
        for (const s of g.stages) {
          const link = page.locator("ol.outline").getByRole("link", { name: s.meta.question });
          await expect(link).toHaveAttribute("href", `#stage-${s.n}`);
          await expect(
            page.getByRole("heading", { level: 2, name: `Stage ${s.n}: ${s.meta.question}` }),
          ).toBeVisible();
        }
        // Every link that leaves the site is labelled and safe; a guide has none of its own.
        for (const a of await page.locator('main a[href^="https://"]').all()) {
          await expect(a).toHaveAttribute("rel", "noopener noreferrer");
        }
      });

      for (const s of g.stages) {
        test(`stage ${s.n}: Open in Forge loads the pipeline, runs it and shows the result`, async ({
          page,
        }) => {
          await page.goto(pathOf(g));
          await page.locator(`#stage-${s.n}`).getByRole("link", { name: "Open in Forge" }).click();
          const offer = page.locator("forge-pack-offer-dialog");
          const needs = packsOf(s);
          if (needs.length > 0) {
            // The offer names exactly the packs of the pipeline.
            for (const id of needs) await expect(offer).toContainText(nameOf(id));
            await offer.getByRole("button", { name: turnOnLabel(s.recipe), exact: true }).click();
          }
          await expect(cards(page)).toHaveCount(countSteps(s.recipe));
          // A stage that needs no pack is never offered one, and a pack that is on is not offered again.
          await expect(offer.locator("dialog[open]")).toHaveCount(0);
          if (s.result === null) throw new Error(`${g.slug} stage ${s.n}: no result.json`);
          await expectResult(page, s.result, s.meta.result.view);
        });

        for (const link of s.meta.next ?? []) {
          test(`stage ${s.n}: the link "${link.when}" goes to ${link.to}`, async ({ page }) => {
            await page.goto(pathOf(g));
            const stage = stageHash(link.to);
            await page
              .locator(`#stage-${s.n} ul.decide`)
              .getByRole("link", { name: link.when })
              .click();
            if (stage !== null) {
              await expect(page).toHaveURL(new RegExp(`${pathOf(g)}#${stage}$`));
            } else {
              const slug = link.to.replace(/^guide:/, "");
              await expect(page).toHaveURL(new RegExp(`${guidePath(g.pack, slug)}$`));
              await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            }
          });
        }
      }
    });
  }

  test("every guide is reached from /packs/: the card of its pack, then its card on the pack page", async ({
    page,
  }) => {
    test.skip(GUIDES.length === 0, "no pack has a guide yet");
    for (const g of GUIDES) {
      await page.goto("/packs/");
      await page
        .locator("ul.cards")
        .getByRole("link", { name: nameOf(g.pack), exact: true })
        .click();
      await expect(page).toHaveURL(new RegExp(`/packs/${g.pack}/$`));
      await page.locator("#guides").locator("..").getByRole("link", { name: g.meta.title }).click();
      await expect(page).toHaveURL(new RegExp(`${pathOf(g)}$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(g.meta.title);
    }
  });

  for (const [label, id] of THEMES) {
    test(`has no axe violations in the ${id} theme, on every guide`, async ({ page }) => {
      test.skip(GUIDES.length === 0, "no pack has a guide yet");
      await openApp(page);
      await setTheme(page, label, id);
      for (const g of GUIDES) {
        await page.goto(pathOf(g));
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await audit(page, `${pathOf(g)} ${id}`);
      }
    });
  }

  test("every guide is readable at 320 px without scrolling sideways", async ({ page }) => {
    test.skip(GUIDES.length === 0, "no pack has a guide yet");
    await page.setViewportSize({ width: 320, height: 800 });
    for (const g of GUIDES) {
      await page.goto(pathOf(g));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(wide, pathOf(g)).toBe(false);
      await audit(page, `${pathOf(g)} 320`);
    }
  });
});
