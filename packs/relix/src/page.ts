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
 * page imports no engine. The reference pages of the help dialog are a file that the page fetches when help is first asked
 * for (`help/pages.ts`), not a chunk of the page.
 */
import type { CheckResult, PagePack, ParamHelper } from "@forge/packs/page";
import { checkShape } from "./kinds/relix-expr/shape.js";
import { fragmentShapeOf } from "./fragments/lookup.js";
import { inlineTableFormat } from "./grid/inline-table.js";
import { FL_FUNCTION_NAMES } from "./fl-bridge/names.generated.js";
import { completeRelixExpr } from "./ui/complete.js";
import { createRelationViewer } from "./viewer.js";
import { createRelixImporter } from "./import/page-import.js";
import { createRelixTextView } from "./view/text-view.js";
import { createHelpPages } from "./help/pages.js";

export function createExprHelper(): ParamHelper {
  return {
    kind: "relix-expr",
    check(text) {
      const r = checkShape(text);
      return r.ok
        ? { ok: true }
        : { ok: false, message: r.message, line: r.line, column: r.column };
    },
    // Tier 2 (RELIX.md section 2.3): the engine's own parser, reached through the bake Worker. A parameter that is not one of
    // the operator table's has no shape and nothing to ask. A check that cannot run rejects, and the page shows nothing.
    async checkAsync(text, ctx, signal): Promise<CheckResult> {
      if (fragmentShapeOf(ctx.op, ctx.param) === undefined) return { ok: true };
      if (ctx.extCheck === undefined) throw new Error("no channel to the pipeline Worker");
      const inputs = (ctx.inputs ?? [])
        .filter((i) => i.schema !== undefined)
        .map((i) => ({ name: i.name, schema: i.schema }));
      const answer = await ctx.extCheck(
        {
          kind: "relix-expr",
          text,
          op: ctx.op,
          param: ctx.param,
          ...(inputs.length > 0 ? { inputs } : {}),
        },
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
    complete(text, caret, ctx) {
      // The page's own list of `fl.*` names wins (HelperContext.flFunctions); none given, the core catalogue's (R9a).
      return completeRelixExpr(text, caret, {
        ...ctx,
        flFunctions: ctx.flFunctions ?? FL_FUNCTION_NAMES,
      });
    },
    // Whitespace at the ends is not part of a clause.
    tidy: (text) => text.trim(),
    // The rows of `inline` are a table; every other `relix-expr` is a clause. `inline` is a source, so the operator table of
    // `fragmentShapeOf` does not have it.
    grid: (ctx) =>
      ctx.op === "relix:inline" && ctx.param === "table" ? inlineTableFormat : undefined,
  };
}

const pack: PagePack = {
  packApi: 1,
  viewers: { relation: createRelationViewer },
  helpers: { "relix-expr": createExprHelper },
  textViews: { relix: createRelixTextView },
  textImporters: { relix: createRelixImporter },
  helpPages: { relix: () => createHelpPages() },
};

export default pack;
