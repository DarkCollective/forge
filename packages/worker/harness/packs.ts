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

// `gate4:browser --packs` (PACKS.md section 10.3): the op vector runner against the app's own bake worker, with the packs
// of the build selected for it. `scripts/gate4-browser.mjs` builds this page with the registries of the second build
// (FORGE_PACKS_REGISTRY_DIR, from `packs:gen --internal --out-dir`) standing in for the committed ones, so `PACKS` lists
// the internal packs and the app's worker entry can load them. The merged catalogue is the core catalogue and the
// fragments of every pack, as the page merges them.
import catalogueUrl from "@forge/ops/catalogue.json?url";
import { mergeCatalogues } from "@forge/packs";
import type { CatalogueView } from "@forge/recipe";
import { createBakerClient, createWebWorkerHost, runOpVectors } from "@forge/worker";
import AppWorker from "../../../apps/web/src/bake/worker?worker";
import { PACKS } from "../../../apps/web/src/packs/registry.generated.js";

const out = document.getElementById("out") as HTMLElement;
const isolated = globalThis.crossOriginIsolated === true;
const sharedAbort = isolated && typeof SharedArrayBuffer !== "undefined";

async function start(): Promise<void> {
  const core = (await (await fetch(catalogueUrl)).json()) as Parameters<typeof mergeCatalogues>[0];
  if (PACKS.length === 0) throw new Error("the build has no packs: build it with build:internal");
  const fragments = [];
  for (const pack of PACKS) {
    const urls = await pack.fragments();
    const response = await fetch(urls.catalogue);
    if (!response.ok) throw new Error(`${pack.id}: catalogue fragment HTTP ${response.status}`);
    fragments.push((await response.json()) as typeof core);
  }
  const catalogue = mergeCatalogues(core, fragments) as unknown as CatalogueView;
  const baker = createBakerClient({
    host: () => createWebWorkerHost(() => new AppWorker()),
    cancelGraceMs: 500,
    deadlineGraceMs: 500,
  });
  const info = await baker.init({ vocabs: "all", packs: PACKS.map((p) => p.id) });
  window.__gate4 = {
    ready: true,
    crossOriginIsolated: isolated,
    sharedAbort,
    packs: info.packs,
    run: (files) => runOpVectors({ baker, catalogue, files }),
  };
  out.textContent = `ready: packs ${info.packs.join(", ")}; call window.__gate4.run(files)`;
}

start().catch((e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  window.__gate4 = { ready: true, crossOriginIsolated: isolated, sharedAbort, error: message };
  out.textContent = `error: ${message}`;
});
