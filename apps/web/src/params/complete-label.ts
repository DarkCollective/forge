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
 * What the completions of an ext field are about (UI-TOOLKIT.md section 3.4): the columns of the data, or something else
 * that the helper names with `completeLabel`.
 */
import type { ParamHelper } from "../packs/page-types.js";

/** The most characters (code points) of a `completeLabel`. */
export const COMPLETE_LABEL_MAX = 40;

export type Completes =
  /** The helper has no completion. */
  | { readonly kind: "none" }
  /** Columns: the columns line, the Run offer, the row count and the Columns button. */
  | { readonly kind: "columns" }
  /** Anything else: only a button with these words. */
  | { readonly kind: "labelled"; readonly label: string };

/** A helper is pack code: a `completeLabel` that is not a short string with something in it counts as absent. */
export function completesWith(helper: ParamHelper | undefined): Completes {
  if (helper?.complete === undefined) return { kind: "none" };
  const label: unknown = helper.completeLabel;
  if (typeof label !== "string" || label.trim() === "" || [...label].length > COMPLETE_LABEL_MAX) {
    return { kind: "columns" };
  }
  return { kind: "labelled", label };
}
