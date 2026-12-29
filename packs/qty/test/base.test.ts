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
 * The base unit library against its definitions (MATH.md section 12, M3.1: "every factor checked against its
 * definition"). The oracle here is independent of the parser and the resolver: its own exact rational arithmetic, its
 * own decimal reader, the dimension of each unit written by hand from the SI Brochure's table of quantities, and each
 * factor written as the definition says (the international yard is 0.9144 m, the mile is 5280 feet, the litre is a
 * cubic decimetre, the pound-force is a pound times standard gravity, ...), never copied from the table under test.
 * The core `units` vocabulary, written separately in FL, is a second witness for the units both have.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { dimText, lookupConst, resolveUnitText } from "../src/kinds/unitlib/api.js";
import { lookup } from "../src/kinds/unitlib/resolve.js";
import { parseUnitlib } from "../src/kinds/unitlib/parse.js";
import { TABLES } from "../src/tables/tables.generated.js";

const baseText = readFileSync(
  fileURLToPath(new URL("../src/tables/base.unitlib", import.meta.url)),
  "utf8",
);
const base = parseUnitlib(baseText);

// ---- the oracle: exact rationals, written separately from the code under test ----------------------------------------

type Q = readonly [bigint, bigint];
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
const q = (n: bigint, d: bigint = 1n): Q => {
  const g = gcd(n, d) * (d < 0n ? -1n : 1n);
  return [n / g, d / g];
};
const mul = (a: Q, b: Q): Q => q(a[0] * b[0], a[1] * b[1]);
const div = (a: Q, b: Q): Q => q(a[0] * b[1], a[1] * b[0]);
const add = (a: Q, b: Q): Q => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]);
const pow = (a: Q, e: number): Q => {
  let r = q(1n);
  for (let i = 0; i < Math.abs(e); i++) r = mul(r, e > 0 ? a : q(a[1], a[0]));
  return r;
};
/** A decimal such as "0.0254" or "4.4482216152605": digits and one point, nothing else. */
const dec = (s: string): Q => {
  const [i, f = ""] = s.split(".");
  return q(BigInt((i as string) + f), 10n ** BigInt(f.length));
};
const int = (n: number): Q => q(BigInt(n));
const ten = (e: number): Q => (e >= 0 ? q(10n ** BigInt(e)) : q(1n, 10n ** BigInt(-e)));

/** Dimensions as vectors over L M T I Th N J, written from the SI Brochure's table of quantities. */
type D = readonly [number, number, number, number, number, number, number];
const L: D = [1, 0, 0, 0, 0, 0, 0];
const M: D = [0, 1, 0, 0, 0, 0, 0];
const T: D = [0, 0, 1, 0, 0, 0, 0];
const I: D = [0, 0, 0, 1, 0, 0, 0];
const TH: D = [0, 0, 0, 0, 1, 0, 0];
const N: D = [0, 0, 0, 0, 0, 1, 0];
const J: D = [0, 0, 0, 0, 0, 0, 1];
const NONE: D = [0, 0, 0, 0, 0, 0, 0];
const dmul = (...ds: D[]): D =>
  ds.reduce((a, b) => a.map((x, i) => x + (b[i] as number)) as unknown as D);
const dpow = (a: D, e: number): D => a.map((x) => x * e + 0) as unknown as D;
const dinv = (a: D): D => dpow(a, -1);

interface Spec {
  readonly dim: D;
  readonly factor: Q;
  readonly pi?: number;
  readonly offset?: Q;
}

// The values the definitions give. Standard gravity g_n is exactly 9.80665 m/s^2 (CGPM 1901).
const GN = dec("9.80665");
const FT = dec("0.3048"); // the international foot: 0.3048 m (1959)
const INCH = div(FT, int(12));
const LB = dec("0.45359237"); // the international pound: 0.45359237 kg (1959)
const GRAIN = div(LB, int(7000));
const AU = int(149597870700); // CGPM/IAU 2012
const JULIAN_YEAR = mul(dec("365.25"), int(86400));
const LBF = mul(LB, GN);
const GAL = mul(int(231), pow(INCH, 3));
const LITRE = pow(dec("0.1"), 3); // a cubic decimetre
const KCALORIE_PER_KG_K = dec("4.1868"); // the International Table calorie, 4.1868 J, per gram kelvin below
const HOUR = int(3600);

