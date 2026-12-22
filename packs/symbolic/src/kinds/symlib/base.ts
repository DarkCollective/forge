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
 * The base library `symlib:base` (MATH.md section 7.2): the function table, the simplification rules and the numeric
 * folding hooks of the kernel, as a `symlib` text. PLACEHOLDER of M4.3: the rule data is work packages M4.4 (the
 * `simplify`, `expand` and `fn` sections and the words that read them) and M4.8 (the tables, each entry with a vector). Until
 * they land the base library is empty; they replace `BASE_TEXT` (or generate it from `rules/*.symlib`) and nothing else
 * in this directory changes.
 */
import { parseSymlib } from "./parse.js";
import type { SymlibPayload } from "../../kernel/types.js";

/** The text of the base library. */
export const BASE_TEXT = "";

let base: SymlibPayload | undefined;

/** The base library, parsed on first use; a payload is immutable, so one value serves every run. */
export function baseLibrary(): SymlibPayload {
  base ??= parseSymlib(BASE_TEXT);
  return base;
}
