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
 * qty primitives: the private words under `vocab/qty.fth`. They are the points where FL meets the kind: building a
 * quantity from a value and a unit text (resolving the unit against a library), converting between units with exact
 * arithmetic on the values, and reading a quantity back. The public words are FL over these.
 *
 *  - `_make ( v:any u:str lib:any -- any )`: the quantity of a number `v` (an `int`, `num`, `rat` or `cplx`) in the unit
 *    text `u` of the library; demoted like a result (`2 "m/km"` is the number 1/500).
 *  - `_convert ( q:any u:str lib:any -- any )`: `q` (a quantity or a number) in the unit `u`; `E_UNITS` if the
 *    dimensions differ. The one place where an offset unit is accepted.
 *  - `_base ( q:any -- any )`: `q` in the coherent SI unit of its dimension (m, kg, s, A, K, mol, cd); a dimensionless
 *    quantity is a plain number.
 *  - `_value ( q:any -- any )`, `_unit ( q:any -- str )`, `_dimension ( q:any -- str )`: the parts of a quantity; a plain
 *    number has itself, `1` and `1`.
 *  - `_norm ( x:any -- any )`: a quantity demoted as a result is (`qty"2[1]"` is 2); anything else as it is.
 *  - `_const ( name:str lib:any -- any )`: the constant `name` of the library as a quantity.
 */
import { ForgeError, definePrimitive, num, registerExtKind } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { dimText, lookupConst, resolveUnitText } from "../kinds/unitlib/api.js";
import { qtyKind } from "../kinds/qty/kind.js";
import {
  checked,
  combine,
  demote,
  isNumberValue,
  makePayload,
  termsOf,
} from "../kinds/qty/payload.js";
import type { QTerm, QtyPayload } from "../kinds/qty/payload.js";
import {
  chargeBits,
  convertValue,
  fromRat,
  makeResult,
  operandOf,
  piPower,
  sameDim,
  toNumValue,
  unitsError,
} from "../kinds/qty/value.js";
import type { Q } from "../kinds/qty/value.js";
import { unitlibKind } from "../kinds/unitlib/kind.js";
import type { UnitlibPayload } from "../kinds/unitlib/kind.js";
import { rat } from "../kernel/rational.js";
import { baseLibrary } from "./unitlib.js";

registerExtKind(unitlibKind);
registerExtKind(qtyKind);

const describe = (v: Value): string => (v.tag === "ext" ? `ext{${v.kind}}` : v.tag);

function lib(x: Value, word: string): UnitlibPayload {
  if (x.tag === "ext" && x.kind === "unitlib") return x.v as UnitlibPayload;
  throw new ForgeError({
    code: "E_TYPE",
    message: `${word}: expected a unit library, got ${describe(x)}`,
    detail: { expected: "ext{unitlib}", actual: describe(x), word },
  });
}

/** A quantity or a number as an operand; anything else is `E_TYPE`. */
function operand(x: Value, word: string): Q {
  const q = operandOf(x);
  if (q === undefined) {
    throw new ForgeError({
      code: "E_TYPE",
      message: `${word}: expected a quantity or a number, got ${describe(x)}`,
      detail: { expected: "number", actual: describe(x), word },
    });
  }
  return q;
}

/** The unit of a text, resolved against a library: its terms, charged one step per symbol. */
function unitTerms(l: UnitlibPayload, text: string, ctx: PrimitiveContext): QTerm[] {
  const r = resolveUnitText(l, text);
  ctx.charge(2 + 2 * r.terms.length);
  return termsOf(l, r.terms);
}

/** The terms of the coherent SI unit of a dimension, from the base library (m, kg, s, A, K, mol, cd). */
const SI = ["m", "kg", "s", "A", "K", "mol", "cd"] as const;
function coherentTerms(dim: readonly number[]): QTerm[] {
  const terms = SI.flatMap((sym, i) =>
    (dim[i] as number) === 0 ? [] : [{ sym, exp: dim[i] as number }],
  );
  return combine(termsOf(baseLibrary(), terms), [], 1);
}

