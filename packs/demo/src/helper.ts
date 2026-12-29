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
 * The parameter helper of `demo-tally` (UI-TOOLKIT.md section 3.2): the live check of a tally text, tier 1. It reads the
 * text with the same module the worker's `fromText` uses (`kinds/demo-tally/parse.ts`), so a text that the check accepts
 * is a text that the bake accepts.
 */
import { formatTally, parseTally } from "./kinds/demo-tally/parse.js";
import type { ParamHelper } from "@forge/packs/page";

/** The 1-based column, in code points, of a UTF-16 offset. A lone surrogate counts as one. */
export function columnOf(text: string, offset: number): number {
  return Array.from(text.slice(0, offset)).length + 1;
}

export function createTallyHelper(): ParamHelper {
  return {
    kind: "demo-tally",
    check(text) {
      const r = parseTally(text);
      if (r.ok) return { ok: true };
      return { ok: false, message: r.message, line: 1, column: columnOf(text, r.offset) };
    },
    // The canonical spelling: lower-case digits. Text that is not a tally is left as it is.
    tidy(text) {
      const r = parseTally(text);
      return r.ok ? formatTally(r.counts) : text;
    },
  };
}
