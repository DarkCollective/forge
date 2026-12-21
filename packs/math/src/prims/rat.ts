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

/*
 * rat primitives: the private words under `vocab/rat.fth`. They are the points where FL meets the kind and cannot
 * express the work itself: building a `rat` payload, reading its parts and demoting one. Everything that is only
 * arithmetic on those parts (`rat:ratio`) is FL. Loading this module registers the kind, so a `rat` can exist wherever
 * the vocabulary is loaded.
 *
 *  - `_make ( n:int d:int -- any )`: the fraction `n/d` in lowest terms, demoted; `d` of 0 is `E_DIV_ZERO`.
 *  - `_num ( x:any -- int )` and `_den ( x:any -- int )`: the numerator and denominator of an `int` or a `rat`.
 *  - `_norm ( x:any -- any )`: a `rat` with a denominator of 1 as an `int`; every other value is returned as it is.
 */
import { ForgeError, definePrimitive, normaliseInt, registerExtKind } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { bitLength } from "../kernel/bigint.js";
import { ratKind } from "../kinds/rat/kind.js";
import type { RatPayload } from "../kinds/rat/kind.js";
import { chargeOps, fractionValue, reducedValue } from "../kinds/rat/value.js";

registerExtKind(ratKind);

/** The exact parts of an `int` or a `rat`; any other value is `E_TYPE` (a `num` has no exact parts). */
function parts(x: Value, word: string): { readonly n: bigint; readonly d: bigint } {
  if (x.tag === "int") return { n: BigInt(x.v), d: 1n };
  if (x.tag === "ext" && x.kind === "rat") return x.v as RatPayload;
  const actual = x.tag === "ext" ? `ext{${x.kind}}` : x.tag;
  throw new ForgeError({
    code: "E_TYPE",
    message: `${word}: expected an exact number (int or rat), got ${actual}`,
    detail: { expected: "int or ext{rat}", actual, word },
  });
}

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "rat",
    "_make",
    "( n:int d:int -- any )",
    (n: number | bigint, d: number | bigint, ctx: PrimitiveContext) => {
      const bn = BigInt(n);
      const bd = BigInt(d);
      chargeOps(ctx, 2, Math.max(bitLength(bn), bitLength(bd)));
      return reducedValue(bn, bd, ctx);
    },
    { doc: "Private. The fraction n/d in lowest terms, an int when the denominator is 1." },
  ),
  definePrimitive(
    "rat",
    "_num",
    "( x:any -- int )",
    (x: Value) => normaliseInt(parts(x, "rat:num").n),
    { doc: "Private. The numerator of an int or a rat." },
  ),
  definePrimitive(
    "rat",
    "_den",
    "( x:any -- int )",
    (x: Value) => normaliseInt(parts(x, "rat:den").d),
    { doc: "Private. The denominator of an int or a rat: 1 for an int." },
  ),
  definePrimitive(
    "rat",
    "_norm",
    "( x:any -- any )",
    (x: Value, ctx: PrimitiveContext) =>
      x.tag === "ext" && x.kind === "rat" && (x.v as RatPayload).d === 1n
        ? fractionValue(x.v as RatPayload, ctx)
        : x,
    { doc: "Private. A rat with a denominator of 1 as an int; any other value unchanged." },
  ),
];
