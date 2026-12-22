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
 * The constants library against its sources (MATH.md section 12, M3.4: "each value checked against its source"). The
 * source strings below are copied from the NIST "Fundamental Physical Constants, Complete Listing" (CODATA 2022,
 * https://physics.nist.gov/cuu/Constants/Table/allascii.txt, retrieved 2026-12-22) exactly as printed, with their
 * digit-group spaces, independently of the text of constants.unitlib. The oracle reads them with its own exact
 * decimal reader, and holds the dimension of each constant written by hand from the SI base dimensions.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { lookupConst, resolveUnitText } from "../src/kinds/unitlib/api.js";
import { lookup } from "../src/kinds/unitlib/resolve.js";
import { mergeUnitlib } from "../src/kinds/unitlib/merge.js";
import { parseUnitlib } from "../src/kinds/unitlib/parse.js";
import { TABLES } from "../src/tables/tables.generated.js";

const read = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/tables/${name}.unitlib`, import.meta.url)), "utf8");
const constantsText = read("constants");
const base = parseUnitlib(read("base"));
const consts = parseUnitlib(constantsText);
const lib = mergeUnitlib(base, consts);

type Q = readonly [bigint, bigint];
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
const q = (n: bigint, d: bigint = 1n): Q => {
  const g = gcd(n, d);
  return [n / g, d / g];
};
const mul = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
const div = (a: Q, b: Q): Q => q(a[0] * b[1], a[1] * b[0]);
const pow = (a: Q, e: number): Q => {
  let r = q(1n);
  for (let i = 0; i < Math.abs(e); i++) r = mul(r, e > 0 ? a : q(a[1], a[0]));
  return r;
};
const asQ = (r: { n: bigint; d: bigint }): Q => [r.n, r.d];
/** NIST's printing, "9.109 383 7139 e-31": spaces removed, then an exact decimal with an optional exponent. */
function nist(s: string): Q {
  const m = /^(\d+)(?:\.(\d+))?(?:e(-?\d+))?$/.exec(s.replace(/ /g, ""));
  if (m === null) throw new Error(`not a NIST number: ${s}`);
  const frac = m[2] ?? "";
  const e = Number(m[3] ?? "0") - frac.length;
  const digits = BigInt((m[1] as string) + frac);
  return e >= 0 ? q(digits * 10n ** BigInt(e)) : q(digits, 10n ** BigInt(-e));
}

type D = readonly [number, number, number, number, number, number, number]; // L M T I Th N J
const dim = (L: number, M: number, T: number, I: number, Th: number, N: number, J: number): D => [
  L,
  M,
  T,
  I,
  Th,
  N,
  J,
];

interface Exact {
  readonly sym: string;
  readonly value: string; // as the SI Brochure or NIST print it
  readonly dim: D;
}
// The SI defining constants (SI Brochure 2019, table 1) and the conventional g_n, with dimensions worked out by hand:
// J = kg m^2 s^-2, C = A s, lm/W = cd sr / (kg m^2 s^-3) = cd kg^-1 m^-2 s^3 (sr is 1).
const EXACT: readonly Exact[] = [
  { sym: "dnu_Cs", value: "9 192 631 770", dim: dim(0, 0, -1, 0, 0, 0, 0) },
  { sym: "c0", value: "299 792 458", dim: dim(1, 0, -1, 0, 0, 0, 0) },
  { sym: "h_P", value: "6.626 070 15 e-34", dim: dim(2, 1, -1, 0, 0, 0, 0) },
  { sym: "e_c", value: "1.602 176 634 e-19", dim: dim(0, 0, 1, 1, 0, 0, 0) },
  { sym: "k_B", value: "1.380 649 e-23", dim: dim(2, 1, -2, 0, -1, 0, 0) },
  { sym: "N_A", value: "6.022 140 76 e23", dim: dim(0, 0, 0, 0, 0, -1, 0) },
  { sym: "K_cd", value: "683", dim: dim(-2, -1, 3, 0, 0, 0, 1) },
  { sym: "g_n", value: "9.806 65", dim: dim(1, 0, -2, 0, 0, 0, 0) },
];
const EXACT_DERIVED = ["R_gas", "F_C", "sigma_SB"];

interface Measured {
  readonly sym: string;
  readonly value: string;
  readonly u: string;
  readonly dim: D;
}
// CODATA 2022 as NIST prints value and uncertainty, with the unit's dimension by hand.
const MEASURED: readonly Measured[] = [
  { sym: "G_N", value: "6.674 30 e-11", u: "0.000 15 e-11", dim: dim(3, -1, -2, 0, 0, 0, 0) },
  {
    sym: "m_e",
    value: "9.109 383 7139 e-31",
    u: "0.000 000 0028 e-31",
    dim: dim(0, 1, 0, 0, 0, 0, 0),
  },
  {
    sym: "m_p",
    value: "1.672 621 925 95 e-27",
    u: "0.000 000 000 52 e-27",
    dim: dim(0, 1, 0, 0, 0, 0, 0),
  },
  {
    sym: "m_n",
    value: "1.674 927 500 56 e-27",
    u: "0.000 000 000 85 e-27",
    dim: dim(0, 1, 0, 0, 0, 0, 0),
  },
  {
    sym: "m_u",
    value: "1.660 539 068 92 e-27",
    u: "0.000 000 000 52 e-27",
    dim: dim(0, 1, 0, 0, 0, 0, 0),
  },
  {
    sym: "Da",
    value: "1.660 539 068 92 e-27",
    u: "0.000 000 000 52 e-27",
    dim: dim(0, 1, 0, 0, 0, 0, 0),
  },
  {
    sym: "alpha",
    value: "7.297 352 5643 e-3",
    u: "0.000 000 0011 e-3",
    dim: dim(0, 0, 0, 0, 0, 0, 0),
  },
  { sym: "R_inf", value: "10 973 731.568 157", u: "0.000 012", dim: dim(-1, 0, 0, 0, 0, 0, 0) },
  {
    sym: "a_0",
    value: "5.291 772 105 44 e-11",
    u: "0.000 000 000 82 e-11",
    dim: dim(1, 0, 0, 0, 0, 0, 0),
  },
  // F m^-1 = kg^-1 m^-3 s^4 A^2; N A^-2 = kg m s^-2 A^-2
  {
    sym: "eps0",
    value: "8.854 187 8188 e-12",
    u: "0.000 000 0014 e-12",
    dim: dim(-3, -1, 4, 2, 0, 0, 0),
  },
  {
    sym: "mu0",
    value: "1.256 637 061 27 e-6",
    u: "0.000 000 000 20 e-6",
    dim: dim(1, 1, -2, -2, 0, 0, 0),
  },
];

const dimOf = (sym: string): readonly number[] => lookupConst(lib, sym).resolved.dim;

describe("the constants library against its sources", () => {
  test("the library is the table that was generated, and alone it is open but parses", () => {
    expect(TABLES.constants).toBe(constantsText);
    expect(consts.consts.length).toBe(EXACT.length + EXACT_DERIVED.length + MEASURED.length);
  });

  test("every exact constant equals its definition, has the dimension by hand, and has no year or u", () => {
    for (const c of EXACT) {
      const { entry, resolved } = lookupConst(lib, c.sym);
      expect([c.sym, asQ(resolved.factor)]).toEqual([c.sym, nist(c.value)]);
      expect([c.sym, [...resolved.dim]]).toEqual([c.sym, [...c.dim]]);
      expect([c.sym, resolved.pi, entry.year, entry.u]).toEqual([c.sym, 0, null, null]);
    }
  });

  test("the seven defining constants are all there", () => {
    for (const s of ["dnu_Cs", "c0", "h_P", "e_c", "k_B", "N_A", "K_cd"])
      expect(lib.constIndex.has(s)).toBe(true);
  });

  test("R = NA k, F = NA e exactly, and sigma = 2 pi^5 k^4 / (15 h^3 c^2) with the pi kept", () => {
    const f = (s: string): Q => asQ(lookupConst(lib, s).resolved.factor);
    const [NA, k, e, h, c] = ["N_A", "k_B", "e_c", "h_P", "c0"].map(f) as [Q, Q, Q, Q, Q];
    expect(f("R_gas")).toEqual(mul(NA, k));
    expect(f("F_C")).toEqual(mul(NA, e));
    const sigma = div(mul(q(2n), pow(k, 4)), mul(q(15n), mul(pow(h, 3), pow(c, 2))));
    expect(f("sigma_SB")).toEqual(sigma);
    for (const s of EXACT_DERIVED) {
      const { entry, resolved } = lookupConst(lib, s);
      expect([s, resolved.pi, entry.year, entry.u]).toEqual([
        s,
        s === "sigma_SB" ? 5 : 0,
        null,
        null,
      ]);
    }
    // the dimensions: J mol^-1 K^-1, C mol^-1, W m^-2 K^-4
    expect([...dimOf("R_gas")]).toEqual([2, 1, -2, 0, -1, -1, 0]);
    expect([...dimOf("F_C")]).toEqual([0, 0, 1, 1, 0, -1, 0]);
    expect([...dimOf("sigma_SB")]).toEqual([0, 1, -3, 0, -4, 0, 0]);
    // the value agrees with the printed 5.670 374 419... e-8 (a float check of the rational and pi^5)
    const num = Number(sigma[0]) / Number(sigma[1]);
    expect(num * Math.PI ** 5).toBeCloseTo(5.670374419e-8, 16);
  });

  test("every measured constant equals the source string, with year 2022 and the printed uncertainty", () => {
    for (const c of MEASURED) {
      const { entry, resolved } = lookupConst(lib, c.sym);
      expect([c.sym, asQ(resolved.factor)]).toEqual([c.sym, nist(c.value)]);
      expect([c.sym, [...resolved.dim]]).toEqual([c.sym, [...c.dim]]);
      expect([c.sym, resolved.pi, entry.year]).toEqual([c.sym, 0, 2022]);
      expect([c.sym, entry.u === null ? null : asQ(entry.u)]).toEqual([c.sym, nist(c.u)]);
    }
  });

  test("the dalton is the atomic mass constant, and the atomic mass unit relationship equals NIST's", () => {
    expect(asQ(lookupConst(lib, "Da").resolved.factor)).toEqual(
      asQ(lookupConst(lib, "m_u").resolved.factor),
    );
  });

  test("the electronvolt is a unit: exactly e joules per volt-charge, with prefixes; the dalton and atm are not added", () => {
    const e = nist("1.602 176 634 e-19");
    const eV = resolveUnitText(lib, "eV").resolved;
    expect(asQ(eV.factor)).toEqual(e);
    expect([...eV.dim]).toEqual([2, 1, -2, 0, 0, 0, 0]);
    expect(asQ(resolveUnitText(lib, "keV").resolved.factor)).toEqual(mul(e, q(1000n)));
    expect(asQ(resolveUnitText(lib, "MeV").resolved.factor)).toEqual(mul(e, q(1000000n)));
    expect(consts.units.map((u) => u.sym)).toEqual(["eV"]);
    expect(base.unitIndex.has("atm")).toBe(true);
    expect(lib.unitIndex.has("Da")).toBe(false);
  });

  test("no constant symbol is a unit or prefix-and-unit reading of the library, and none is a prefix", () => {
    for (const c of consts.consts) {
      expect([c.sym, lookup(lib, c.sym)]).toEqual([c.sym, null]);
      expect([c.sym, lib.prefixIndex.has(c.sym)]).toEqual([c.sym, false]);
      expect(/^[A-Za-z][A-Za-z0-9_]*$/.test(c.sym)).toBe(true);
    }
  });

  test("year and u appear on measured entries only, and every symbol is covered by this test", () => {
    const measured = new Set(MEASURED.map((c) => c.sym));
    const known = new Set([...EXACT.map((c) => c.sym), ...EXACT_DERIVED, ...measured]);
    for (const c of consts.consts) {
      expect(known.has(c.sym)).toBe(true);
      expect([c.sym, c.year !== null, c.u !== null]).toEqual([
        c.sym,
        measured.has(c.sym),
        measured.has(c.sym),
      ]);
    }
  });
});
