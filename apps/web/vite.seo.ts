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
// Vite wiring of the search tags and the sitemap (UI.md section 8.5). `seoHead` adds the Open Graph, Twitter and theme tags
// (src/pages/seo.ts) to every hand-written page that has a canonical link; the generated pages get them in their template
// fill. `writeSitemap` lists the pages of the finished build, so a new page is in the sitemap without anyone adding it.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { addSeoTags } from "./src/pages/seo.js";
import { buildSitemap, isNoindex, pathOfPageFile } from "./src/pages/sitemap.js";
import type { SitemapEntry } from "./src/pages/sitemap.js";

const here = fileURLToPath(new URL(".", import.meta.url));

export function seoHead(): Plugin {
  return {
    name: "forge-seo-head",
    transformIndexHtml: { order: "pre", handler: (html: string) => addSeoTags(html) },
  };
}

/** The built pages, as paths relative to the output directory: every index.html outside the assets. */
function builtPageFiles(outDir: string, dir = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(outDir, dir)).sort()) {
    const rel = dir === "" ? name : `${dir}/${name}`;
    if (rel === "assets" || rel === "pages") continue;
    if (statSync(join(outDir, rel)).isDirectory()) out.push(...builtPageFiles(outDir, rel));
    else if (name === "index.html") out.push(rel);
  }
  return out;
}

/**
 * The source file that a built page comes from, when there is one in git: the home page's index.html, or the page's own
 * pages/<path>/index.html (the static pages and the committed example and guide pages). The operation pages and the pack
 * pages are made at build time from data of other packages, so they have none.
 */
function sourceOf(path: string): string | null {
  const file = path === "/" ? "index.html" : `pages${path}index.html`;
  return existsSync(join(here, file)) ? file : null;
}

/** The date (YYYY-MM-DD) of the last commit that changed a file, or undefined when git does not know it (no git, not committed). */
function lastCommitDate(file: string): string | undefined {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%cs", "--", file], {
      cwd: here,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : undefined;
  } catch {
    return undefined;
  }
}

/** Writes outDir/sitemap.xml: every page of the build that is not marked noindex. Returns the number of pages. */
export function writeSitemap(outDir: string): number {
  const entries: SitemapEntry[] = [];
  for (const file of builtPageFiles(outDir)) {
    const path = pathOfPageFile(file);
    if (path === null) continue;
    if (isNoindex(readFileSync(join(outDir, file), "utf8"))) continue;
    const source = sourceOf(path);
    const lastmod = source === null ? undefined : lastCommitDate(source);
    entries.push(lastmod === undefined ? { path } : { path, lastmod });
  }
  writeFileSync(join(outDir, "sitemap.xml"), buildSitemap(entries));
  console.log(`sitemap: ${entries.length} pages`);
  return entries.length;
}
