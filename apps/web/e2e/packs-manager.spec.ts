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
import { audit } from "./audit";
import { addOpByKeyboard, cards, expect, expectOutput, input, openApp, test } from "./fixtures";

// The pack manager (PACKS.md section 7.2; UI-TOOLKIT.md section 6.2). The production build has the stable packs, all off
// by default (the demo is internal). The manager's own rows are mostly tested in unit tests; here the dialog is opened in
// the real app under the production headers: with nothing in the store, with a maths pack turned on by hand, and with a
// record of a pack this build does not have.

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

async function openPacks(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Packs..." }).click();
  await expect(page.locator("forge-packs-dialog dialog[open]")).toBeVisible();
}

/** Writes the stored enabled set the way the app does (PACKS.md section 7.1). */
async function storePacks(page: Page, doc: unknown): Promise<void> {
  await page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("forge");
        open.onerror = () => reject(new Error("open failed"));
        open.onsuccess = () => {
          const tx = open.result.transaction("kv", "readwrite");
          tx.objectStore("kv").put({ key: "packs", value });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(new Error("write failed"));
        };
      }),
    doc,
  );
}

async function storedPacks(page: Page): Promise<unknown> {
  return page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open("forge");
        open.onsuccess = () => {
          const req = open.result.transaction("kv").objectStore("kv").get("packs");
          req.onsuccess = () => resolve(req.result?.value ?? null);
          req.onerror = () => resolve(null);
        };
        open.onerror = () => resolve(null);
      }),
  );
}

const GHOST = {
  v: 1,
  packs: {
    ghost: { enabled: true, version: "9.9.9", granted: { effects: [], csp: {} }, at: 1 },
  },
  pending: null,
};

test("the manager opens from the More menu and lists the stable pack, off", async ({ page }) => {
  await openApp(page);
  await openPacks(page);
  const dialog = page.locator("forge-packs-dialog");
  await expect(dialog.getByRole("heading", { name: "Packs", level: 2 })).toBeVisible();
  await expect(dialog).not.toContainText("This version of Forge has no packs.");
  await expect(dialog).toContainText("cannot reach any other site");
  const row = dialog.locator("li[data-pack=relix]");
  await expect(row).toHaveAttribute("data-status", "off");
  await expect(row).toContainText("Relix");
  await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  await expect(dialog.locator("li[data-pack=demo]")).toHaveCount(0);
  // One switch per listed pack, whichever stable packs (relix, forge-packs packs) this build has.
  const listed = await dialog.locator("li[data-pack]").count();
  expect(listed).toBeGreaterThanOrEqual(1);
  await expect(dialog.getByRole("switch")).toHaveCount(listed);
  await page.keyboard.press("Escape");
  await expect(page.locator("forge-packs-dialog dialog[open]")).toHaveCount(0);
});

