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
 * The types of the `unitlib` kind (MATH.md section 7.3) and the errors it raises. A library is three sections of
 * entries, each sorted by symbol (code points), and the resolution of every entry that can be resolved inside the
 * library: its dimension, its exact factor to the coherent SI unit, the power of pi in that factor, and an offset
 * (only a temperature scale such as degC has one).
 */
import { ForgeError } from "@forge/lang";
import type { Rat } from "../../kernel/rational.js";

export type Section = "unit" | "prefix" | "const";

/** A factor of a unit expression: a unit symbol (or an atom such as `@L`, `@pi`) and a non-zero integer exponent. */
export interface Term {
  readonly sym: string;
  readonly exp: number;
}

/**
 * A definition as written, in canonical form: `value[terms]`, plus an offset for an affine unit. `terms` are sorted by
 * code point with equal symbols merged and zero exponents dropped; no terms means a pure number (`[1]`).
 */
export interface Def {
  readonly value: Rat;
  readonly terms: readonly Term[];
  readonly offset: Rat | null;
}

export interface UnitEntry {
  readonly sym: string;
  readonly def: Def;
  /** Whether an SI prefix may be put before the symbol (`{prefix}`). */
  readonly prefix: boolean;
}

export interface PrefixEntry {
  readonly sym: string;
  readonly value: Rat;
}

export interface ConstEntry {
  readonly sym: string;
  readonly def: Def;
  /** The year of the source of a measured value (`{year=2018}`), or `null`. */
  readonly year: number | null;
  /** The standard uncertainty as an exact decimal (`{u=0.00000000011}`), kept and never propagated, or `null`. */
  readonly u: Rat | null;
}

/** A definition worked out to the coherent SI unit: `value = factor * pi^pi` coherent units, plus `offset`. */
export interface Resolved {
  /** Exponents of the seven SI base dimensions, in the order `DIM_SYMBOLS`. */
  readonly dim: readonly number[];
  readonly factor: Rat;
  /** The power of pi in the factor: 0 for every unit but the angle units (`deg` has 1). */
  readonly pi: number;
  /** Added after the factor (`coherent = value * factor + offset`); zero for every unit but an affine one. */
  readonly offset: Rat;
}

export interface UnitlibPayload {
  readonly units: readonly UnitEntry[];
  readonly prefixes: readonly PrefixEntry[];
  readonly consts: readonly ConstEntry[];
  readonly unitIndex: ReadonlyMap<string, UnitEntry>;
  readonly prefixIndex: ReadonlyMap<string, PrefixEntry>;
  readonly constIndex: ReadonlyMap<string, ConstEntry>;
  /** `null` for an entry that names a unit the library does not define (an "open" entry, resolved after a merge). */
  readonly resolvedUnits: ReadonlyMap<string, Resolved | null>;
  readonly resolvedConsts: ReadonlyMap<string, Resolved | null>;
  /** The canonical text, from which the hash is taken. */
  readonly text: string;
  /** SHA-256 of the canonical text, lowercase hex: the content hash. */
  readonly hash: string;
  /** Bytes held, computed once so that `sizeOf` is O(1). */
  readonly bytes: number;
}

/** The order of the seven SI base dimensions, and the names `@L` and so on that a definition uses for them. */
export const DIM_SYMBOLS: readonly string[] = Object.freeze(["L", "M", "T", "I", "Th", "N", "J"]);

export const coerce = (
  message: string,
  offset: number,
  extra?: Record<string, unknown>,
): ForgeError =>
  new ForgeError({ code: "E_COERCE", message, detail: { offset, kind: "unitlib", ...extra } });

export const limit = (
  what: string,
  max: number,
  value: number,
  extra?: Record<string, unknown>,
): ForgeError =>
  new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `a unit library with ${what} of ${value} exceeds the limit of ${max}`,
    detail: { limit: max, value, what, ...extra },
  });

export const range = (
  reason: string,
  message: string,
  extra?: Record<string, unknown>,
): ForgeError => new ForgeError({ code: "E_RANGE", message, detail: { reason, ...extra } });

/** Orders by code point (not by UTF-16 unit), the order of MATH.md section 5.1 and D30. */
export function cmp(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i) as number;
    const y = b.codePointAt(j) as number;
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return i < a.length ? 1 : j < b.length ? -1 : 0;
}
