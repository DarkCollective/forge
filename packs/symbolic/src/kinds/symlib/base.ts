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
 * The base library `symlib:base` (MATH.md section 7.2): the function table (section `fn`) and the rules `simplify` and
 * `expand` read, as a `symlib` text. The text is kept in `rules/functions.symlib` and `rules/simplify.symlib` and embedded
 * into `rules.generated.ts` by `scripts/gen-rules.mjs` (`npm run gen:rules -w @forge/pack-symbolic`; `--check` verifies
 * it). Each entry carries the identity it states and a reference, and `test/rules.vectors.json` has a vector for each
 * (a test requires both); `docs/MATH.md` section 7.2 lists the same rules (a test compares them).
 *
 * Every rule is an identity for all values of the variables it holds (complex included) wherever both sides are defined,
 * or carries a condition that makes it one. Left out on purpose, because they hold only for real arguments and a
 * variable here may be complex: `ln(exp(x)) = x` for a symbol, `sqrt(x^2) = abs(x)`, `ln(x^n) = n*ln(x)`, `ln(x*y)`,
 * `asin(sin(x)) = x` and `atan(tan(x)) = x`. (MD9 decides side conditions of solutions, not of simplification.)
 * `asin` and `atan` are odd off their branch cuts only (an exact number on a cut reads as the side `+0`), so the
 * parity rules for them hold for arguments that are provably off the cuts.
 * Cancelling a common factor of a quotient needs the polynomial gcd and is not among these rules.
 */
import { parseSymlib } from "./parse.js";
import { RULE_TEXTS } from "./rules.generated.js";
import type { SymlibPayload } from "../../kernel/types.js";

/** The text of the base library: the function table, then the simplification and expansion rules. */
export const BASE_TEXT = `${RULE_TEXTS["functions"] as string}\n${RULE_TEXTS["simplify"] as string}`;

let base: SymlibPayload | undefined;

/** The base library, parsed on first use; a payload is immutable, so one value serves every run. */
export function baseLibrary(): SymlibPayload {
  base ??= parseSymlib(BASE_TEXT);
  return base;
}