const MATH_PACKS = [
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

test("the public build lists the fourteen math packs, off, and one turned on by hand runs", async ({
  page,
}) => {
  await openApp(page);
  await openPacks(page);
  const dialog = page.locator("forge-packs-dialog");
  for (const id of MATH_PACKS) {
    const row = dialog.locator(`li[data-pack="${id}"]`);
    await expect(row).toHaveAttribute("data-status", "off");
    await expect(row.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  }
  await dialog.locator("button[data-switch=math]").click();
  const confirm = dialog.locator("button[data-confirm]");
  if (await confirm.isVisible()) await confirm.click();
  await expect(dialog.locator("li[data-pack=math]")).toHaveAttribute("data-status", "on");
  await page.keyboard.press("Escape");
  await expect(dialog.locator("dialog[open]")).toHaveCount(0);

  await addOpByKeyboard(page, "calc:fraction");
  await expect(cards(page)).toHaveAttribute("aria-label", /fraction/);
  await input(page).fill("6/4");
  await expectOutput(page, "3/2");
});

test("every row has the link to its pack page, in a new tab, in the tab order", async ({
  page,
}) => {
  await openApp(page);
  await openPacks(page);
  const dialog = page.locator("forge-packs-dialog");
  const rows = dialog.locator("li[data-pack]");
  const n = await rows.count();
  expect(n).toBeGreaterThanOrEqual(1);
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const id = (await row.getAttribute("data-pack")) as string;
    const link = row.getByRole("link", { name: "About this pack and its guides" });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute("href", `/packs/${id}/`);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener");
    // The row's description (the switch's aria-describedby) does not hold the link.
    const described = await row.getByRole("switch").getAttribute("aria-describedby");
    expect(
      await row
        .locator(`#${described}`)
        .getByRole("link", { name: /About this pack/ })
        .count(),
    ).toBe(0);
  }
  // Reachable with Tab from the first switch.
  await dialog.locator("button[role=switch]").first().focus();
  let reached = false;
  for (let i = 0; i < 6 && !reached; i++) {
    await page.keyboard.press("Tab");
    reached = await dialog
      .locator("a[data-about]")
      .first()
      .evaluate((a) => a.matches(":focus"));
  }
  expect(reached).toBe(true);
});

test("the Relix card shows its logo and a link to its website; a card without them shows neither", async ({
  page,
}) => {
  // The fixture fails the test on a console error, a failed request or a CSP violation, so a logo that the page
  // could not load would fail here too.
  await openApp(page);
  await openPacks(page);
  const row = page.locator("forge-packs-dialog li[data-pack=relix]");
  const logo = row.locator(".head img.logo");
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveAttribute("alt", "");
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const src = await logo.getAttribute("src");
  expect(src ?? "").toMatch(/^(data:image\/webp;base64,|\/assets\/)/);
  expect(await logo.evaluate((img: HTMLImageElement) => img.getAttribute("style"))).toBeNull();
  const box = await logo.boundingBox();
  expect(box?.width).toBeCloseTo(32, 0);
  const link = row.getByRole("link", { name: "Relix website" });
  await expect(link).toHaveAttribute("href", "https://relix.darkcollective.com");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  // A pack without a logo or a homepage (the stable packs fetched from forge-packs, when this build has them).
  const plain = page.locator("forge-packs-dialog li[data-pack]:not([data-pack=relix])");
  for (const li of await plain.all()) {
    await expect(li.locator("img.logo")).toHaveCount(0);
    await expect(li.locator("a[data-homepage]")).toHaveCount(0);
  }
});

test("with every pack off and an empty store, the app writes nothing to the store and behaves as before", async ({
  page,
}) => {
  await openApp(page);
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  expect(await storedPacks(page)).toBeNull();
});

for (const [label, id] of THEMES) {
  test(`a stored pack that this build lacks is unavailable, and axe is clean, ${id} theme`, async ({
    page,
  }) => {
    await openApp(page);
    await storePacks(page, GHOST);
    await page.reload();
    await expect(page.getByText(/\d+ operations/)).toBeVisible();
    await setTheme(page, label, id);
    await openPacks(page);
    const row = page.locator("forge-packs-dialog li[data-pack=ghost]");
    await expect(row).toHaveAttribute("data-status", "unavailable");
    await expect(row).toContainText("This pack is not part of this version of Forge.");
    await expect(row.getByRole("switch")).toHaveCount(0);
    await audit(page, `${id} pack manager`);
    // The record is kept: an id the build does not have is ignored and kept in the store.
    expect(await storedPacks(page)).toMatchObject({ packs: { ghost: { enabled: true } } });
  });

  test(`the empty manager passes axe, ${id} theme`, async ({ page }) => {
    await openApp(page);
    await setTheme(page, label, id);
    await openPacks(page);
    await audit(page, `${id} empty pack manager`);
  });
}

test("a damaged store is dropped without a message and the app still starts", async ({ page }) => {
  await openApp(page);
  await storePacks(page, { v: 1, packs: { "Bad Id": 3, ghost: { enabled: "yes" } } });
  await page.reload();
  await expect(page.getByText(/\d+ operations/)).toBeVisible();
  await openPacks(page);
  const row = page.locator("forge-packs-dialog li[data-pack=relix]");
  await expect(row).toHaveAttribute("data-status", "off");
  await expect(page.locator("forge-packs-dialog li[data-pack=ghost]")).toHaveCount(0);
});

test("the top bar's Packs button shows the count, opens the manager and follows a change", async ({
  page,
}) => {
  await openApp(page);
  const button = page.getByRole("button", { name: "Packs, none on" });
  await expect(button).toContainText("Packs: none on");
  await button.click();
  const dialog = page.locator("forge-packs-dialog");
  await expect(dialog.locator("dialog[open]")).toBeVisible();
  await expect(dialog.locator("li[data-pack]").first()).toHaveAttribute("data-pack", "relix");
  await dialog.locator("button[data-switch=relix]").click();
  const confirm = dialog.locator("button[data-confirm]");
  if (await confirm.isVisible()) await confirm.click();
  await expect(dialog.locator("li[data-pack=relix]")).toHaveAttribute("data-status", "on");
  await page.keyboard.press("Escape");
  await expect(dialog.locator("dialog[open]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Packs, 1 on" })).toContainText("1 on");
});
