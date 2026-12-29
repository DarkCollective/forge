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
 * The parameter helpers of `rat`, `cplx` and `matrix` (MATH.md section 9, UI-TOOLKIT.md section 3.2): tier 1 is the
 * shared shape module; tier 2 asks the worker, where the kind's own `fromText` reads the text. No kernel is imported.
 */
import { checkCplx, checkMatrix, checkRat } from "../../kinds/shape.js";
import type { Shape } from "../../kinds/shape.js";
import { matrixFormat } from "./matrix-grid.js";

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

function helper(kind: string, check: (text: string) => Shape) {
  return {
    kind,
    check: (text: string): CheckResult => check(text),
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
  };
}

export const createRatHelper = () => helper("rat", checkRat);
export const createCplxHelper = () => helper("cplx", checkCplx);
export const createMatrixHelper = () => ({
  ...helper("matrix", checkMatrix),
  grid: () => matrixFormat,
});
