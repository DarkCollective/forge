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
 * Tier 2 of the check of an `ext` parameter, page side (UI-TOOLKIT.md section 3.5), exported by `@forge/packs/page`: the
 * `checkAsync` of a helper, asked of the bake Worker. A module of its own, as `dom.ts` is.
 */
import type { CheckResult, HelperContext } from "./index.js";

/**
 * Asks the Worker to check the text of a parameter of `kind`. A check that cannot run rejects, and the page shows
 * nothing: without a Worker to ask, or with an `unavailable` answer, whose reason `unavailable` words for the error.
 */
export async function workerCheck(
  kind: string,
  text: string,
  ctx: HelperContext,
  signal: AbortSignal,
  unavailable: (reason: string) => string = (reason) => reason,
): Promise<CheckResult> {
  if (ctx.extCheck === undefined) throw new Error("no channel to the pipeline Worker");
  const a = await ctx.extCheck({ kind, text, op: ctx.op, param: ctx.param }, signal);
  if (a.status === "ok") return { ok: true };
  if (a.status === "unavailable") throw new Error(unavailable(a.reason));
  return {
    ok: false,
    message: a.message,
    ...(a.line === undefined ? {} : { line: a.line }),
    ...(a.column === undefined ? {} : { column: a.column }),
  };
}