const N_DIM = dmul(M, L, dinv(dpow(T, 2)));
const J_DIM = dmul(N_DIM, L);
const W_DIM = dmul(J_DIM, dinv(T));
const C_DIM = dmul(I, T);
const V_DIM = dmul(W_DIM, dinv(I));
const PA_DIM = dmul(N_DIM, dinv(dpow(L, 2)));
const OHM_DIM = dmul(V_DIM, dinv(I));
const WB_DIM = dmul(V_DIM, T);
const SR: D = NONE;

/** Every unit of the base table: its dimension and factor from the definition. */
const SPEC: Readonly<Record<string, Spec>> = {
  // the base units (the gram stands for the kilogram)
  m: { dim: L, factor: int(1) },
  g: { dim: M, factor: dec("0.001") },
  s: { dim: T, factor: int(1) },
  A: { dim: I, factor: int(1) },
  K: { dim: TH, factor: int(1) },
  mol: { dim: N, factor: int(1) },
  cd: { dim: J, factor: int(1) },
  // the derived units with special names, each dimension from its defining relation
  rad: { dim: NONE, factor: int(1) },
  sr: { dim: SR, factor: int(1) },
  Hz: { dim: dinv(T), factor: int(1) },
  N: { dim: N_DIM, factor: int(1) },
  Pa: { dim: PA_DIM, factor: int(1) },
  J: { dim: J_DIM, factor: int(1) },
  W: { dim: W_DIM, factor: int(1) },
  C: { dim: C_DIM, factor: int(1) },
  V: { dim: V_DIM, factor: int(1) },
  F: { dim: dmul(C_DIM, dinv(V_DIM)), factor: int(1) },
  Ω: { dim: OHM_DIM, factor: int(1) },
  "\u2126": { dim: OHM_DIM, factor: int(1) },
  Ohm: { dim: OHM_DIM, factor: int(1) },
  ohm: { dim: OHM_DIM, factor: int(1) },
  S: { dim: dinv(OHM_DIM), factor: int(1) },
  Wb: { dim: WB_DIM, factor: int(1) },
  T: { dim: dmul(WB_DIM, dinv(dpow(L, 2))), factor: int(1) },
  H: { dim: dmul(WB_DIM, dinv(I)), factor: int(1) },
  degC: { dim: TH, factor: int(1), offset: dec("273.15") },
  lm: { dim: dmul(J, SR), factor: int(1) },
  lx: { dim: dmul(J, SR, dinv(dpow(L, 2))), factor: int(1) },
  Bq: { dim: dinv(T), factor: int(1) },
  Gy: { dim: dmul(J_DIM, dinv(M)), factor: int(1) },
  Sv: { dim: dmul(J_DIM, dinv(M)), factor: int(1) },
  kat: { dim: dmul(N, dinv(T)), factor: int(1) },
  // accepted for use with the SI (SI Brochure, table 8)
  min: { dim: T, factor: int(60) },
  h: { dim: T, factor: HOUR },
  d: { dim: T, factor: mul(int(24), HOUR) },
  au: { dim: L, factor: AU },
  deg: { dim: NONE, factor: q(1n, 180n), pi: 1 },
  arcmin: { dim: NONE, factor: q(1n, 180n * 60n), pi: 1 },
  arcsec: { dim: NONE, factor: q(1n, 180n * 3600n), pi: 1 },
  ha: { dim: dpow(L, 2), factor: pow(int(100), 2) },
  L: { dim: dpow(L, 3), factor: LITRE },
  l: { dim: dpow(L, 3), factor: LITRE },
  t: { dim: M, factor: int(1000) },
  grad: { dim: NONE, factor: q(1n, 200n), pi: 1 },
  gon: { dim: NONE, factor: q(1n, 200n), pi: 1 },
  turn: { dim: NONE, factor: int(2), pi: 1 },
  // length
  in: { dim: L, factor: dec("0.0254") },
  ft: { dim: L, factor: FT },
  yd: { dim: L, factor: mul(int(3), FT) },
  mi: { dim: L, factor: mul(int(5280), FT) },
  mil: { dim: L, factor: div(INCH, int(1000)) },
  nmi: { dim: L, factor: int(1852) },
  angstrom: { dim: L, factor: ten(-10) },
  Å: { dim: L, factor: ten(-10) },
  "\u212b": { dim: L, factor: ten(-10) },
  ly: { dim: L, factor: mul(int(299792458), JULIAN_YEAR) },
  pc: { dim: L, factor: mul(int(648000), AU), pi: -1 },
  // mass
  lb: { dim: M, factor: LB },
  oz: { dim: M, factor: div(LB, int(16)) },
  gr: { dim: M, factor: GRAIN },
  st: { dim: M, factor: mul(int(14), LB) },
  ton: { dim: M, factor: mul(int(2000), LB) },
  lton: { dim: M, factor: mul(int(2240), LB) },
  ozt: { dim: M, factor: mul(int(480), GRAIN) },
  ct: { dim: M, factor: dec("0.0002") },
  // area, volume
  ac: { dim: dpow(L, 2), factor: mul(int(43560), pow(FT, 2)) },
  gal: { dim: dpow(L, 3), factor: GAL },
  galUK: { dim: dpow(L, 3), factor: mul(dec("4.54609"), LITRE) },
  floz: { dim: dpow(L, 3), factor: div(GAL, int(128)) },
  // speed
  kn: { dim: dmul(L, dinv(T)), factor: div(int(1852), HOUR) },
  mph: { dim: dmul(L, dinv(T)), factor: div(mul(int(5280), FT), HOUR) },
  // the names other tables use for the same units
  lyr: { dim: L, factor: mul(int(299792458), JULIAN_YEAR) },
  fermi: { dim: L, factor: ten(-15) },
  grain: { dim: M, factor: GRAIN },
  tonUK: { dim: M, factor: mul(int(2240), LB) },
  acre: { dim: dpow(L, 2), factor: mul(int(10), pow(mul(int(66), FT), 2)) },
  ozfl: { dim: dpow(L, 3), factor: div(GAL, int(128)) },
  galC: { dim: dpow(L, 3), factor: mul(dec("4.54609"), LITRE) },
  knot: { dim: dmul(L, dinv(T)), factor: div(int(1852), HOUR) },
  Btu: { dim: J_DIM, factor: mul(mul(KCALORIE_PER_KG_K, mul(LB, int(1000))), q(5n, 9n)) },
  mho: { dim: dinv(OHM_DIM), factor: int(1) },
  arcs: { dim: NONE, factor: q(1n, 180n * 3600n), pi: 1 },
  yr: { dim: T, factor: JULIAN_YEAR },
  kph: { dim: dmul(L, dinv(T)), factor: div(int(1000), HOUR) },
  // length: 320 rods, 80 chains and 880 fathoms to the mile; the survey foot of 1893
  rod: { dim: L, factor: div(mul(int(5280), FT), int(320)) },
  chain: { dim: L, factor: div(mul(int(5280), FT), int(80)) },
  fath: { dim: L, factor: div(mul(int(5280), FT), int(880)) },
  ftUS: { dim: L, factor: q(1200n, 3937n) },
  miUS: { dim: L, factor: mul(int(5280), q(1200n, 3937n)) },
  // mass: a pound-force gives a slug 1 ft/s^2; 12 troy ounces to the troy pound
  slug: { dim: M, factor: div(LBF, FT) },
  lbt: { dim: M, factor: mul(int(12), mul(int(480), GRAIN)) },
  // area
  a: { dim: dpow(L, 2), factor: pow(int(10), 2) },
  b: { dim: dpow(L, 2), factor: pow(ten(-14), 2) },
  // US measures: 2 cups to the pint, 16 tablespoons to the cup, 3 teaspoons to the tablespoon, 4 pecks to the bushel
  qt: { dim: dpow(L, 3), factor: div(GAL, int(4)) },
  pt: { dim: dpow(L, 3), factor: div(GAL, int(8)) },
  cup: { dim: dpow(L, 3), factor: div(GAL, int(16)) },
  tbsp: { dim: dpow(L, 3), factor: div(GAL, int(16 * 16)) },
  tsp: { dim: dpow(L, 3), factor: div(GAL, int(16 * 16 * 3)) },
  bbl: { dim: dpow(L, 3), factor: mul(int(42), GAL) },
  bu: { dim: dpow(L, 3), factor: mul(dec("2150.42"), pow(INCH, 3)) },
  pk: { dim: dpow(L, 3), factor: mul(dec("537.605"), pow(INCH, 3)) },
  fbm: { dim: dpow(L, 3), factor: mul(mul(FT, FT), INCH) },
  // British measures
  qtUK: { dim: dpow(L, 3), factor: mul(dec("1.1365225"), LITRE) },
  ptUK: { dim: dpow(L, 3), factor: mul(dec("0.56826125"), LITRE) },
  ozUK: { dim: dpow(L, 3), factor: mul(dec("0.0284130625"), LITRE) },
  // force
  gf: { dim: N_DIM, factor: mul(dec("0.001"), GN) },
  kip: { dim: N_DIM, factor: mul(int(1000), LBF) },
  pdl: { dim: N_DIM, factor: mul(LB, FT) },
  // pressure: a column one inch high of mercury at 13595.1 kg/m^3 and of water at 1000 kg/m^3
  inHg: { dim: PA_DIM, factor: mul(mul(dec("13595.1"), GN), INCH) },
  inH2O: { dim: PA_DIM, factor: mul(mul(int(1000), GN), INCH) },
  // energy
  eV: { dim: J_DIM, factor: mul(dec("1.602176634"), ten(-19)) },
  therm: { dim: J_DIM, factor: dec("105505585.262") },
  // electricity: e times N_A
  Fdy: {
    dim: C_DIM,
    factor: mul(mul(dec("1.602176634"), ten(-19)), mul(dec("6.02214076"), ten(23))),
  },
  // radiation
  rd: { dim: dmul(J_DIM, dinv(M)), factor: ten(-2) },
  rem: { dim: dmul(J_DIM, dinv(M)), factor: ten(-2) },
  R: { dim: dmul(C_DIM, dinv(M)), factor: mul(dec("2.58"), ten(-4)) },
  // viscosity: 1 dyn s/cm^2 and 1 cm^2/s
  P: { dim: dmul(PA_DIM, T), factor: div(ten(-5), ten(-4)) },
  St: { dim: dmul(dpow(L, 2), dinv(T)), factor: ten(-4) },
  // light: the lambert is 1/pi cd/cm^2, the foot-lambert 1/pi cd/ft^2
  fc: { dim: dmul(J, dinv(dpow(L, 2))), factor: div(int(1), mul(FT, FT)) },
  ph: { dim: dmul(J, dinv(dpow(L, 2))), factor: ten(4) },
  sb: { dim: dmul(J, dinv(dpow(L, 2))), factor: ten(4) },
  lam: { dim: dmul(J, dinv(dpow(L, 2))), factor: ten(4), pi: -1 },
  flam: { dim: dmul(J, dinv(dpow(L, 2))), factor: div(int(1), mul(FT, FT)), pi: -1 },
  // force, pressure, energy, power
  dyn: { dim: N_DIM, factor: ten(-5) },
  kgf: { dim: N_DIM, factor: GN },
  lbf: { dim: N_DIM, factor: LBF },
  bar: { dim: PA_DIM, factor: ten(5) },
  atm: { dim: PA_DIM, factor: int(101325) },
  torr: { dim: PA_DIM, factor: div(int(101325), int(760)) },
  // a conventional millimetre of mercury: 13595.1 kg/m^3 at g_n, 1 mm high
  mmHg: { dim: PA_DIM, factor: mul(mul(dec("13595.1"), GN), dec("0.001")) },
  psi: { dim: PA_DIM, factor: div(LBF, pow(INCH, 2)) },
  erg: { dim: J_DIM, factor: ten(-7) },
  Wh: { dim: J_DIM, factor: HOUR },
  cal: { dim: J_DIM, factor: dec("4.184") },
  calIT: { dim: J_DIM, factor: dec("4.1868") },
  // the International Table Btu: one pound of water-equivalent (cal_IT per gram kelvin) raised by one degree Rankine
  BTU: { dim: J_DIM, factor: mul(mul(KCALORIE_PER_KG_K, mul(LB, int(1000))), q(5n, 9n)) },
  hp: { dim: W_DIM, factor: mul(mul(int(550), FT), LBF) },
  Ci: { dim: dinv(T), factor: mul(dec("3.7"), ten(10)) },
  // the other temperature scales
  degF: { dim: TH, factor: q(5n, 9n), offset: mul(dec("459.67"), q(5n, 9n)) },
  degR: { dim: TH, factor: q(5n, 9n) },
};

