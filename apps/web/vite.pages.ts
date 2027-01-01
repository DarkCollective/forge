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
import { generatedPageEntries } from "./src/pages/content-fs.js";
import { listExamples } from "./src/pages/examples-fs.js";

// Extra HTML entry points of the build (UI.md section 2.3). Owned by the "site pages" work package:
// it adds one line per page, key = output name, value = path of the page's index.html relative to
// apps/web. The shell's vite.config.ts feeds this to rollup.
//
// The examples (UI.md section 8.3) are not listed here by hand: every directory pages/examples/<slug>/ with an
// example.json is an entry, `examples/<slug>`, whose page is the generated pages/examples/<slug>/index.html. The
// flatten plugin of vite.config.ts moves dist/pages/examples/<slug>/ to dist/examples/<slug>/ like the other pages.
const examplePages: Record<string, string> = Object.fromEntries(
  listExamples().map((slug) => [`examples/${slug}`, `./pages/examples/${slug}/index.html`]),
);

// The examples and the guides of the packs (UI.md section 8.4) are entries too, `packs/<id>/{guides,examples}/<slug>`, found from
// the generated directories under pages/packs/ whose pack is in the build. A directory of a pack that is not in the build is
// skipped with a warning (the unit test fails on it as an orphan).
const packPages = generatedPageEntries();
for (const warning of packPages.warnings) console.warn(`vite.pages: ${warning}`);

export const pageInputs: Record<string, string> = {
  about: "./pages/about/index.html",
  support: "./pages/support/index.html",
  calculator: "./pages/calculator/index.html",
  "calculator/programs": "./pages/calculator/programs/index.html",
  examples: "./pages/examples/index.html",
  ...examplePages,
  ...packPages.entries,
  privacy: "./pages/privacy/index.html",
  terms: "./pages/terms/index.html",
  security: "./pages/security/index.html",
  accessibility: "./pages/accessibility/index.html",
  notFound: "./pages/404/index.html",
};

// The template of the generated operation reference pages (UI.md section 8.2). It is built like a page,
// so its stylesheets and script get hashed names, but it is not one: vite.reference.ts fills it in for
// each operation under dist/ops/ and removes it. Kept apart from pageInputs because it is not moved.
export const referenceTemplateInput: Record<string, string> = {
  opsTemplate: "./pages/ops/template/index.html",
};
