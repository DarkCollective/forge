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
 * The page entry of the relix pack (PACKS.md section 4.5): the viewer of `relation` and the tier-1 parameter helper of
 * `relix-expr`. The helper reads the text with the module the worker's `fromText` uses (`kinds/relix-expr/shape.ts`), so a
 * text it accepts is a text the bake accepts at tier 1; the engine's own syntax check (tier 2, R5b) is the worker's. The
 * page imports no engine.
 */
import type { PagePack, ParamHelper } from "./page-types.js";
import { checkShape } from "./kinds/relix-expr/shape.js";
import { createRelationViewer } from "./viewer.js";

export function createExprHelper(): ParamHelper {
  return {
    kind: "relix-expr",
    check(text) {
      const r = checkShape(text);
      return r.ok
        ? { ok: true }
        : { ok: false, message: r.message, line: r.line, column: r.column };
    },
    // Whitespace at the ends is not part of a clause.
    tidy: (text) => text.trim(),
  };
}

const pack: PagePack = {
  packApi: 1,
  viewers: { relation: createRelationViewer },
  helpers: { "relix-expr": createExprHelper },
};

export default pack;
