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
import { beginFlBake, setFlHost } from "./fl-bridge/batch.js";
import { recordOrigin } from "./fl-bridge/origins.js";
import { forgetRelations, rememberRelation, rememberedAt } from "./kinds/relation/columns.js";
import { relationKind } from "./kinds/relation/kind.js";
import type { RelationNode } from "./kinds/relation/node.js";
import { countRows, prepareColumns, setTabHost } from "./session.js";
import { checkRelixExpr } from "./ui/check.js";
import { IMPORT_KIND } from "./import/wire.js";
import { answerImport } from "./import/worker-import.js";
import { answerView } from "./view/worker-view.js";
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
    // R9b. The runtime FL runs in, and the catalogue the `fl.*` functions are exposed from (RELIX.md section 6).
    setFlHost({ runtime: host.runtime, catalogue: host.catalogue });
    // The runtime that reads the input tabs a `tab` leaf names (RELIX.md sections 3.1 and 7.4).
    setTabHost(host.runtime);
    host.onBake((bake) => {
      forgetRelations();
      beginFlBake();
      return beginBake(bake);
    });
    // R8. A step that leaves a relation reports its columns from the engine's analysis, without running the query. The
    // engine is loaded here, by a relation, and by nothing else on account of a schema (RELIX.md RQ2, section 2.2).
    host.onStepOutput?.("relation", async (payload, context) => {
      rememberRelation(context.paths, payload as RelationNode);
      // The innermost step that left the relation built it: where an FL error in its clauses is reported (section 7.5).
      const innermost = context.paths[0];
      if (innermost !== undefined) recordOrigin(payload as RelationNode, innermost);
      await prepareColumns(payload as RelationNode);
    });
    // RQ2: the rows of a step's relation, counted on request by a count query under the limits of section 8.1.
    host.onExtCount?.("relation", (request, context) => {
      const node = rememberedAt(request.path);
      if (node === undefined) return { status: "unavailable", reason: "no-value" };
      return countRows(node, context);
    });
    // Tier 2 of `relix-expr` (RELIX.md section 2.3): answered with the engine when a bake has loaded it, never by loading it.
    // R7a: "View as Relix" is printed here, where the engine is, and never competes with a bake (`ext.view`).
    host.onExtView?.("relix", answerView);
    // R7b: "Import Relix" parses and decomposes a script here, where the engine is (`ext.view`, kind `relix-import`).
    host.onExtView?.(IMPORT_KIND, answerImport);
    host.onExtCheck?.("relix-expr", (request) => checkRelixExpr(request, engineIfLoaded()));
  },
};

export default pack;
