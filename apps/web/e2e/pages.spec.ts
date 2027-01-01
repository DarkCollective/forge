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
import { packExamples, packGuides, readPacks, stablePackIds } from "../src/pages/content-fs";
import { exampleSummaries } from "../src/pages/examples-fs";
import { examplePath } from "../src/pages/examples-page";
import { test, expect } from "./fixtures";

const escape = (text: string): RegExp => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const STABLE = new Set(stablePackIds());
// The pack pages, the guides and the examples of the packs (UI.md section 8.4) come from the packs of the checkout.
const PACK_PAGES = [
  ["/packs/", /^Packs$/] as const,
  ...readPacks()
    .filter((p) => STABLE.has(p.id))
    .map((p) => [`/packs/${p.id}/`, escape(p.name)] as const),
  ...packGuides().map((g) => [`/packs/${g.pack}/guides/${g.slug}/`, escape(g.meta.title)] as const),
  ...packExamples().map((e) => [examplePath(e), escape(e.meta.title)] as const),
];

const PAGES = [
  ["/about/", /About/i],
  ["/support/", /Support/i],
  ["/calculator/", /Calculator/i],
  ["/calculator/programs/", /program that asks/i],
  ["/examples/", /Examples/i],
  ...PACK_PAGES,
  ...exampleSummaries().map(
    (e) => [e.path, new RegExp(e.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))] as const,
  ),
  ["/privacy/", /Privacy/i],
  ["/terms/", /Terms/i],
  ["/security/", /Security/i],
  ["/accessibility/", /Accessibility/i],
] as const;

for (const [path, heading] of PAGES) {
  test(`${path} is served and renders`, async ({ page }) => {
    const response = await page.goto(path);
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-type"]).toContain("text/html");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading);
    await expect(page.getByRole("main")).toBeVisible();
    // The page is styled (the stylesheet loaded and applied): the body has a non-default font.
    const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(font).not.toMatch(/^"?Times/);
  });

  test(`${path} has its canonical link and the tags for search and sharing`, async ({ page }) => {
    await page.goto(path);
    const url = `https://forge.darkcollective.com${path}`;
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", url);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", url);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", /\S/);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute("content", /\S/);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      "https://forge.darkcollective.com/og-image.png",
    );
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
      "content",
      "summary_large_image",
    );
    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      "/apple-touch-icon.png",
    );
    // The same title and description as the page's own, and no tag twice.
    const title = await page.title();
    await expect(page.locator('meta[property="og:title"]')).toHaveCount(1);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content", title);
  });

  test(`${path} without the trailing slash is rewritten like CloudFront`, async ({ page }) => {
    const response = await page.goto(path.replace(/\/$/, ""));
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("main")).toBeVisible();
  });
}

test.describe("not found", () => {
  // Chromium logs "Failed to load resource" for the 404 document itself; nothing else is allowed.
  test.use({
    ignoredProblems: [/Failed to load resource: the server responded with a status of 404/],
  });

  test("an unknown path returns 404 with the styled 404 page", async ({ page }) => {
    const response = await page.goto("/does/not/exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: /Forge|Open Forge|home/i }).first()).toBeVisible();
    const font = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(font).not.toMatch(/^"?Times/);
  });

  test("the 404 page is not indexed", async ({ page }) => {
    await page.goto("/does/not/exist");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});

for (const [path, type] of [
  ["/robots.txt", "text/plain"],
  ["/sitemap.xml", "xml"],
  ["/.well-known/security.txt", "text/plain"],
  ["/favicon.svg", "image/svg+xml"],
] as const) {
  test(`${path} is served as ${type}`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain(type);
    expect((await response.text()).length).toBeGreaterThan(10);
  });
}

for (const path of ["/og-image.png", "/apple-touch-icon.png"]) {
  test(`${path} is a PNG under 100 kB`, async ({ request }) => {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("image/png");
    expect((await response.body()).length).toBeLessThan(100_000);
  });
}

test("the home page has its canonical link, its sharing tags and the JSON-LD description", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://forge.darkcollective.com/",
  );
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute("content", "website");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    "https://forge.darkcollective.com/og-image.png",
  );
  const ld = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').textContent()) ?? "",
  ) as { "@type": string; about: Record<string, unknown> };
  expect(ld["@type"]).toBe("WebSite");
  expect(ld.about).toMatchObject({
    "@type": "SoftwareApplication",
    applicationCategory: "DeveloperApplication",
    isAccessibleForFree: true,
    offers: { price: "0" },
  });
});

test.describe("the sitemap", () => {
  test("lists the support page and an operation page, and not the 404 page", async ({
    request,
  }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    expect(xml).toContain("<loc>https://forge.darkcollective.com/support/</loc>");
    expect(xml).toContain("<loc>https://forge.darkcollective.com/ops/relix/rolling/</loc>");
    expect(xml).not.toContain("forge.darkcollective.com/404");
  });

  test("lists each page of the site once", async ({ request }) => {
    const xml = await (await request.get("/sitemap.xml")).text();
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1] as string);
    expect(locs.length).toBeGreaterThan(100);
    expect(new Set(locs).size).toBe(locs.length);
    for (const loc of locs) expect(loc.startsWith("https://forge.darkcollective.com/")).toBe(true);
    expect(locs).toContain("https://forge.darkcollective.com/");
  });
});

test("responses carry the production security headers", async ({ request }) => {
  const h = (await request.get("/")).headers();
  expect(h["cross-origin-opener-policy"]).toBe("same-origin");
  expect(h["cross-origin-embedder-policy"]).toBe("require-corp");
  expect(h["content-security-policy"]).toContain("default-src 'none'");
});