/** The SI prefixes: the power of ten of each. */
const PREFIX_EXP: Readonly<Record<string, number>> = {
  Q: 30,
  R: 27,
  Y: 24,
  Z: 21,
  E: 18,
  P: 15,
  T: 12,
  G: 9,
  M: 6,
  k: 3,
  h: 2,
  da: 1,
  d: -1,
  c: -2,
  m: -3,
  "\u00b5": -6,
  "\u03bc": -6,
  u: -6,
  n: -9,
  p: -12,
  f: -15,
  a: -18,
  z: -21,
  y: -24,
  r: -27,
  q: -30,
};

/** 140 units: 7 base, the 22 special names and 3 more spellings of the ohm, and 108 accepted and common non-SI units. */
const UNIT_COUNT = 140;

const asQ = (r: { n: bigint; d: bigint }): Q => [r.n, r.d];

describe("the base library against its definitions (exact arithmetic)", () => {
  test("every unit of the table is in the oracle, and every unit of the oracle is in the table", () => {
    expect(base.units.map((u) => u.sym).sort()).toEqual(Object.keys(SPEC).sort());
  });

  test("every unit: dimension, factor, power of pi and offset equal the definition", () => {
    for (const [sym, want] of Object.entries(SPEC)) {
      const r = resolveUnitText(base, sym).resolved;
      expect([sym, r.dim]).toEqual([sym, [...want.dim]]);
      expect([sym, asQ(r.factor)]).toEqual([sym, want.factor]);
      expect([sym, r.pi]).toEqual([sym, want.pi ?? 0]);
      expect([sym, asQ(r.offset)]).toEqual([sym, want.offset ?? q(0n)]);
    }
  });

  test("the derived units' dimensions follow from their defining relations", () => {
    // each row: the unit and the product of other units (with exponents) that defines it, all dimensions from SPEC
    const relations: ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, number]>]> = [
      [
        "N",
        [
          ["g", 1],
          ["m", 1],
          ["s", -2],
        ],
      ],
      [
        "Pa",
        [
          ["N", 1],
          ["m", -2],
        ],
      ],
      [
        "J",
        [
          ["N", 1],
          ["m", 1],
        ],
      ],
      [
        "W",
        [
          ["J", 1],
          ["s", -1],
        ],
      ],
      [
        "C",
        [
          ["A", 1],
          ["s", 1],
        ],
      ],
      [
        "V",
        [
          ["W", 1],
          ["A", -1],
        ],
      ],
      [
        "F",
        [
          ["C", 1],
          ["V", -1],
        ],
      ],
      [
        "Ω",
        [
          ["V", 1],
          ["A", -1],
        ],
      ],
      [
        "S",
        [
          ["A", 1],
          ["V", -1],
        ],
      ],
      [
        "Wb",
        [
          ["V", 1],
          ["s", 1],
        ],
      ],
      [
        "T",
        [
          ["Wb", 1],
          ["m", -2],
        ],
      ],
      [
        "H",
        [
          ["Wb", 1],
          ["A", -1],
        ],
      ],
      [
        "lm",
        [
          ["cd", 1],
          ["sr", 1],
        ],
      ],
      [
        "lx",
        [
          ["lm", 1],
          ["m", -2],
        ],
      ],
      [
        "Gy",
        [
          ["J", 1],
          ["g", -1],
        ],
      ],
      [
        "Sv",
        [
          ["J", 1],
          ["g", -1],
        ],
      ],
      [
        "kat",
        [
          ["mol", 1],
          ["s", -1],
        ],
      ],
      ["Hz", [["s", -1]]],
      ["Bq", [["s", -1]]],
    ];
    for (const [sym, parts] of relations) {
      let dim: D = NONE;
      for (const [u, e] of parts) dim = dmul(dim, dpow((SPEC[u] as Spec).dim, e));
      expect([sym, [...dim]]).toEqual([sym, [...(SPEC[sym] as Spec).dim]]);
    }
    // the 22 special names of the SI Brochure's table 4 are all present (the ohm in four spellings)
    const special = "rad sr Hz N Pa J W C V F Ω S Wb T H degC lm lx Bq Gy Sv kat".split(" ");
    expect(special).toHaveLength(22);
    for (const s of special) expect(base.unitIndex.has(s)).toBe(true);
  });

  test("a coherent unit is 1: N is exactly kg m s^-2, and the base units have factor 1 but the gram", () => {
    for (const s of [
      "m",
      "s",
      "A",
      "K",
      "mol",
      "cd",
      "N",
      "Pa",
      "J",
      "W",
      "C",
      "V",
      "F",
      "S",
      "Wb",
      "T",
      "H",
    ]) {
      expect(resolveUnitText(base, s).resolved.factor).toEqual({ n: 1n, d: 1n });
    }
    expect(resolveUnitText(base, "kg").resolved.factor).toEqual({ n: 1n, d: 1n });
    expect(resolveUnitText(base, "g").resolved.factor).toEqual({ n: 1n, d: 1000n });
    expect(resolveUnitText(base, "kg*m/s^2").resolved).toEqual(resolveUnitText(base, "N").resolved);
  });

  test("the pound-force is a pound times standard gravity, and the gallon is 3.785411784 litres", () => {
    expect(SPEC.lbf?.factor).toEqual(dec("4.4482216152605"));
    expect(div(GAL, LITRE)).toEqual(dec("3.785411784"));
    expect(SPEC.BTU?.factor).toEqual(dec("1055.05585262"));
    expect(SPEC.mmHg?.factor).toEqual(dec("133.322387415"));
    expect(SPEC.ozt?.factor).toEqual(dec("0.0311034768"));
    expect(SPEC.ac?.factor).toEqual(dec("4046.8564224"));
  });

  test("the prefixes: 26 symbols, each the power of ten the SI Brochure gives", () => {
    expect(base.prefixes).toHaveLength(26);
    expect(base.prefixes.map((p) => p.sym).sort()).toEqual(Object.keys(PREFIX_EXP).sort());
    for (const [sym, e] of Object.entries(PREFIX_EXP)) {
      expect([sym, asQ(base.prefixIndex.get(sym)?.value as { n: bigint; d: bigint })]).toEqual([
        sym,
        ten(e),
      ]);
    }
    // the four 2022 prefixes
    for (const [sym, e] of [
      ["Q", 30],
      ["R", 27],
      ["r", -27],
      ["q", -30],
    ] as const) {
      expect(asQ(base.prefixIndex.get(sym)?.value as { n: bigint; d: bigint })).toEqual(ten(e));
    }
  });

  test("every prefix on every unit that takes one is the unit's factor times the prefix", () => {
    let combos = 0;
    const shadowed: string[] = [];
    for (const u of base.units.filter((x) => x.prefix)) {
      const unit = SPEC[u.sym] as Spec;
      for (const [p, e] of Object.entries(PREFIX_EXP)) {
        const sym = p + u.sym;
        // an exact unit of the same symbol wins over the prefix reading, by the rule of lookup
        if (base.unitIndex.has(sym)) {
          shadowed.push(sym);
          continue;
        }
        const r = resolveUnitText(base, sym).resolved;
        expect([sym, asQ(r.factor)]).toEqual([sym, mul(unit.factor, ten(e))]);
        expect([sym, r.dim]).toEqual([sym, [...unit.dim]]);
        combos++;
      }
    }
    expect(combos).toBeGreaterThan(500);
    // the only prefix readings an exact unit shadows, all of the tonne: the carat, the foot, the pint and the quart
    expect(shadowed.sort()).toEqual(["ct", "ft", "pt", "qt"]);
  });

  test("the kilogram is the prefix k on the gram, and there are no double prefixes", () => {
    const found = lookup(base, "kg");
    expect(found?.prefix?.sym).toBe("k");
    expect(found?.unit.sym).toBe("g");
    for (const bad of ["kkg", "mkm", "Mkg", "dakm"]) {
      expect(() => resolveUnitText(base, bad)).toThrowError(/unknown unit/);
    }
  });

  test("a prefix is refused on a unit that takes none, and on an offset unit", () => {
    for (const bad of ["kft", "mmin", "kdegC", "mdegF", "kmi", "kdeg", "kau", "kturn", "mh"]) {
      expect(() => resolveUnitText(base, bad)).toThrowError(/unknown unit/);
    }
  });

  test("the SI prefixes are read as the table says on whole expressions", () => {
    const r = resolveUnitText(base, "kPa*mm^2/ms").resolved;
    // 1000 Pa x 1e-6 m^2 / 1e-3 s = 1 N m^-2 ... = 1 N s^-1... exactly 1 W m^-1... check by factor and dimension
    expect(asQ(r.factor)).toEqual(mul(mul(ten(3), ten(-6)), ten(3)));
    expect(r.dim).toEqual([...dmul(PA_DIM, dpow(L, 2), dinv(T))]);
    expect(dimText(resolveUnitText(base, "J/(kg*K)").resolved.dim)).toBe("L^2 T^-2 Th^-1");
  });

  test("angles: the factors are rational multiples of pi, and a ratio of two angle units is exact", () => {
    const ratio = (a: string, b: string) => resolveUnitText(base, `${a}/${b}`).resolved;
    expect(asQ(ratio("deg", "grad").factor)).toEqual(q(10n, 9n));
    expect(ratio("deg", "grad").pi).toBe(0);
    expect(asQ(ratio("turn", "deg").factor)).toEqual(q(360n));
    expect(ratio("turn", "deg").pi).toBe(0);
    expect(asQ(ratio("deg", "arcmin").factor)).toEqual(q(60n));
    expect(asQ(ratio("arcmin", "arcsec").factor)).toEqual(q(60n));
    expect(asQ(ratio("turn", "grad").factor)).toEqual(q(400n));
    // to and from the radian keeps the pi
    expect(ratio("deg", "rad").pi).toBe(1);
    expect(asQ(ratio("deg", "rad").factor)).toEqual(q(1n, 180n));
    expect(resolveUnitText(base, "pc").resolved.pi).toBe(-1);
  });

  test("the offset units: degC has the offset 273.15, degF 459.67 x 5/9, and neither stands in an expression", () => {
    expect(asQ(resolveUnitText(base, "degC").resolved.offset)).toEqual(dec("273.15"));
    expect(asQ(resolveUnitText(base, "degF").resolved.offset)).toEqual(q(45967n, 180n));
    // the freezing point of water is 32 degF = 273.15 K
    const f = resolveUnitText(base, "degF").resolved;
    expect(add(mul(asQ(f.factor), int(32)), asQ(f.offset))).toEqual(dec("273.15"));
    for (const bad of ["degC/s", "degC^2", "kdegC", "degC*m"]) {
      expect(() => resolveUnitText(base, bad)).toThrowError();
    }
    expect(() => resolveUnitText(base, "degC/s")).toThrowError(/offset unit/);
  });

  test("no unit has a factor of zero or a negative one, and the table has no constants", () => {
    for (const u of base.units) {
      const r = base.resolvedUnits.get(u.sym);
      expect(r).not.toBeNull();
      expect((r?.factor.n ?? 0n) > 0n).toBe(true);
    }
    expect(base.consts).toHaveLength(0);
    expect(() => lookupConst(base, "c")).toThrowError(/unknown constant/);
    // measured values are not in this table (the dalton is for the constants table, M3.4)
    for (const s of ["Da", "u0", "amu"]) expect(base.unitIndex.has(s)).toBe(false);
  });

  test("the sizes of the table: units, prefixes", () => {
    expect(base.units).toHaveLength(Object.keys(SPEC).length);
    expect(base.units).toHaveLength(UNIT_COUNT);
    expect(base.units.filter((u) => u.prefix)).toHaveLength(41);
    expect(base.prefixes).toHaveLength(26);
  });

  test("the table text is the canonical text of its parse and the generated module is current", () => {
    expect(Object.keys(TABLES)).toEqual(["base", "constants"]);
    expect(TABLES.base).toBe(baseText);
    expect(parseUnitlib(base.text).text).toBe(base.text);
    expect(parseUnitlib(base.text).hash).toBe(base.hash);
  });
});

