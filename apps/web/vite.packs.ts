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
// Vite wiring of the pack pages (UI.md section 8.4): `/packs/`, `/packs/<id>/` and `/packs/used-in.json`. Built like the
// reference pages (vite.reference.ts): the pages are filled at build from a template and nothing of them is committed; in
// `vite dev` they are served from memory. The guide and example pages are generated and committed (they are Vite entries,
// vite.pages.ts), so the build only adds their lines to the sitemap. All the logic is in src/pages/ (unit tested).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { USED_IN_FILE, USED_IN_PATH, addToSitemap, buildUsedIn } from "./src/pages/build.js";
import type { ReferencePage } from "./src/pages/build.js";
import { CONTENT_ROOTS, listPackExamples, listPackGuides } from "./src/pages/content-fs.js";
import { readPackExample, readPackGuide } from "./src/pages/content-fs.js";
import { buildPackPages, packFacts, packSitemapPaths } from "./src/pages/packs-page.js";
import type { PackContent } from "./src/pages/packs-page.js";
import { readPacks } from "./vite.reference.js";

const here = fileURLToPath(new URL(".", import.meta.url));

/** The built template page: dist/pages/packs/_template/index.html (before the pages directory is removed). */
export const PACKS_TEMPLATE_BUILT = join("pages", "packs", "_template", "index.html");
/** The template page's source, relative to apps/web (a Vite entry, so the build hashes its assets). */
export const PACKS_TEMPLATE_SOURCE = "pages/packs/_template/index.html";
/** The Vite entry of the template; the flatten plugin does not move it, the packs plugin fills it. */
export const packsTemplateInput: Record<string, string> = {
  packsTemplate: `./${PACKS_TEMPLATE_SOURCE}`,
};

/** The stable packs of the build with their manifests, catalogues, guides and examples. */
export function readPackContent(): PackContent[] {
  return readPacks().map((p) => {
    const manifest = JSON.parse(
      readFileSync(join(CONTENT_ROOTS.packsDir, p.id, "manifest.json"), "utf8"),
    ) as unknown;
    return {
      facts: packFacts(manifest),
      catalogue: p.catalogue,
      help: p.help,
      guides: listPackGuides(CONTENT_ROOTS, p.id).map((s) => readPackGuide(CONTENT_ROOTS, p.id, s)),
      examples: listPackExamples(CONTENT_ROOTS, p.id).map((s) =>
        readPackExample(CONTENT_ROOTS, p.id, s),
      ),
    };
  });
}

/** The pages and the file of the operations that guides use, from a template. */
export function generatePacks(template: string): {
  pages: ReferencePage[];
  usedIn: string;
  paths: string[];
} {
  const packs = readPackContent();
  return {
    pages: buildPackPages(template, packs),
    usedIn: JSON.stringify(buildUsedIn(packs.flatMap((p) => p.guides))),
    paths: packSitemapPaths(packs),
  };
}

/**
 * Build: after the bundle is written and the generated pages are flattened to dist/packs/, fill the built template for the
 * index and every pack, write used-in.json, add the pages, the guides and the pack examples to dist/sitemap.xml. Called by the
 * flatten plugin before it removes dist/pages (which holds the template).
 */
export function writePackPages(outDir: string): void {
  const started = performance.now();
  const template = readFileSync(join(outDir, PACKS_TEMPLATE_BUILT), "utf8");
  const { pages, usedIn, paths } = generatePacks(template);
  let bytes = 0;
  for (const page of pages) {
    const file = join(outDir, page.file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, page.html);
    bytes += Buffer.byteLength(page.html);
  }
  writeFileSync(join(outDir, USED_IN_FILE), usedIn);
  bytes += Buffer.byteLength(usedIn);
  const sitemapFile = join(outDir, "sitemap.xml");
  writeFileSync(
    sitemapFile,
    addToSitemap(
      readFileSync(sitemapFile, "utf8"),
      paths.map((path) => ({ path })),
    ),
  );
  rmSync(join(outDir, PACKS_TEMPLATE_BUILT), { force: true });
  const ms = Math.round(performance.now() - started);
  console.log(`pack pages: ${pages.length} pages, ${(bytes / 1024).toFixed(0)} KiB, ${ms} ms`);
}

/** Dev: /packs/ and /packs/<id>/ are answered from memory with the Vite dev head, and /packs/used-in.json too. */
export function packPagesDev(): Plugin {
  let made: Promise<{ map: Map<string, ReferencePage>; usedIn: string }> | null = null;
  return {
    name: "forge-pack-pages-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/packs/")) return next();
        made ??= Promise.resolve().then(() => {
          const g = generatePacks(readFileSync(join(here, PACKS_TEMPLATE_SOURCE), "utf8"));
          return { map: new Map(g.pages.map((p) => [p.path, p])), usedIn: g.usedIn };
        });
        made
          .then(async ({ map, usedIn }) => {
            if (url.pathname === USED_IN_PATH) {
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(usedIn);
              return;
            }
            const normalised = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
            const page = map.get(normalised);
            if (page === undefined) return next();
            const html = await server.transformIndexHtml(url.pathname, page.html);
            res.statusCode = 200;
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(html);
          })
          .catch((error: unknown) => {
            made = null;
            next(error);
          });
      });
    },
  };
}
