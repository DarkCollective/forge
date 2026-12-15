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
// Vite wiring of the generated reference pages (UI.md section 8.2): reads the catalogue and the help
// document of @forge/ops, builds every page with src/pages/build.ts, and either writes them into the
// build output or serves them from memory in `vite dev`. All the logic is in the pure modules under
// src/pages/ (unit tested); this file only does the file and server plumbing.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type { Catalogue, HelpDoc } from "@forge/ops";
import { readPackFacts } from "@forge/packs/vite";
import {
  addToSitemap,
  buildReferencePages,
  buildSearchIndex,
  pagePackIds,
} from "./src/pages/build.js";
import type { PackPages, ReferencePage, RelixReferenceFile } from "./src/pages/build.js";
import { packGuides } from "./src/pages/content-fs.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const requireFromHere = createRequire(import.meta.url);

/** The built template page: dist/pages/ops/template/index.html (before the pages directory is removed). */
export const TEMPLATE_BUILT = join("pages", "ops", "template", "index.html");
/** The template page's source, relative to apps/web (a Vite entry, so the build hashes its assets). */
export const TEMPLATE_SOURCE = "pages/ops/template/index.html";

function readOps<T>(specifier: string): T {
  let file: string;
  try {
    file = requireFromHere.resolve(specifier);
  } catch {
    // "@forge/ops/catalogue.json" names the package "@forge/ops"; "@forge/pack-relix/help.json" names "@forge/pack-relix".
    const pkg = specifier.split("/").slice(0, 2).join("/");
    throw new Error(
      `reference pages: cannot find ${specifier}; run "npm run build -w ${pkg}" first`,
    );
  }
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

/**
 * The packs whose operations get pages: the stable packs of the build, from the same manifests the registry is generated
 * from (`packs/<id>/manifest.json`, read by the Vite pack plugin's `readPackFacts`). Each is read as its build wrote it
 * (dist/catalogue.json and dist/help.json, through the pack's package exports), so nothing of a pack enters the app bundle.
 * Only Relix has a reference file (gen/relix-reference.json).
 */
export function readPacks(): PackPages[] {
  const packsDir = join(here, "..", "..", "packs");
  const ids = pagePackIds(readPackFacts(packsDir));
  return ids.map((id) => {
    const manifest = JSON.parse(readFileSync(join(packsDir, id, "manifest.json"), "utf8")) as {
      name: string;
    };
    const pages: PackPages = {
      id,
      name: manifest.name,
      catalogue: readOps<Catalogue>(`@forge/pack-${id}/catalogue.json`),
      help: readOps<HelpDoc>(`@forge/pack-${id}/help.json`),
    };
    if (id !== "relix") return pages;
    const reference = JSON.parse(
      readFileSync(join(packsDir, "relix", "gen", "relix-reference.json"), "utf8"),
    ) as RelixReferenceFile;
    return { ...pages, reference };
  });
}

interface Inputs {
  readonly catalogue: Catalogue;
  readonly help: HelpDoc;
  readonly packs: PackPages[];
}

function readInputs(): Inputs {
  const catalogue = readOps<Catalogue>("@forge/ops/catalogue.json");
  const help = readOps<HelpDoc>("@forge/ops/help.json");
  if (help.catalogue !== catalogue.version) {
    throw new Error(
      `reference pages: help.json was built for catalogue ${help.catalogue}, catalogue.json is ${catalogue.version}; rebuild @forge/ops`,
    );
  }
  return { catalogue, help, packs: readPacks() };
}

/** The file the search index is written to, under the output directory, and the path it is served at. */
export const SEARCH_INDEX_FILE = join("ops", "search-index.json");
export const SEARCH_INDEX_PATH = "/ops/search-index.json";

/** Builds the pages for a template, and the search index of the site. */
export async function generate(
  template: string,
): Promise<{ pages: ReferencePage[]; index: string }> {
  const { catalogue, help, packs } = readInputs();
  const pages = await buildReferencePages(catalogue, help, template, packs);
  return { pages, index: JSON.stringify(buildSearchIndex(catalogue, help, packs, packGuides())) };
}

/**
 * Build: after the bundle is written, fill the built template for every page, write them under
 * dist/ops/, add them to dist/sitemap.xml and remove the template. Called by the flatten plugin before
 * it removes dist/pages (closeBundle hooks may run in parallel, so the order is made explicit there).
 */
export async function writeReferencePages(outDir: string): Promise<void> {
  const started = performance.now();
  const templateFile = join(outDir, TEMPLATE_BUILT);
  const template = readFileSync(templateFile, "utf8");
  const { pages, index } = await generate(template);
  rmSync(join(outDir, "ops"), { recursive: true, force: true });
  let bytes = 0;
  for (const page of pages) {
    const file = join(outDir, page.file);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, page.html);
    bytes += Buffer.byteLength(page.html);
  }
  writeFileSync(join(outDir, SEARCH_INDEX_FILE), index);
  bytes += Buffer.byteLength(index);
  const sitemapFile = join(outDir, "sitemap.xml");
  writeFileSync(sitemapFile, addToSitemap(readFileSync(sitemapFile, "utf8"), pages));
  rmSync(templateFile, { force: true });
  const ms = Math.round(performance.now() - started);
  console.log(`reference pages: ${pages.length} pages, ${(bytes / 1024).toFixed(0)} KiB, ${ms} ms`);
}

/** Dev: /ops/... is answered from memory with the Vite dev head (source CSS and the theme module), and the search index too. */
export function referencePagesDev(): Plugin {
  let pages: Promise<{ map: Map<string, ReferencePage>; index: string }> | null = null;
  return {
    name: "forge-reference-pages-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/ops/")) return next();
        pages ??= generate(readFileSync(join(here, TEMPLATE_SOURCE), "utf8")).then((g) => ({
          map: new Map(g.pages.map((p) => [p.path, p])),
          index: g.index,
        }));
        const normalised = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
        pages
          .then(async ({ map, index }) => {
            if (url.pathname === SEARCH_INDEX_PATH) {
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(index);
              return;
            }
            const page = map.get(normalised);
            if (page === undefined) return next();
            const html = await server.transformIndexHtml(url.pathname, page.html);
            res.statusCode = 200;
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(html);
          })
          .catch((error: unknown) => {
            pages = null;
            next(error);
          });
      });
    },
  };
}