describe("the core `units` vocabulary as a second witness", () => {
  const fth = readFileSync(
    fileURLToPath(new URL("../../../packages/ops/vocab/units.fth", import.meta.url)),
    "utf8",
  );
  /** The factors of every `name n d` entry of the tables in units.fth, by name. */
  const core = new Map<string, Q>();
  for (const m of fth.matchAll(/"([a-z][a-z0-9-]* \d+ \d+(?:;[a-z][a-z0-9-]* \d+ \d+)+)"/g)) {
    for (const entry of (m[1] as string).split(";")) {
      const [name, n, d] = entry.split(" ") as [string, string, string];
      core.set(name, q(BigInt(n), BigInt(d)));
    }
  }

  test("reads the tables of units.fth", () => {
    expect(core.size).toBeGreaterThan(40);
    expect(core.get("foot")).toEqual(q(3048n, 10000n));
  });

  test("the units both have agree exactly", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["metre", "m"],
      ["kilometre", "km"],
      ["millimetre", "mm"],
      ["centimetre", "cm"],
      ["micrometre", "µm"],
      ["nanometre", "nm"],
      ["picometre", "pm"],
      ["thou", "mil"],
      ["inch", "in"],
      ["foot", "ft"],
      ["yard", "yd"],
      ["mile", "mi"],
      ["nautical-mile", "nmi"],
      ["angstrom", "angstrom"],
      ["astronomical-unit", "au"],
      ["light-year", "ly"],
      ["hectare", "ha"],
      ["acre", "ac"],
      ["gram", "g"],
      ["kilogram", "kg"],
      ["milligram", "mg"],
      ["microgram", "µg"],
      ["tonne", "t"],
      ["carat", "ct"],
      ["grain", "gr"],
      ["ounce", "oz"],
      ["pound", "lb"],
      ["stone", "st"],
      ["short-ton", "ton"],
      ["long-ton", "lton"],
      ["troy-ounce", "ozt"],
      ["metre-per-second", "m/s"],
      ["kilometre-per-hour", "km/h"],
      ["mile-per-hour", "mph"],
      ["knot", "kn"],
      ["foot-per-second", "ft/s"],
      ["square-metre", "m^2"],
      ["square-kilometre", "km^2"],
      ["square-foot", "ft^2"],
      ["square-inch", "in^2"],
      ["square-yard", "yd^2"],
    ];
    let checked = 0;
    for (const [name, expr] of pairs) {
      const want = core.get(name);
      if (want === undefined) continue; // a name this version of units.fth does not carry
      const got = resolveUnitText(base, expr).resolved;
      expect([expr, asQ(got.factor)]).toEqual([expr, want]);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(35);
  });
});
