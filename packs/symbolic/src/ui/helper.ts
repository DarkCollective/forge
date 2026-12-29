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
import type { ParamHelper } from "@forge/packs/page";
import { checkShape } from "../kinds/sym/shape.js";
import { completeSym } from "./complete.js";

export function createSymHelper(): ParamHelper {
  return {
    kind: "sym",
    completeLabel: "Functions and units",
    check: (text) => checkShape(text),
    // A check that cannot run rejects, and the page then shows nothing.
    async checkAsync(text, ctx, signal) {
      if (ctx.extCheck === undefined) throw new Error("no channel to the pipeline Worker");
      const answer = await ctx.extCheck(
        { kind: "sym", text, op: ctx.op, param: ctx.param },
        signal,
      );
      if (answer.status === "ok") return { ok: true };
      if (answer.status === "unavailable")
        throw new Error(`the check is unavailable: ${answer.reason}`);
      return {
        ok: false,
        message: answer.message,
        ...(answer.line !== undefined ? { line: answer.line } : {}),
        ...(answer.column !== undefined ? { column: answer.column } : {}),
      };
    },
    complete: (text, caret) => completeSym(text, caret),
  };
}
