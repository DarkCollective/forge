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
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { forgePacks } from "@forge/packs/vite";
import { defineConfig, type Plugin } from "vite";
import { pageInputs, referenceTemplateInput } from "./vite.pages.js";
import { packRegistryOverride } from "./vite.pack-registry.js";
import { referencePagesDev, writeReferencePages } from "./vite.reference.js";
import { packPagesDev, packsTemplateInput, writePackPages } from "./vite.packs.js";
import { seoHead, writeSitemap } from "./vite.seo.js";

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

// Vite writes an HTML entry at its path relative to the root, so the static pages land in
// dist/pages/<name>/index.html. CloudFront needs them at the root: dist/<name>/index.html, and
// dist/404.html for the error response. This moves them after the bundle is written. Their asset
// URLs are already absolute (/assets/...), so they keep working from any depth. It then writes the
// generated operation pages (vite.reference.ts) from the built template, which it removes with dist/pages. The sitemap is
// written last, from the pages that are there (vite.seo.ts).
// Dev: the pages are at /pages/<name>/ (e.g. http://localhost:5173/pages/about/); /404.html is
// only served by CloudFront and by `vite preview` of the built dist.
function flattenPages(outDir: string): Plugin {
  return {
    name: "forge-flatten-pages",
    apply: "build",
    async closeBundle() {
      const pagesDir = join(outDir, "pages");
      if (!existsSync(pagesDir)) return;
      for (const name of Object.keys(pageInputs)) {
        const from = join(pagesDir, name === "notFound" ? "404" : name, "index.html");
        const to =
          name === "notFound" ? join(outDir, "404.html") : join(outDir, name, "index.html");
        mkdirSync(dirname(to), { recursive: true });
        renameSync(from, to);
      }
      // The reference pages are written from the built template before dist/pages goes away.
      await writeReferencePages(outDir);
      // The pack pages and used-in.json come after: the generated guide and example pages are already at dist/packs/.
      writePackPages(outDir);
      // The sitemap lists the finished build: every page that is not marked noindex.
      writeSitemap(outDir);
      rmSync(pagesDir, { recursive: true, force: true });
    },
  };
}

// Packs (PACKS.md section 3): `forgePacks()` attributes the chunks of each pack, fails the build on a static import from
// core into packs/ (`core-imports-pack`) or on an internal pack in a production build (`channel-production`), and writes
// reports/packs.json (not deployed, ignored by git). It runs in the page build and, for the bake and console workers, in
// the worker build.
const packsDir = here("../../packs");

// The second build (PACKS.md section 3.6): `FORGE_PACKS_INTERNAL=1` selects the internal packs, `FORGE_WEB_OUT` names an
// output directory other than `dist`, and `FORGE_PACKS_REGISTRY_DIR` names the directory that `packs:gen --out-dir`
// wrote the two registries into, which then stand in for the committed ones. `npm run build:internal -w @forge/web`
// sets all three. The committed registries stay the production selection.
const INTERNAL = process.env["FORGE_PACKS_INTERNAL"] === "1";
const OUT_DIR = process.env["FORGE_WEB_OUT"] ?? "dist";
const REGISTRY_DIR =
  process.env["FORGE_PACKS_REGISTRY_DIR"] === undefined
    ? undefined
    : resolve(process.env["FORGE_PACKS_REGISTRY_DIR"]);

// The catalogue, help and checks fragments of a pack are fetched at run time, so each must be an emitted file: Vite
// inlines a small `?url` asset as a `data:` URL, which `connect-src 'self'` refuses. Nothing else is changed.
const PACK_FRAGMENT = /\/packs\/[^/]+\/dist\/(?:catalogue|help|checks)\.json$/;
function assetsInlineLimit(file: string): boolean | undefined {
  return PACK_FRAGMENT.test(file.replaceAll("\\", "/")) ? false : undefined;
}

const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// Production rules that shape this file (UI.md section 4): no inline scripts or styles, workers are
// separate files (`?worker`, never `?worker&inline`), everything comes from our own origin.
export default defineConfig({
  base: "/",
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    assetsInlineLimit,
    target: "es2022",
    rollupOptions: {
      input: {
        main: here("./index.html"),
        ...Object.fromEntries(
          Object.entries({ ...pageInputs, ...referenceTemplateInput, ...packsTemplateInput }).map(
            ([name, file]) => [name, here(file)],
          ),
        ),
      },
    },
  },
  // Primitive modules are lazy chunks, which a module worker can only load as ES modules.
  worker: {
    format: "es",
    plugins: () => [packRegistryOverride(REGISTRY_DIR), forgePacks({ packsDir, side: "worker" })],
  },
  plugins: [
    packRegistryOverride(REGISTRY_DIR),
    seoHead(),
    flattenPages(here(`./${OUT_DIR}`)),
    referencePagesDev(),
    packPagesDev(),
    forgePacks({
      packsDir,
      reportPath: here(INTERNAL ? "./reports/packs-internal.json" : "./reports/packs.json"),
    }),
  ],
  // The same isolation headers as production, so SharedArrayBuffer cancellation works in `npm run dev`.
  server: { headers: ISOLATION_HEADERS },
  preview: { headers: ISOLATION_HEADERS },
});
