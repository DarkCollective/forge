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
import { audit } from "./audit";
import { expect, openApp, test } from "./fixtures";

// The index of the packs, the page of each pack and the search for a guide (UI.md section 8.4), in the production build. The
// packs and their guides come from the checkout (content-fs.ts), so there is no list here. While no pack has a guide, the
// guide parts have nothing to check and are skipped, and the pages and the search for operations are still exercised.

const THEMES = [
  ["Light", "light"],
  ["Dark", "dark"],
  ["High contrast", "contrast"],
] as const;

const PACKS = readPacks().filter((p) => p.channel === "stable");
const GUIDES = packGuides();
const box = (page: Page) => page.getByRole("searchbox", { name: "Search operations and guides" });

async function setTheme(page: Page, label: string, id: string): Promise<void> {
  await page.getByRole("button", { name: /^Theme/ }).click();
  await page.getByRole("menuitemradio", { name: label }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", id);
}

test.describe("the index of the packs", () => {
  test("has one h1, Packs, the Guides entry as the current nav entry and a card for each stable pack", async ({
    page,
  }) => {
    const response = await page.goto("/packs/");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Packs");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(
      page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Guides" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.locator("ul.cards > li")).toHaveCount(PACKS.length);
    for (const p of PACKS) {
      await expect(
        page.locator("ul.cards").getByRole("link", { name: p.name, exact: true }),
      ).toHaveAttribute("href", `/packs/${p.id}/`);
    }
    await expect(page.locator('a[href="/packs/demo/"]')).toHaveCount(0);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      "https://forge.darkcollective.com/packs/",
    );
  });

  test("every card leads to its pack page, and every guide of the pack to its page", async ({
    page,
  }) => {
    for (const p of PACKS) {
      await page.goto("/packs/");
      await page.locator("ul.cards").getByRole("link", { name: p.name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/packs/${p.id}/$`));
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(p.name);
      for (const g of GUIDES.filter((g) => g.pack === p.id)) {
        await page.getByRole("main").getByRole("link", { name: g.meta.title }).first().click();
        await expect(page).toHaveURL(new RegExp(`${guidePath(g.pack, g.slug)}$`));
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(g.meta.title);
        await page.goBack();
      }
    }
  });
});

test.describe("a pack page", () => {
  test("has the sections of the spec, its operations by vocabulary and a working link to an operation", async ({
    page,
  }) => {
    for (const p of PACKS) {
      const response = await page.goto(`/packs/${p.id}/`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(p.name);
      for (const name of [
        "About this pack",
        "What it needs",
        "What it can do",
        "Operations",
        "Guides",
        "Examples",
      ]) {
        await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
      }
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        "href",
        `https://forge.darkcollective.com/packs/${p.id}/`,
      );
      await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /\S/);
      // no script of its own: the module scripts are the theme and the site search
      expect(await page.locator("script:not([src])").count()).toBe(0);
      await expect(
        page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "Guides" }),
      ).toHaveAttribute("aria-current", "true");
    }
  });

  test("an operation link goes to its reference page; an external link is marked and safe", async ({
    page,
  }) => {
    await page.goto("/packs/machines/");
    const link = page.locator('ul.op-list a[href="/ops/enigma/encrypt/"]');
    await expect(link).toHaveCount(1);
    await expect(
      page.locator("ul.op-list li", { has: page.locator('a[href="/ops/enigma/encrypt/"]') }),
    ).toContainText(/\S{3,}.*\s.*\S/);
    await link.click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("enigma:encrypt");
    await page.goto("/packs/relix/");
    const external = page.locator("main a[href^='https://']");
    expect(await external.count()).toBeGreaterThan(0);
    for (const a of await external.all()) {
      await expect(a).toHaveAttribute("rel", "noopener noreferrer");
    }
    await expect(page.getByText("external site: relix.darkcollective.com")).toBeVisible();
  });
});

