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
import { defineConfig } from "vite";
import { packRegistryOverride } from "../../../apps/web/vite.pack-registry.js";

declare const process: { env: Record<string, string | undefined> };

// The harness page of Gate 2 (G2-5). `scripts/gate2-browser.mjs` adds the COOP and COEP headers
// (or not) when it starts the server. Primitive modules are lazy chunks, which a worker can only
// load as an ES module.
//
// `gate4:browser --packs` builds the page `packs.html` instead (it sets FORGE_PACKS_REGISTRY_DIR, the directory that
// `packs:gen --internal --out-dir` wrote the registries of the second build into): the app's own bake worker with the
// internal packs. Without it the harness has no pack code at all.
const registryDir = process.env["FORGE_PACKS_REGISTRY_DIR"];

export default defineConfig({
  base: "./",
  worker: { format: "es", plugins: () => [packRegistryOverride(registryDir)] },
  plugins: [packRegistryOverride(registryDir)],
  build: {
    target: "es2022",
    ...(registryDir === undefined
      ? {}
      : { rollupOptions: { input: new URL("./packs.html", import.meta.url).pathname } }),
  },
});
