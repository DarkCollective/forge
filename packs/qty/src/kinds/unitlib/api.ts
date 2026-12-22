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
 * What the `qty` kind (M3.2) builds on: resolving a unit expression typed by a user (the `to` of a conversion, the
 * unit of `qty:make`) and reading a constant, against a library.
 */
import { readExpr } from "./expr.js";
import { termsText } from "./expr.js";
import { MAX_LINE } from "./limits.js";
import { evalTerms } from "./resolve.js";
import { DIM_SYMBOLS, limit, range } from "./types.js";
import type { ConstEntry, Resolved, Term, UnitlibPayload } from "./types.js";
import { rat } from "../../kernel/rational.js";

/** A unit expression resolved against a library: its canonical terms and text, and the dimension and factor. */
export interface ResolvedExpr {
  readonly terms: readonly Term[];
  readonly text: string;
  readonly resolved: Resolved;
}

/**
 * Reads the unit expression `text` (the grammar of `expr.ts`, with no brackets) and resolves it against `lib`.
 * `E_COERCE` (with the offset) for text that is not a unit expression, `E_RANGE` with `reason "unknown unit"` and
 * `detail.symbol` for a symbol the library does not define, `reason "affine"` for an offset unit in a compound
 * expression, `reason "ambiguous"` for a symbol that reads as two prefix splits.
 */
export function resolveUnitText(lib: UnitlibPayload, text: string): ResolvedExpr {
  if (text.length > MAX_LINE) {
    throw limit("unit expression code units", MAX_LINE, text.length);
  }
  const { terms } = readExpr(text, 0, text.length, false);
  return { terms, text: termsText(terms), resolved: resolveTerms(lib, terms) };
}

/** Resolves canonical terms against `lib` (the unit record of a `qty`); see `resolveUnitText` for the errors. */
export function resolveTerms(lib: UnitlibPayload, terms: readonly Term[]): Resolved {
  return evalTerms(lib, rat(1n), terms, null, false, true) as Resolved;
}

/** The constant `sym` of `lib` and its resolution; `E_RANGE` (`reason "unknown constant"`) if there is none or it is open. */
export function lookupConst(
  lib: UnitlibPayload,
  sym: string,
): { readonly entry: ConstEntry; readonly resolved: Resolved } {
  const entry = lib.constIndex.get(sym);
  if (entry === undefined)
    throw range("unknown constant", `unknown constant '${sym}'`, { symbol: sym });
  const resolved = lib.resolvedConsts.get(sym);
  if (resolved === null || resolved === undefined) {
    throw range(
      "unknown constant",
      `the constant '${sym}' names a unit the library does not define`,
      {
        symbol: sym,
      },
    );
  }
  return { entry, resolved };
}

/** The dimension as text: the base dimensions with a non-zero exponent in the order `L M T I Th N J`, `L M T^-2`, or `1`. */
export function dimText(dim: readonly number[]): string {
  const parts = dim.flatMap((e, i) =>
    e === 0 ? [] : [e === 1 ? (DIM_SYMBOLS[i] as string) : `${DIM_SYMBOLS[i]}^${e}`],
  );
  return parts.length > 0 ? parts.join(" ") : "1";
}