test.describe("the search", () => {
  test("the index file is version 2 with a guide for each guide of the packs, and used-in.json has its format", async ({
    request,
  }) => {
    const index = await (await request.get("/ops/search-index.json")).json();
    expect(index.v).toBe(2);
    expect(index.guides.map((g: { path: string }) => g.path)).toEqual(
      GUIDES.map((g) => guidePath(g.pack, g.slug)),
    );
    const usedIn = await request.get("/packs/used-in.json");
    expect(usedIn.status()).toBe(200);
    expect(usedIn.headers()["content-type"]).toContain("json");
    const file = await usedIn.json();
    expect(file.v).toBe(1);
    expect(typeof file.ops).toBe("object");
    for (const entries of Object.values(file.ops) as Record<string, unknown>[][]) {
      for (const e of entries) {
        expect(Object.keys(e).sort()).toEqual(["guide", "pack", "question", "stage", "title"]);
      }
    }
  });

  test("the box is on the pack pages and finds an operation, with no guide list when no guide matches", async ({
    page,
    request,
  }) => {
    // The query is an operation name that no guide's title, summary or question contains, taken from the built index, so it
    // does not depend on which guides exist.
    const index = (await (await request.get("/ops/search-index.json")).json()) as {
      ops: { name: string; path: string; source: string }[];
      guides: { title: string; summary: string; stages: { question: string }[] }[];
    };
    const text = index.guides
      .flatMap((g) => [g.title, g.summary, ...g.stages.map((s) => s.question)])
      .join("\n")
      .toLowerCase();
    const op = index.ops.find(
      (o) => o.source !== "core" && /^[a-z0-9]{5,}$/.test(o.name) && !text.includes(o.name),
    );
    if (op === undefined) throw new Error("every operation name occurs in a guide");
    await page.goto("/packs/");
    await box(page).fill(op.name);
    await expect(page.locator("#site-search-scope-button")).toBeVisible();
    await expect(page.locator("[data-site-search-status]")).toHaveText(/^\d+ operations? found/);
    await expect(page.locator(`[data-site-search-results] a[href="${op.path}"]`)).toBeVisible();
    await expect(page.locator("[data-site-search-guides]")).toBeHidden();
    await box(page).fill("zzzzqqqq");
    await expect(page.locator("[data-site-search-status]")).toHaveText(
      'No operations or guides match "zzzzqqqq".',
    );
  });

  test("a guide is found by its title and by a stage question, each with a link", async ({
    page,
  }) => {
    test.skip(GUIDES.length === 0, "no pack has a guide yet");
    const g = GUIDES[0];
    if (g === undefined) return;
    await page.goto("/packs/");
    await box(page).fill(g.meta.title.split(/\s+/).slice(0, 3).join(" "));
    const list = page.locator("[data-site-search-guides]");
    await expect(list.locator(`a[href="${guidePath(g.pack, g.slug)}"]`)).toBeVisible();
    await expect(page.locator("[data-site-search-status]")).toContainText("guide");
    const stage = g.stages[0];
    if (stage === undefined) return;
    await box(page).fill(stage.meta.question.split(/\s+/).slice(0, 3).join(" "));
    await expect(
      list.locator(`a[href="${guidePath(g.pack, g.slug)}#stage-1"]`).first(),
    ).toBeVisible();
    // pack: filters guides like operations
    await box(page).fill(`pack:nosuchpack ${g.meta.title.split(/\s+/)[0]}`);
    await expect(list).toBeHidden();
  });
});

test.describe("accessibility", () => {
  for (const [label, id] of THEMES) {
    test(`has no axe violations in the ${id} theme, on the index and every pack page`, async ({
      page,
    }) => {
      await openApp(page);
      await setTheme(page, label, id);
      for (const path of ["/packs/", ...PACKS.map((p) => `/packs/${p.id}/`)]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await audit(page, `${path} ${id}`);
      }
    });
  }

  test("the index and every pack page are readable at 320 px without scrolling sideways", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    for (const path of ["/packs/", ...PACKS.map((p) => `/packs/${p.id}/`)]) {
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
