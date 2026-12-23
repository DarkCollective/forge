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
 * The parameter helper of `qty` (MATH.md section 9, UI-TOOLKIT.md section 3.2): tier 1 is the shared shape module, tier 2
 * asks the worker, where `parseQty` reads the text, and completion offers unit names. No kernel is imported.
 */
import { checkQty } from "../../kinds/qty/shape.js";
import { completeUnit } from "./complete.js";

/** The part of the page's helper contract that these helpers use (the page owns the types; these agree with them). */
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

export type CheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    };

export function createQtyHelper() {
  const kind = "qty";
  return {
    kind,
    /** The text of the button that opens the completion list. */
    completeLabel: "Units",
    check: (text: string): CheckResult => checkQty(text),
    async checkAsync(text: string, ctx: HelperContext, signal: AbortSignal): Promise<CheckResult> {
      if (ctx.extCheck === undefined) throw new Error("no channel to the pipeline Worker");
      const a = await ctx.extCheck({ kind, text, op: ctx.op, param: ctx.param }, signal);
      if (a.status === "ok") return { ok: true };
      // A check that cannot run rejects, and the page shows nothing.
      if (a.status === "unavailable") throw new Error(a.reason);
      return {
        ok: false,
        message: a.message,
        ...(a.line === undefined ? {} : { line: a.line }),
        ...(a.column === undefined ? {} : { column: a.column }),
      };
    },
    complete: (text: string, caret: number) => completeUnit(text, caret),
  };
}
