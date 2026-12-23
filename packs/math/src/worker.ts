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
 * The worker entry of the math pack (PACKS.md section 4.5): its vocabulary sources and its three kinds with their
 * literal tags. The globs sit here, in the pack, so that Vite transforms them here; both patterns are relative to this
 * file, which is in `src/` and, once compiled, in `dist/`. Later work packages add files under `vocab/`, `src/prims/`
 * and `src/kinds/<kind>/`; this file does not change (a new vocabulary file or primitive module is found by the globs).
 */
import { createPackProvider } from "@forge/ops";
import { registerLiteralTag } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import type { PrimitiveModule, WorkerPack } from "@forge/ops";
import { cplxKind, cplxTag } from "./kinds/cplx/kind.js";
import { matrixKind, matrixTag } from "./kinds/matrix/kind.js";
import { ratKind, ratTag } from "./kinds/rat/kind.js";
import { checkText } from "./ui/check.js";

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
    // Lowest kind first, as the tower reads (MATH.md section 5.2).
    register(ratKind as ExtKind<unknown>);
    register(cplxKind as ExtKind<unknown>);
    register(matrixKind as ExtKind<unknown>);
    registerLiteralTag(ratTag);
    registerLiteralTag(cplxTag);
    registerLiteralTag(matrixTag);
  },
  activate(host) {
    // Tier 2 of the parameter fields (UI-TOOLKIT.md section 3.5).
    for (const kind of [ratKind, cplxKind, matrixKind] as ExtKind<unknown>[]) {
      host.onExtCheck?.(kind.kind, (request) => checkText(kind, request.text));
    }
  },
};

export default pack;
