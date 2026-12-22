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
 * Resolving units (MATH.md sections 6.2 and 7.3): the dimension and the exact factor of a unit symbol or a unit
 * expression, against the entries of a library.
 *
 * A symbol is found by the SI rules: an entry of the unit section with exactly that symbol, else one prefix followed by
 * a unit that takes prefixes (`{prefix}`), never two prefixes and never a prefix on an affine unit. An exact match wins
 * (`min` is the minute, not a milli-inch), so a unit that happens to start with a prefix letter is safe. More than one
 * prefix split with no exact match (`dam` read as deca-metre and as deci-`am`) is `E_RANGE` with `reason "ambiguous"`.
 * The kilogram is the one case that needs no special rule here: the table defines the prefixes on the gram (`g` is
 * 1/1000 of the coherent kilogram, `@M`), and `kg` is the prefix `k` on `g`, as the SI brochure says.
 *
 * A definition resolves to `Resolved` (`types.ts`): the exponents of the seven SI base dimensions, an exact rational
 * factor, the power of pi in it (only the angle units have one: `deg` is 1/180 of pi radians, so its factor is 1/180
 * with pi power 1) and an offset (only an affine unit such as degC has one). The product of two angle units cancels the
 * pi (`deg/grad` is exactly 10/9 and has pi power 0), which is what makes angle conversions between degrees, gradians
 * and turns exact; a conversion to or from radians keeps a pi and is a `num` in M3.2.
 *
 * The whole library is resolved when it is built, in dependency order (a unit defined in terms of another), with the
 * cycles refused. An entry that names a unit the library does not define is "open" (`null`): a library of constants
 * may be written against the base library and merged into it, and the entry resolves in the merged library. An affine
 * unit stands alone: it may not appear in another definition, or in an expression with any other term or an exponent
 * other than 1 (`E_RANGE`, `reason "affine"`).
 */
import { ForgeError } from "@forge/lang";
import { ZERO, bits, mul, pow } from "../../kernel/rational.js";
import type { Rat } from "../../kernel/rational.js";
import { isAtom } from "./expr.js";
import { MAX_DIM_EXPONENT, MAX_FACTOR_BITS } from "./limits.js";
import { DIM_SYMBOLS, coerce, limit, range } from "./types.js";
import type { ConstEntry, PrefixEntry, Resolved, Term, UnitEntry } from "./types.js";

/** What a lookup reads: the units and prefixes, and what is already resolved. */
export interface Source {
  readonly unitIndex: ReadonlyMap<string, UnitEntry>;
  readonly prefixIndex: ReadonlyMap<string, PrefixEntry>;
  readonly resolvedUnits: ReadonlyMap<string, Resolved | null>;
}

export interface Found {
  readonly unit: UnitEntry;
  readonly prefix: PrefixEntry | null;
}

/** The unit a symbol names, with its prefix if any, or `null` when the library does not define it. */
export function lookup(src: Source, sym: string): Found | null {
  const exact = src.unitIndex.get(sym);
  if (exact !== undefined) return { unit: exact, prefix: null };
  const found: Found[] = [];
  for (let k = 1; k < sym.length; k++) {
    const prefix = src.prefixIndex.get(sym.slice(0, k));
    if (prefix === undefined) continue;
    const unit = src.unitIndex.get(sym.slice(k));
    if (unit !== undefined && unit.prefix) found.push({ unit, prefix });
  }
  if (found.length > 1) {
    throw range("ambiguous", `'${sym}' can be read as more than one prefix and unit`, {
      symbol: sym,
      readings: found.map((f) => `${(f.prefix as PrefixEntry).sym}+${f.unit.sym}`),
    });
  }
  return found[0] ?? null;
}

const isAffine = (r: Resolved): boolean => r.offset.n !== 0n;

/**
 * Works out `value[terms]` against `src`. With `open` true a symbol the library does not define makes the result `null`;
 * with false it is `E_RANGE` (`reason "unknown unit"`). `alone` says whether an affine unit may stand as the only
 * term (a user expression) or not (a definition). `offset` is the definition's own offset.
 */
