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
 * Worker, and completion. A pack never imports the app, so the types below are its own copy of the ones the page declares
 * (`apps/web/src/packs/page-types.ts`); they agree structurally.
 */
import { checkShape } from "../kinds/sym/shape.js";
import { completeSym } from "./complete.js";
import type { Completion } from "./complete.js";

export type CheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    };

export interface HelperContext {
  readonly op: string;
  readonly param: string;
  readonly extCheck?: (
    request: { kind: string; text: string; op: string; param: string },
    signal: AbortSignal,
  ) => Promise<
    | { readonly status: "ok" }
    | {
        readonly status: "invalid";
        readonly message: string;
        readonly line?: number;
        readonly column?: number;
      }
    | { readonly status: "unavailable"; readonly reason: string }
  >;
}

export interface ParamHelper {
  readonly kind: string;
  /** The name of the button that opens the completion list. */
  readonly completeLabel?: string;
  check(text: string, ctx: HelperContext): CheckResult;
  checkAsync?(text: string, ctx: HelperContext, signal: AbortSignal): Promise<CheckResult>;
  complete?(text: string, caret: number, ctx: HelperContext): readonly Completion[];
}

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
