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

/*
 * The worker entry of the relix pack (PACKS.md section 4.5): its vocabulary sources, its kinds, and the per-bake hook that
 * wires cancellation and the deadline to the engine (RELIX.md section 8.2). The globs sit here, in the pack, so that Vite
 * transforms them here; both patterns are relative to this file, which is in `src/` and, once compiled, in `dist/`.
 *
 * `activate` loads nothing: the engine (6 MB, 1.4 MB gzip) is fetched by the first primitive that runs it, through
 * `loadEngine` (`engine.ts`), and a bake that never reaches a `relix:` word never pays for it.
 */
import { createPackProvider } from "@forge/ops";
import type { ExtKind } from "@forge/lang";
import type { PrimitiveModule, WorkerPack } from "@forge/ops";
import { beginBake, engineIfLoaded } from "./engine.js";
import { relationKind } from "./kinds/relation/kind.js";
import { checkRelixExpr } from "./ui/check.js";
import { relixExprKind } from "./kinds/relix-expr/kind.js";

const pack: WorkerPack = {
  packApi: 1,
  provider: createPackProvider({
    fth: import.meta.glob<string>("../vocab/*.fth", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
    prims: import.meta.glob<PrimitiveModule>([
      "./prims/*.{ts,js}",
      "!./prims/*.d.ts",
      "!./prims/*.test.*",
    ]),
  }),
  registerKinds(register) {
    register(relationKind as ExtKind<unknown>);
    register(relixExprKind as ExtKind<unknown>);
  },
  activate(host) {
    host.onBake((bake) => beginBake(bake));
    // Tier 2 of `relix-expr` (RELIX.md section 2.3): answered with the engine when a bake has loaded it, never by loading it.
    host.onExtCheck?.("relix-expr", (request) => checkRelixExpr(request, engineIfLoaded()));
  },
};

export default pack;