export function evalTerms(
  src: Source,
  value: Rat,
  terms: readonly Term[],
  offset: Rat | null,
  open: boolean,
  alone: boolean,
): Resolved | null {
  const dim = DIM_SYMBOLS.map(() => 0);
  let factor = value;
  let pi = 0;
  let off: Rat = offset ?? ZERO;
  for (const t of terms) {
    if (isAtom(t.sym)) {
      const name = t.sym.slice(1);
      if (name === "pi") pi += t.exp;
      else dim[DIM_SYMBOLS.indexOf(name)] = (dim[DIM_SYMBOLS.indexOf(name)] as number) + t.exp;
    } else {
      const found = lookup(src, t.sym);
      const r = found === null ? null : src.resolvedUnits.get(found.unit.sym);
      if (found === null || r === null || r === undefined) {
        if (open) return null;
        throw range(
          "unknown unit",
          found === null
            ? `unknown unit '${t.sym}'`
            : `the definition of '${found.unit.sym}' names a unit the library does not define`,
          { symbol: t.sym },
        );
      }
      if (isAffine(r)) {
        if (
          !alone ||
          terms.length !== 1 ||
          t.exp !== 1 ||
          found.prefix !== null ||
          offset !== null
        ) {
          throw range(
            "affine",
            `'${t.sym}' is an offset unit and stands alone (no exponent, prefix or other unit)`,
            {
              symbol: t.sym,
            },
          );
        }
        off = r.offset;
      }
      const f = found.prefix === null ? r.factor : mul(r.factor, found.prefix.value);
      if (bits(f) * Math.abs(t.exp) > MAX_FACTOR_BITS) {
        throw limit("factor bits", MAX_FACTOR_BITS, bits(f) * Math.abs(t.exp), { symbol: t.sym });
      }
      factor = mul(factor, pow(f, t.exp));
      for (let i = 0; i < dim.length; i++)
        dim[i] = (dim[i] as number) + (r.dim[i] as number) * t.exp;
      pi += r.pi * t.exp;
    }
    if (bits(factor) > MAX_FACTOR_BITS) throw limit("factor bits", MAX_FACTOR_BITS, bits(factor));
    if (pi > MAX_DIM_EXPONENT || pi < -MAX_DIM_EXPONENT)
      throw limit("a power of pi", MAX_DIM_EXPONENT, Math.abs(pi));
    for (const x of dim) {
      if (x > MAX_DIM_EXPONENT || x < -MAX_DIM_EXPONENT) {
        throw limit("a dimension exponent", MAX_DIM_EXPONENT, Math.abs(x));
      }
    }
  }
  return { dim, factor, pi, offset: off };
}

/** Where an entry was written, to report a structural error of a definition as `E_COERCE` with an offset. */
export type Offsets = ReadonlyMap<string, number>;

/**
 * Resolves every entry of the unit and constant sections, units in dependency order. `offsets` (parse time) turns a
 * structural `E_RANGE` into `E_COERCE` at the entry's offset (keys `unit:sym`, `const:sym`); a merge passes none.
 */
export function resolveAll(
  units: readonly UnitEntry[],
  prefixIndex: ReadonlyMap<string, PrefixEntry>,
  unitIndex: ReadonlyMap<string, UnitEntry>,
  consts: readonly ConstEntry[],
  offsets?: Offsets,
): {
  readonly units: Map<string, Resolved | null>;
  readonly consts: Map<string, Resolved | null>;
} {
  const resolvedUnits = new Map<string, Resolved | null>();
  const src: Source = { unitIndex, prefixIndex, resolvedUnits };
  const at = (key: string, e: unknown): never => {
    if (offsets !== undefined && e instanceof ForgeError && e.code === "E_RANGE") {
      const d = (e.detail ?? {}) as Record<string, unknown>;
      throw coerce(e.message, offsets.get(key) ?? 0, {
        reason: d.reason,
        symbol: key.slice(key.indexOf(":") + 1),
      });
    }
    throw e;
  };

  // dependency order: Kahn's algorithm over the units each definition names
  const deps = new Map<string, string[]>();
  const waiting = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const u of units) {
    const names = new Set<string>();
    try {
      for (const t of u.def.terms) {
        if (isAtom(t.sym)) continue;
        const f = lookup(src, t.sym);
        if (f !== null) names.add(f.unit.sym);
      }
    } catch (e) {
      at(`unit:${u.sym}`, e);
    }
    deps.set(u.sym, [...names]);
    waiting.set(u.sym, names.size);
    for (const n of names) (dependents.get(n) ?? dependents.set(n, []).get(n))?.push(u.sym);
  }
  const queue = units.filter((u) => waiting.get(u.sym) === 0).map((u) => u.sym);
  let done = 0;
  for (let q = 0; q < queue.length; q++) {
    const sym = queue[q] as string;
    const u = unitIndex.get(sym) as UnitEntry;
    try {
      resolvedUnits.set(sym, evalTerms(src, u.def.value, u.def.terms, u.def.offset, true, false));
    } catch (e) {
      at(`unit:${sym}`, e);
    }
    done++;
    for (const d of dependents.get(sym) ?? []) {
      const w = (waiting.get(d) as number) - 1;
      waiting.set(d, w);
      if (w === 0) queue.push(d);
    }
  }
  if (done < units.length) {
    const first = units.find((u) => !resolvedUnits.has(u.sym)) as UnitEntry;
    try {
      throw range("cycle", `the definition of '${first.sym}' depends on itself`, {
        symbol: first.sym,
      });
    } catch (e) {
      at(`unit:${first.sym}`, e);
    }
  }
  const resolvedConsts = new Map<string, Resolved | null>();
  for (const c of consts) {
    try {
      resolvedConsts.set(c.sym, evalTerms(src, c.def.value, c.def.terms, null, true, false));
    } catch (e) {
      at(`const:${c.sym}`, e);
    }
  }
  return { units: resolvedUnits, consts: resolvedConsts };
}

/** Two resolutions mean the same: the same dimension, factor, power of pi and offset. */
export function sameResolved(a: Resolved, b: Resolved): boolean {
  return (
    a.pi === b.pi &&
    a.factor.n === b.factor.n &&
    a.factor.d === b.factor.d &&
    a.offset.n === b.offset.n &&
    a.offset.d === b.offset.d &&
    a.dim.every((x, i) => x === b.dim[i])
  );
}
