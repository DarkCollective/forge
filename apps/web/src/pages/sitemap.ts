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
// The sitemap of the site (UI.md section 8.5). Pure: the entries in, the XML out, the same input giving the same bytes.
// vite.seo.ts finds the pages in the build output and their dates; nothing here reads the clock.
import { SITE_ORIGIN } from "./seo.js";
import { escapeText } from "./html.js";

export interface SitemapEntry {
  /** The URL path of the page, with leading and trailing slash: / or /about/ or /ops/<vocab>/<name>/. */
  readonly path: string;
  /** The date the page's source last changed, as YYYY-MM-DD; absent when it is not known. */
  readonly lastmod?: string;
}

/** The URL path of a built page file (`ops/x/index.html` is `/ops/x/`, `index.html` is `/`), or null for a file that is not a page. */
export function pathOfPageFile(file: string): string | null {
  const parts = file.split("/");
  if (parts.pop() !== "index.html") return null;
  return parts.length === 0 ? "/" : `/${parts.join("/")}/`;
}

/** Whether the head of a page asks search engines to leave it out. */
export function isNoindex(html: string): boolean {
  const head = /<head[\s\S]*?<\/head>/.exec(html)?.[0] ?? "";
  return /<meta\s[^>]*?name="robots"[^>]*?content="[^"]*noindex/.test(head);
}

/** The sitemap: one entry per page, in path order, with the date where there is one. */
export function buildSitemap(entries: readonly SitemapEntry[]): string {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const urls = sorted.map((e) => {
    const lastmod =
      e.lastmod === undefined ? "" : `    <lastmod>${escapeText(e.lastmod)}</lastmod>\n`;
    return `  <url>\n    <loc>${escapeText(SITE_ORIGIN + e.path)}</loc>\n${lastmod}  </url>\n`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("")}</urlset>\n`;
}
