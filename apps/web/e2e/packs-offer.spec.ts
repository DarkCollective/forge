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
import { cards, expect, openApp, test } from "./fixtures";

// The enable offer and the pack notice (PACKS.md section 7.4, UI-TOOLKIT.md section 6.5; PK15).
//
// The production build has no demo pack (it is internal; the stable Relix pack is there, off), so the first test runs in
// the production project: a link that names a demo op there is an unknown op, no offer, and the store is not touched. The others need the build that contains the internal demo pack
// (`npm run build:internal`, PACKS.md section 3.6) and run in the project `packs`, which serves it (playwright.config.ts).

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const DEMO_RECIPE = {
  forge: 1,
  steps: [{ kind: "op", op: "demo:tally" }],
} as unknown as Recipe;

async function demoHash(): Promise<string> {
  const enc = await encodeShare({ recipe: DEMO_RECIPE, input: new TextEncoder().encode("hello") });
  if (!enc.ok) throw new Error(enc.error.message);
  return `#${enc.fragment}`;
}

async function storedPacks(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open("forge");
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("kv")) return resolve(null);
          const req = db.transaction("kv").objectStore("kv").get("packs");
          req.onsuccess = () => resolve(req.result?.value ?? null);
          req.onerror = () => resolve(null);
        };
        open.onerror = () => resolve(null);
      }),
  );
}

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

const offer = (page: Page) => page.locator("forge-pack-offer-dialog");
const openOffer = (page: Page) => page.locator("forge-pack-offer-dialog dialog[open]");
const banner = (page: Page) => page.locator("forge-pack-banner");

test("in a build without the demo pack a link that names a demo op is an unknown op: no offer, nothing stored", async ({
  page,
  internalBuild,
}) => {
  test.skip(internalBuild, "this build has packs");
  await openApp(page, await demoHash());
  await expect(page.locator(".notice").first()).toBeVisible();
  await expect(openOffer(page)).toHaveCount(0);
  await expect(banner(page).locator(".banner")).toHaveCount(0);
  await expect(cards(page)).toHaveCount(0);
  expect(await storedPacks(page)).toBeNull();
});

test.describe("with the demo pack in the build", () => {
  test.skip(({ internalBuild }) => !internalBuild, "needs the build with the internal packs");

  test("the offer names the pack from the build; no link enables it; Turn on and open does", async ({
    page,
  }) => {
    const hash = await demoHash();
    await openApp(page, hash);
    await expect(openOffer(page)).toBeVisible();
    const dialog = offer(page);
    await expect(
      dialog.getByRole("heading", { name: "This pipeline needs the Demo pack" }),
    ).toBeVisible();
    // The words come from the build's manifest and the fixed wording.
    await expect(dialog).toContainText(
      "A tiny pack for tests: one extension kind, one viewer and one parameter helper.",
    );
    await expect(dialog).toContainText("It uses 1 step from the Demo pack.");
    await expect(dialog).toContainText("No extra capabilities.");
    await expect(dialog).toContainText(
      "first-party code from this site, running in your browser; nothing is sent",
    );
    await expect(dialog.getByRole("button", { name: "Turn on and open" })).toBeFocused();
    // The link did nothing but ask.
    await expect(cards(page)).toHaveCount(0);
    expect(await storedPacks(page)).toBeNull();

    // Escape discards the link. Opening it again, in any form, asks again and still enables nothing.
    await page.keyboard.press("Escape");
    await expect(openOffer(page)).toHaveCount(0);
    expect(await storedPacks(page)).toBeNull();
    await page.reload();
    await expect(openOffer(page)).toBeVisible();
    expect(await storedPacks(page)).toBeNull();
    await page.evaluate(() => {
      location.hash = "#";
    });
    await page.evaluate((h) => {
      location.hash = h;
    }, hash);
    await expect(openOffer(page)).toBeVisible();
    expect(await storedPacks(page)).toBeNull();

    await dialog.getByRole("button", { name: "Turn on and open" }).click();
    await expect(openOffer(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(1);
    await expect(banner(page).locator(".banner")).toHaveCount(0);
    expect(await storedPacks(page)).toMatchObject({ packs: { demo: { enabled: true } } });
  });

  test("Open without the pack reads the pipeline read-only-ish and the banner asks again; Cancel changes nothing", async ({
    page,
  }) => {
    await openApp(page, await demoHash());
    await expect(openOffer(page)).toBeVisible();
    await offer(page).getByRole("button", { name: "Open without the pack" }).click();
    await expect(openOffer(page)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(1);
    expect(await storedPacks(page)).toBeNull();
    await expect(banner(page)).toContainText("1 step needs the Demo pack, which is off.");
    // The banner asks; Cancel changes nothing.
    await banner(page).getByRole("button", { name: "Turn on the Demo pack" }).click();
    await expect(openOffer(page)).toBeVisible();
    await offer(page).getByRole("button", { name: "Cancel" }).click();
    await expect(openOffer(page)).toHaveCount(0);
    expect(await storedPacks(page)).toBeNull();
    await expect(banner(page)).toContainText("which is off.");
    // And the same offer from the banner turns it on, after the click in the dialog.
    await banner(page).getByRole("button", { name: "Turn on the Demo pack" }).click();
    await offer(page).getByRole("button", { name: "Turn on and open" }).click();
    await expect(openOffer(page)).toHaveCount(0);
    await expect(banner(page).locator(".banner")).toHaveCount(0);
    expect(await storedPacks(page)).toMatchObject({ packs: { demo: { enabled: true } } });
  });

  test("the share dialog names the packs a pipeline uses", async ({ page }) => {
    await openApp(page, await demoHash());
    await offer(page).getByRole("button", { name: "Turn on and open" }).click();
    await expect(cards(page)).toHaveCount(1);
    await page.getByRole("button", { name: "Share" }).click();
    const share = page.locator("forge-share-dialog");
    await expect(share).toContainText(
      "This pipeline uses the Demo pack. Anyone who opens the link is asked to turn it on.",
    );
    await expect(share).toContainText(
      "This pipeline needs Forge 1.2 or later; older versions show an error.",
    );
  });

  test("axe passes on the offer and on the banner, in the three themes", async ({ page }) => {
    const hash = await demoHash();
    await openApp(page);
    for (const [label, id] of THEMES) {
      await setTheme(page, label, id);
      await page.evaluate(() => {
        location.hash = "#";
      });
      await page.evaluate((h) => {
        location.hash = h;
      }, hash);
      await expect(openOffer(page)).toBeVisible();
      await audit(page, `${id} pack offer`);
      await offer(page).getByRole("button", { name: "Open without the pack" }).click();
      await expect(banner(page)).toContainText("which is off.");
      await audit(page, `${id} pack banner`);
    }
  });
});