const def = (name: string, effect: string, fn: PrimitiveDef["fn"], doc: string): PrimitiveDef =>
  definePrimitive("qty", name, effect, fn, { doc });

export const primitives: readonly PrimitiveDef[] = [
  def(
    "_make",
    "( v:any u:str lib:any -- any )",
    (v: Value, u: string, l: Value, ctx: PrimitiveContext) => {
      if (!isNumberValue(v)) {
        throw new ForgeError({
          code: "E_TYPE",
          message: `qty:make: the value of a quantity is an int, num, fraction or complex number, got ${describe(v)}`,
          detail: { expected: "number", actual: describe(v), word: "qty:make" },
        });
      }
      const terms = unitTerms(lib(l, "qty:make"), u, ctx);
      const value = demote(v);
      checked(value, terms);
      return makeResult(value, terms, ctx);
    },
    "Private. A quantity from a number and a unit text.",
  ),
  def(
    "_convert",
    "( q:any u:str lib:any -- any )",
    (x: Value, u: string, l: Value, ctx: PrimitiveContext) => {
      const q = operand(x, "qty:convert");
      const terms = unitTerms(lib(l, "qty:convert"), u, ctx);
      const to = makePayload(q.value, terms);
      if (!sameDim(q, to)) throw unitsError("qty:convert", q, to);
      const value = convertValue(q.value, q, to, ctx);
      checked(value, terms);
      return makeResult(value, terms, ctx);
    },
    "Private. A quantity in another unit of the same dimension.",
  ),
  def(
    "_base",
    "( q:any -- any )",
    (x: Value, ctx: PrimitiveContext) => {
      const q = operand(x, "qty:base");
      const terms = coherentTerms(q.dim);
      ctx.charge(2 + terms.length);
      const to = makePayload(q.value, terms);
      return makeResult(convertValue(q.value, q, to, ctx), terms, ctx);
    },
    "Private. A quantity in the coherent SI unit of its dimension.",
  ),
  def(
    "_value",
    "( q:any -- any )",
    (x: Value) => operand(x, "qty:value").value,
    "Private. The value of a quantity.",
  ),
  def(
    "_unit",
    "( q:any -- str )",
    (x: Value) => operand(x, "qty:unit").unitText,
    "Private. The unit text.",
  ),
  def(
    "_dimension",
    "( q:any -- str )",
    (x: Value) => dimText(operand(x, "qty:dimension").dim),
    "Private. The dimension as text.",
  ),
  def(
    "_norm",
    "( x:any -- any )",
    (x: Value, ctx: PrimitiveContext) => {
      if (x.tag !== "ext" || x.kind !== "qty") return x;
      const p = x.v as QtyPayload;
      return makeResult(p.value, p.terms, ctx);
    },
    "Private. A quantity demoted as a result is.",
  ),
  def(
    "_const",
    "( name:str lib:any -- any )",
    (name: string, l: Value, ctx: PrimitiveContext) => {
      const library = lib(l, "qty:const");
      const { entry } = lookupConst(library, name);
      const pi = entry.def.terms.find((t) => t.sym === "@pi");
      const rest = entry.def.terms.filter((t) => t.sym !== "@pi");
      const terms = termsOf(library, rest);
      ctx.charge(2 + terms.length);
      chargeBits(
        ctx,
        2,
        Math.max(entry.def.value.n.toString(2).length, entry.def.value.d.toString(2).length),
      );
      let value = fromRat(rat(entry.def.value.n, entry.def.value.d), ctx);
      if (pi !== undefined)
        value = ctx.generic("*", [toNumValue(value, ctx), num(piPower(pi.exp))]);
      return makeResult(value, terms, ctx);
    },
    "Private. A constant of a library as a quantity.",
  ),
];
