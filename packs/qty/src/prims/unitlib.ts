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
 * unitlib primitives: the private words under `vocab/unitlib.fth`. They are the points where FL meets the kind and
 * cannot express the work itself: merging two libraries, the base table (a string baked into the pack), and resolving a
 * unit expression against a library (parsing it, walking the definitions, and the arithmetic on big rationals).
 * Everything that only combines their results (`unitlib:factor`, `unitlib:parse`) is FL. Loading this module registers
 * the kind, so a `unitlib` can exist wherever the vocabulary is loaded.
 *
 *  - `_base ( -- any )`: the base library (`src/tables/base.unitlib`), parsed once.

 *  - `_constants ( -- any )`: the constants library (`src/tables/constants.unitlib`), parsed once.
 *  - `_merge ( a:any b:any -- any )`: `a` then `b` under the rule of `merge.ts`; charged one step per entry.
 *  - `_hash ( lib:any -- str )`: the content hash.
 *  - `_unit ( lib:any expr:str -- str )`: the canonical text of a unit expression, resolved against the library.
 *  - `_dimension ( lib:any expr:str -- str )`: its dimension as text (`L M T^-2`, `1`).
 *  - `_factor-n`, `_factor-d ( lib:any expr:str -- int )`: the numerator and denominator of its factor to the coherent unit.
 *  - `_pi ( lib:any expr:str -- int )`: the power of pi in that factor.
 *  - `_offset-n`, `_offset-d ( lib:any expr:str -- int )`: the offset of an affine unit (0 and 1 for any other).
 */
import { ForgeError, definePrimitive, normaliseInt, registerExtKind, ext } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { dimText, resolveUnitText } from "../kinds/unitlib/api.js";
import type { ResolvedExpr } from "../kinds/unitlib/api.js";
import { unitlibKind } from "../kinds/unitlib/kind.js";
import type { UnitlibPayload } from "../kinds/unitlib/kind.js";
import { mergeUnitlib } from "../kinds/unitlib/merge.js";
import { parseUnitlib } from "../kinds/unitlib/parse.js";
import { TABLES } from "../tables/tables.generated.js";

registerExtKind(unitlibKind);

let baseLib: UnitlibPayload | undefined;

/** The base library, parsed on first use; a payload is immutable, so one value serves every run. */
export function baseLibrary(): UnitlibPayload {
  baseLib ??= parseUnitlib(TABLES.base as string);
  return baseLib;
}

let constantsLib: UnitlibPayload | undefined;

/** The constants library (`src/tables/constants.unitlib`), parsed on first use. Alone it is open: merge it with the base. */
export function constantsLibrary(): UnitlibPayload {
  constantsLib ??= parseUnitlib(TABLES.constants as string);
  return constantsLib;
}

function lib(x: Value, word: string): UnitlibPayload {
  if (x.tag === "ext" && x.kind === "unitlib") return x.v as UnitlibPayload;
  const actual = x.tag === "ext" ? `ext{${x.kind}}` : x.tag;
  throw new ForgeError({
    code: "E_TYPE",
    message: `${word}: expected a unit library, got ${actual}`,
    detail: { expected: "ext{unitlib}", actual, word },
  });
}

/** Resolves `expr` against the library `x`, charging one step per symbol (and a base of one). */
function resolve(x: Value, expr: string, ctx: PrimitiveContext, word: string): ResolvedExpr {
  const r = resolveUnitText(lib(x, word), expr);
  ctx.charge(1 + r.terms.length);
  return r;
}

const resolver = (
  name: string,
  effect: string,
  doc: string,
  pick: (r: ResolvedExpr) => string | bigint | number,
): PrimitiveDef =>
  definePrimitive(
    "unitlib",
    name,
    effect,
    (x: Value, expr: string, ctx: PrimitiveContext) => {
      const v = pick(resolve(x, expr, ctx, `unitlib:${name}`));
      return typeof v === "string" ? v : normaliseInt(BigInt(v));
    },
    { doc },
  );

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive("unitlib", "_base", "( -- any )", () => ext("unitlib", baseLibrary()), {
    doc: "Private. The base unit library.",
  }),
  definePrimitive("unitlib", "_constants", "( -- any )", () => ext("unitlib", constantsLibrary()), {
    doc: "Private. The constants library.",
  }),
  definePrimitive(
    "unitlib",
    "_merge",
    "( a:any b:any -- any )",
    (a: Value, b: Value, ctx: PrimitiveContext) => {
      const x = lib(a, "unitlib:merge");
      const y = lib(b, "unitlib:merge");
      ctx.charge(x.units.length + x.prefixes.length + x.consts.length);
      ctx.charge(y.units.length + y.prefixes.length + y.consts.length);
      return ext("unitlib", mergeUnitlib(x, y));
    },
    { doc: "Private. The merge of two unit libraries; a conflict is E_RANGE." },
  ),
  definePrimitive(
    "unitlib",
    "_hash",
    "( lib:any -- str )",
    (x: Value) => lib(x, "unitlib:hash").hash,
    { doc: "Private. The content hash of a library." },
  ),
  resolver(
    "_unit",
    "( lib:any expr:str -- str )",
    "Private. The canonical unit text.",
    (r) => r.text,
  ),
  resolver(
    "_dimension",
    "( lib:any expr:str -- str )",
    "Private. The dimension of a unit expression as text.",
    (r) => dimText(r.resolved.dim),
  ),
  resolver(
    "_factor-n",
    "( lib:any expr:str -- int )",
    "Private. The numerator of the factor to the coherent unit.",
    (r) => r.resolved.factor.n,
  ),
  resolver(
    "_factor-d",
    "( lib:any expr:str -- int )",
    "Private. The denominator of the factor to the coherent unit.",
    (r) => r.resolved.factor.d,
  ),
  resolver(
    "_pi",
    "( lib:any expr:str -- int )",
    "Private. The power of pi in the factor.",
    (r) => r.resolved.pi,
  ),
  resolver(
    "_offset-n",
    "( lib:any expr:str -- int )",
    "Private. The numerator of the offset of an offset unit.",
    (r) => r.resolved.offset.n,
  ),
  resolver(
    "_offset-d",
    "( lib:any expr:str -- int )",
    "Private. The denominator of the offset of an offset unit.",
    (r) => r.resolved.offset.d,
  ),
];
