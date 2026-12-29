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
 * The parameter helper of `ext{sym}` (UI-TOOLKIT.md section 3.2): tier 1 from the parser module, tier 2 asked of the bake
 * Worker, and completion.
 */
import { workerCheck } from "@forge/packs/page";
import type { ParamHelper } from "@forge/packs/page";
import { checkShape } from "../kinds/sym/shape.js";
import { completeSym } from "./complete.js";

export function createSymHelper(): ParamHelper {
  return {
    kind: "sym",
    completeLabel: "Functions and units",
    check: (text) => checkShape(text),
    checkAsync: (text, ctx, signal) =>
      workerCheck("sym", text, ctx, signal, (reason) => `the check is unavailable: ${reason}`),
    complete: (text, caret) => completeSym(text, caret),
  };
}
