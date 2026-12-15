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
import { describe, expect, test } from "vitest";
import { SITE_ORIGIN, addSeoTags, headTags, readHead, seoTags } from "./seo.js";
import { buildSitemap, isNoindex, pathOfPageFile } from "./sitemap.js";

const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      name="description"
      content="Tom &amp; Jerry &quot;quoted&quot;."
    />
    <link rel="canonical" href="${SITE_ORIGIN}/about/" />
    <title>About &amp; more | Forge</title>
  </head>
  <body></body>
</html>`;

describe("the tags for search and sharing", () => {
  const parts = { title: "T <1>", description: 'D "q"', canonical: `${SITE_ORIGIN}/x/` };

  test("hold the title, description, URL, image, card and theme colours, escaped", () => {
    const tags = seoTags(parts);
    expect(tags).toContain('<meta property="og:title" content="T &lt;1&gt;" />');
    expect(tags).toContain('<meta property="og:description" content="D &quot;q&quot;" />');
    expect(tags).toContain(`<meta property="og:url" content="${SITE_ORIGIN}/x/" />`);
    expect(tags).toContain(`content="${SITE_ORIGIN}/og-image.png"`);
    expect(tags).toContain('<meta property="og:image:width" content="1200" />');
    expect(tags).toContain('<meta property="og:image:height" content="630" />');
    expect(tags).toContain('<meta property="og:type" content="article" />');
    expect(tags).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(tags).toContain('content="#f4f1ea" media="(prefers-color-scheme: light)"');
    expect(tags).toContain('content="#121417" media="(prefers-color-scheme: dark)"');
    expect(tags).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"');
  });

  test("a head built for a generated page has the title, the description and the canonical link", () => {
    const head = headTags(parts);
    expect(head).toContain("<title>T &lt;1&gt;</title>");
    expect(head).toContain(`<link rel="canonical" href="${SITE_ORIGIN}/x/" />`);
    expect(head).toContain('<meta name="description" content="D &quot;q&quot;" />');
  });

  test("a hand-written head is read back as the text it shows, even when a formatter wrapped its tags", () => {
    expect(readHead(PAGE)).toEqual({
      title: "About & more | Forge",
      description: 'Tom & Jerry "quoted".',
      canonical: `${SITE_ORIGIN}/about/`,
      type: "article",
    });
  });

  test("are added once, after the canonical link, and not to a page without one", () => {
    const once = addSeoTags(PAGE);
    expect(once).toContain('<meta property="og:title" content="About &amp; more | Forge" />');
    expect(once.indexOf('rel="canonical"')).toBeLessThan(once.indexOf("og:title"));
    expect(addSeoTags(once)).toBe(once);
    const bare = "<head><title>T</title></head>";
    expect(addSeoTags(bare)).toBe(bare);
  });

  test("mark only the home page as a website", () => {
    const home = PAGE.replace("/about/", "/");
    expect(readHead(home)?.type).toBe("website");
  });
});

describe("the sitemap", () => {
  test("lists the entries in path order, with a date only where there is one", () => {
    const xml = buildSitemap([
      { path: "/support/", lastmod: "2026-12-15" },
      { path: "/" },
      { path: "/ops/a/b/" },
    ]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual([`${SITE_ORIGIN}/`, `${SITE_ORIGIN}/ops/a/b/`, `${SITE_ORIGIN}/support/`]);
    expect(xml.match(/<lastmod>/g)).toHaveLength(1);
    expect(xml).toContain("<lastmod>2026-12-15</lastmod>");
  });

  test("is the same for the same entries, whatever their order", () => {
    const a = buildSitemap([{ path: "/a/" }, { path: "/b/" }]);
    expect(buildSitemap([{ path: "/b/" }, { path: "/a/" }])).toBe(a);
  });

  test("a page file gives its URL path; other files give none", () => {
    expect(pathOfPageFile("index.html")).toBe("/");
    expect(pathOfPageFile("about/index.html")).toBe("/about/");
    expect(pathOfPageFile("ops/relix/rolling/index.html")).toBe("/ops/relix/rolling/");
    expect(pathOfPageFile("404.html")).toBeNull();
    expect(pathOfPageFile("ops/search-index.json")).toBeNull();
  });

  test("a page marked noindex is left out", () => {
    expect(isNoindex('<head><meta name="robots" content="noindex, follow" /></head>')).toBe(true);
    expect(isNoindex('<head><meta name="robots" content="index" /></head>')).toBe(false);
    expect(isNoindex("<head></head>")).toBe(false);
  });
});
