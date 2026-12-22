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
 * The `unitlib` kind (MATH.md sections 5.1, 7.3, 7.5 and 10): conformance, the text grammar with the offsets of its
 * errors, hostile text, every limit at its edge, the canonical text and the hash, merge and its conflicts, the
 * resolution rules (prefixes, ambiguity, offset units, cycles, open entries), and constants.
 */
import { createHash } from "node:crypto";
import { ForgeError, kindConformance } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { dimText, lookupConst, resolveUnitText } from "./api.js";
import { readExpr, termsText } from "./expr.js";
import { unitlibKind, unitlibTag } from "./kind.js";
import type { UnitlibPayload } from "./kind.js";
import * as L from "./limits.js";
import { mergeUnitlib } from "./merge.js";
import { numberText, readNumber } from "./numbers.js";
import { parseUnitlib } from "./parse.js";
import { baseLibrary } from "../../prims/unitlib.js";

const err = (f: () => unknown): ForgeError => {
  try {
    f();
  } catch (e) {
    if (e instanceof ForgeError) return e;
    throw e;
  }
  throw new Error("expected an error");
};
const parse = (t: string): UnitlibPayload => parseUnitlib(t);
/** The offset of the `nth` (0-based) occurrence of `needle` in `text`. */
const at = (text: string, needle: string, nth = 0): number => {
  let i = -1;
  for (let k = 0; k <= nth; k++) i = text.indexOf(needle, i + 1);
  if (i < 0) throw new Error(`no ${needle} in text`);
  return i;
};
const offsetOf = (e: ForgeError): unknown => (e.detail as { offset?: number } | undefined)?.offset;
const reasonOf = (e: ForgeError): unknown => (e.detail as { reason?: string } | undefined)?.reason;

describe("the kind", () => {
  test("has the name of the manifest, no rank, no methods, and the tag unitlib", () => {
    expect(unitlibKind.kind).toBe("unitlib");
    expect(unitlibKind.rank).toBeUndefined();
    expect(unitlibKind.methods).toBeUndefined();
    expect(unitlibKind.verbs).toBeUndefined();
    expect(unitlibTag).toMatchObject({ tag: "unitlib", kind: "unitlib" });
  });

  test("passes kindConformance, with the base library as the large sample", () => {
    const small = parse("[unit]\nft = 0.3048[m]\n");
    const problems = kindConformance(unitlibKind, {
      small,
      large: baseLibrary(),
      other: parse("[unit]\nft = 0.3048[m]\nyd = 0.9144[m]\n"),
      minBytes: (p) => p.text.length,
      text: small.text,
    });
    expect(problems).toEqual([]);
  });

  test("toText is the canonical text, cut to max with ... and fromText gives an equal library back", () => {
    const p = parse("[unit]\nyd = 0.9144[m]\nft=0.3048[ m ] # foot\n");
    expect(unitlibKind.toText(p, 1000)).toBe("[unit]\nft = 0.3048[m]\nyd = 0.9144[m]\n");
    expect(unitlibKind.toText(p, 10)).toBe("[unit]\n...");
    expect(unitlibKind.toText(p, 3)).toBe("[un");
    const back = (unitlibKind.fromText as (t: string) => UnitlibPayload)(
      unitlibKind.toText(p, 1000),
    );
    expect(unitlibKind.equals(p, back)).toBe(true);
    expect(unitlibKind.equals(back, p)).toBe(true);
    const bl = baseLibrary();
    expect(unitlibKind.equals(bl, parse(bl.text))).toBe(true);
  });

  test("the literal tag parses as fromText does", () => {
    const t = "[prefix]\nk = 1000\n";
    expect(unitlibTag.parse(t)).toEqual(parse(t));
  });
});

describe("the text grammar: good text", () => {
  test("the example of MATH.md section 7.3", () => {
    const p = parse(
      "[unit]\nfurlong = 201.168[m]\nnmi     = 1852[m]\nkn      = 1852/3600[m/s]\n[const]\nc   = 299792458[m/s]\n",
    );
    expect(p.units.map((u) => u.sym)).toEqual(["furlong", "kn", "nmi"]);
    expect(p.text).toBe(
      "[unit]\nfurlong = 201.168[m]\nkn = 463/900[m/s]\nnmi = 1852[m]\n\n[const]\nc = 299792458[m/s]\n",
    );
  });

  test("an empty text, comments and blank lines are an empty library", () => {
    for (const t of ["", "\n", "# nothing\n\n   \t\n", "[unit]\n", "[unit]\n[prefix]\n[const]"]) {
      const p = parse(t);
      expect(p.text).toBe("");
      expect(p.hash).toBe(createHash("sha256").update("").digest("hex"));
    }
  });

  test("white space, comments, CRLF line ends, repeated section headers and entry order do not matter", () => {
    const a = parse("[unit]\nb = 2[m]\na = 1[m]\n[prefix]\nk = 1e3\n[unit]\nc = 3[m]\n");
    const b = parse(
      "# top\r\n[ unit ]   # units\r\n  c=3[m]\r\n\ta  =  1 [ m ] # a\r\n[prefix]\r\nk = 1000\r\n[unit]\r\nb = 2.0[m]\r\n",
    );
    expect(b.text).toBe(a.text);
    expect(b.hash).toBe(a.hash);
    expect(unitlibKind.equals(a, b)).toBe(true);
  });

  test("numbers are read exactly", () => {
    const n = (s: string) => {
      const r = readNumber(s, 0, s.length);
      expect(r.end).toBe(s.length);
      return `${r.value.n}/${r.value.d}`;
    };
    expect(n("201.168")).toBe("25146/125");
    expect(n("1852/3600")).toBe("463/900");
    expect(n("0.3048")).toBe("381/1250");
    expect(n("1e30")).toBe(`${10n ** 30n}/1`);
    expect(n("1.5e-27")).toBe(`3/${2n * 10n ** 27n}`);
    expect(n("-2.50")).toBe("-5/2");
    expect(n("+3")).toBe("3/1");
    expect(n("0.1")).toBe("1/10");
    expect(n("6.6743E-11")).toBe(`66743/${10n ** 15n}`);
    expect(n("000.5")).toBe("1/2");
  });

  test("a number stops where the number ends, and the rest is for the caller", () => {
    const r = readNumber("12.5]x", 0, 6);
    expect(r.end).toBe(4);
  });

  test("the canonical text of a number: decimal, exponent form when long, a fraction when not finite", () => {
    const t = (s: string) => numberText(readNumber(s, 0, s.length).value);
    expect(t("0.30480")).toBe("0.3048");
    expect(t("3048/10000")).toBe("0.3048");
    expect(t("1852/3600")).toBe("463/900");
    expect(t("1000")).toBe("1000");
    expect(t("1e3")).toBe("1000");
    expect(t("1e30")).toBe("1e30");
    expect(t("1e-27")).toBe("1e-27");
    expect(t("2.5e-30")).toBe("2.5e-30");
    expect(t("123456789e40")).toBe("1.23456789e48");
    expect(t("-0.5")).toBe("-0.5");
    expect(t("0")).toBe("0");
    expect(t("1/3")).toBe("1/3");
    expect(t("-7/21")).toBe("-1/3");
    expect(t("1e-5")).toBe("0.00001");
    // a value with a finite expansion is read back as itself from its canonical text
    for (const s of [
      "6.6743e-11",
      "299792458",
      "0.0000254",
      "1e64",
      "9.99e-60",
      "-123.456e20",
      "7/1",
    ]) {
      const v = readNumber(s, 0, s.length).value;
      const c = numberText(v);
      const w = readNumber(c, 0, c.length).value;
      expect([s, w]).toEqual([s, v]);
    }
  });

  test("unit expressions: operators, exponents, parentheses, spaces, 1 and the atoms", () => {
    const e = (s: string) => termsText(readExpr(s, 0, s.length, false).terms);
    expect(e("m")).toBe("m");
    expect(e("kg*m/s^2")).toBe("kg*m/s^2");
    expect(e("m*kg/s^2")).toBe("kg*m/s^2");
    expect(e("m / s * kg")).toBe("kg*m/s");
    expect(e("m/s*s")).toBe("m");
    expect(e("1/s")).toBe("1/s");
    expect(e("s^-1")).toBe("1/s");
    expect(e("J/(kg*K)")).toBe("J/K/kg");
    expect(e("m/(s*kg)")).toBe("m/kg/s");
    expect(e("(m/s)^2")).toBe("m^2/s^2");
    expect(e("m^2*m^-2")).toBe("1");
    expect(e("1")).toBe("1");
    expect(e("m^+3")).toBe("m^3");
    expect(e("@L*@M/@T^2")).toBe("@L*@M/@T^2");
    expect(e("@pi^-1*m")).toBe("m/@pi");
    // by code point: U+00B5 (µ) sorts before U+03A9 (Ω)
    expect(e("Ω*µm")).toBe("µm*Ω");
    expect(e(" m ^ 2 ")).toBe("m^2");
    expect(e("a_1*b2")).toBe("a_1*b2");
  });

  test("symbols are sorted by code point, not by UTF-16 unit", () => {
    const e = (s: string) => termsText(readExpr(s, 0, s.length, false).terms);
    // U+10400 (a letter outside the BMP, UTF-16 D801 DC00) sorts after U+FF21 by code point; by UTF-16 it would sort first
    expect(e("\u{10400}*\uFF21")).toBe("Ａ*\u{10400}");
  });

  test("constants with attributes, a negative and a zero value", () => {
    const p = parse(
      "[const]\nG = 6.6743e-11[m^3/(kg*s^2)] {year=2018, u=1.5e-15}\nmu_e = -9.28476470e-24[J/T] {u=0.00000031e-24}\nzero = 0[m]\n",
    );
    expect(p.text).toBe(
      "[const]\nG = 0.000000000066743[m^3/kg/s^2] {year=2018, u=0.0000000000000015}\nmu_e = -9.2847647e-24[J/T] {u=3.1e-31}\nzero = 0[m]\n",
    );
    expect(p.constIndex.get("G")).toMatchObject({ year: 2018 });
    expect(p.constIndex.get("mu_e")?.year).toBeNull();
  });

  test("an affine unit and a prefixable unit", () => {
    const p = parse("[unit]\nm = 1[@L] {prefix}\ndegX = 1[@Th] - 10\n");
    expect(p.text).toBe("[unit]\ndegX = 1[@Th] - 10\nm = 1[@L] {prefix}\n");
    expect(p.unitIndex.get("degX")?.def.offset).toEqual({ n: -10n, d: 1n });
    expect(parse(p.text).text).toBe(p.text);
  });

  test("the canonical text is a fixed point, for the base library too", () => {
    for (const p of [baseLibrary(), parse("[unit]\nx = 1/3[@L]\n[const]\nk = 1e-30[1/s]\n")]) {
      const again = parse(p.text);
      expect(again.text).toBe(p.text);
      expect(again.hash).toBe(p.hash);
    }
  });

  test("the hash is the SHA-256 of the canonical text, and is fixed for a fixed text", () => {
    const p = parse("[unit]\nft = 0.3048[m]\n");
    expect(p.hash).toBe(createHash("sha256").update("[unit]\nft = 0.3048[m]\n").digest("hex"));
    expect(parse("[unit]\nft = 0.3048[m]\n").hash).toBe(p.hash);
    expect(parse("[unit]\nft = 0.3049[m]\n").hash).not.toBe(p.hash);
  });
});

describe("the text grammar: errors, with their offsets", () => {
  // each text has § at the offset the error must report; the marker is removed before parsing
  const cases: ReadonlyArray<readonly [string, RegExp]> = [
    ["§ft = 1[m]\n", /follows a section header/],
    ["[unit]\nft §1[m]\n", /= is expected/],
    ["[unit]\nft = §[m]\n", /number is expected/],
    ["[unit]\nft = 1§\n", /\[ and a unit expression/],
    ["[unit]\nft = 1[m§\n", /closing \]/],
    ["[unit]\nft = 1[m] §x\n", /unexpected character/],
    ["[unit]\nft = 1[m]§]\n", /unexpected character/],
    ["[unit]\n§1ft = 1[m]\n", /symbol is expected/],
    ["[unit]\n §= 1[m]\n", /symbol is expected/],
    ["[§units]\n", /\[unit\], \[prefix\] or \[const\]/],
    ["[unit§\nft = 1[m]\n", /section header ends with \]/],
    ["[unit] §junk\n", /unexpected character/],
    ["[unit]\nft = §0[m]\n", /unit factor is positive/],
    ["[unit]\nft = §-1[m]\n", /unit factor is positive/],
    ["[unit]\nft = 1/§0[m]\n", /denominator of a fraction is not zero/],
    ["[unit]\nft = 1.§[m]\n", /digits are expected after the decimal point/],
    ["[unit]\nft = 1e§[m]\n", /exponent is expected/],
    ["[unit]\nft = 1/§[m]\n", /denominator of a fraction is expected/],
    ["[unit]\nft = §.5[m]\n", /number is expected/],
    ["[unit]\nft = 1[m^§]\n", /integer exponent is expected/],
    ["[unit]\nft = 1[m^§x]\n", /integer exponent is expected/],
    ["[unit]\nft = 1[m*§*s]\n", /unit symbol is expected/],
    ["[unit]\nft = 1[m/§]\n", /unit symbol is expected/],
    ["[unit]\nft = 1[§]\n", /unit symbol is expected/],
    ["[unit]\nft = 1[(m§]\n", /closing \)/],
    ["[unit]\nft = 1[m§)]\n", /closing \]/],
    ["[unit]\nft = 1[§@x]\n", /atom is @L/],
    ["[unit]\nft = 1[§@Lm]\n", /atom is @L/],
    ["[unit]\nft = 1[§2]\n", /unit symbol is expected/],
    ["[unit]\nft = 1[m §s]\n", /closing \]/],
    ["[unit]\nft = 1[m] +§\n", /number is expected/],
    ["[unit]\nft = 1[m] {§foo}\n", /not an attribute of a unit entry/],
    ["[unit]\nft = 1[m] {prefix, §prefix}\n", /given twice/],
    ["[unit]\nft = 1[m] {§year=2018}\n", /not an attribute of a unit entry/],
    ["[unit]\nft = 1[m] {prefix§\n", /attribute block ends with \}/],
    ["[unit]\n§degX = 1[K] + 5 {prefix}\n", /offset unit takes no prefix/],
    ["[const]\nc = 1[m] {§prefix}\n", /not an attribute of a const entry/],
    ["[const]\nc = 1[m] {year§}\n", /= and a value are expected/],
    ["[const]\nc = 1[m] {year=99§9}\n", /a year is a whole number/],
    ["[const]\nc = 1[m] {year=2018.§5}\n", /a year is a whole number/],
    ["[const]\nc = 1[m] {u=-§1}\n", /uncertainty is not negative/],
    ["[const]\nc = 1[m] §+ 1\n", /unexpected character/],
    ["[prefix]\nk = §0\n", /prefix is positive/],
    ["[prefix]\nk = §-1\n", /prefix is positive/],
    ["[prefix]\nk = 1000§[m]\n", /prefix has no unit/],
    ["[prefix]\nk = 1000 §{prefix}\n", /prefix has no attributes/],
    ["[unit]\nft = 1[m]\n§ft = 2[m]\n", /defined twice with different definitions/],
    ["[prefix]\nk = 1000\n§k = 10\n", /defined twice with different values/],
    ["[unit]\n§a = 1[b]\nb = 2[a]\n", /depends on itself/],
    ["[unit]\n§a = 1[a]\n", /depends on itself/],
    ["[unit]\nm = 1[@L] {prefix}\ndegX = 1[K] + 1\n§x = 1[degX]\nK = 1[@Th]\n", /offset unit/],
  ];
  for (const [marked, message] of cases) {
    test(JSON.stringify(marked), () => {
      const text = marked.replace("§", "");
      const e = err(() => parse(text));
      expect(e.code).toBe("E_COERCE");
      expect(e.message).toMatch(message);
      expect(offsetOf(e)).toBe(marked.indexOf("§"));
      expect((e.detail as { kind?: string }).kind).toBe("unitlib");
    });
  }

  test("a duplicate of the same entry is one entry, and of an equal meaning keeps the later text", () => {
    expect(parse("[unit]\nft = 0.3048[m]\nft = 3048/10000[m]\n").units).toHaveLength(1);
    const p = parse("[unit]\nm = 1[@L]\nm = 1[@L] {prefix}\n");
    expect(p.unitIndex.get("m")?.prefix).toBe(true);
  });

  test("a library written as text still reports the first wrong character past many good lines", () => {
    const good = Array.from({ length: 500 }, (_, i) => `u${i} = ${i + 1}[m]\n`).join("");
    const text = `[unit]\n${good}bad = 1[m\n`;
    const e = err(() => parse(text));
    expect(e.code).toBe("E_COERCE");
    expect(offsetOf(e)).toBe(text.length - 1);
  });
});

describe("limits (MATH.md section 10)", () => {
  const limitOf = (e: ForgeError): { limit: number; what: string } =>
    e.detail as unknown as { limit: number; what: string };

  test("a text over 64 KiB is E_LIMIT_VALUE before anything is read, and 64 KiB is read", () => {
    const e = err(() => parse("x".repeat(L.MAX_TEXT + 1)));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: 65_536, what: "text" });
    const line = "# " + "x".repeat(L.MAX_LINE - 3) + "\n";
    const text = line.repeat(Math.floor(L.MAX_TEXT / line.length));
    expect(text.length).toBeLessThanOrEqual(L.MAX_TEXT);
    expect(parse(text).text).toBe("");
  });

  test("a line over 1024 code units is refused, a line of 1024 is read", () => {
    const ok = "#" + " ".repeat(L.MAX_LINE - 1);
    expect(parse(ok).text).toBe("");
    const e = err(() => parse(ok + " "));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e).limit).toBe(L.MAX_LINE);
  });

  test("4096 entries are read, 4097 are refused (units, prefixes and constants together)", () => {
    const entries = (n: number, from = 0): string =>
      Array.from({ length: n }, (_, i) => `e${from + i} = 1[@L]\n`).join("");
    expect(parse(`[unit]\n${entries(4096)}`).units).toHaveLength(4096);
    const e = err(() => parse(`[unit]\n${entries(4097)}`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: L.MAX_ENTRIES, what: "entries" });
    // 64 KiB bounds the text before the entry cap does for longer entries, so mix the sections to reach the cap
    const mixed = `[unit]\n${entries(2000)}[const]\n${entries(2000)}[prefix]\n${Array.from({ length: 96 }, (_, i) => `p${i} = 10\n`).join("")}`;
    expect(
      parse(mixed).units.length + parse(mixed).consts.length + parse(mixed).prefixes.length,
    ).toBe(4096);
  });

  test("64 section headers are read, 65 are refused", () => {
    expect(parse("[unit]\n".repeat(64)).text).toBe("");
    const e = err(() => parse("[unit]\n".repeat(65)));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e)).toMatchObject({ limit: L.MAX_SECTIONS, what: "sections" });
  });

  test("a symbol of 32 code points is read, 33 are refused", () => {
    expect(parse(`[unit]\n${"a".repeat(32)} = 1[@L]\n`).units).toHaveLength(1);
    expect(parse(`[unit]\n${"\u{10400}".repeat(32)} = 1[@L]\n`).units).toHaveLength(1);
    const e = err(() => parse(`[unit]\n${"a".repeat(33)} = 1[@L]\n`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e).limit).toBe(L.MAX_SYMBOL);
    expect(err(() => parse(`[unit]\nx = 1[${"a".repeat(33)}]\n`)).code).toBe("E_LIMIT_VALUE");
  });

  test("64 digits of mantissa are read, 65 are refused; the same for each part of a fraction", () => {
    expect(parse(`[unit]\nx = ${"1".repeat(64)}[@L]\n`).units).toHaveLength(1);
    expect(parse(`[unit]\nx = 0.${"1".repeat(63)}[@L]\n`).units).toHaveLength(1);
    expect(parse(`[unit]\nx = ${"1".repeat(64)}/${"3".repeat(64)}[@L]\n`).units).toHaveLength(1);
    for (const n of [
      `${"1".repeat(65)}`,
      `0.${"1".repeat(64)}`,
      `${"1".repeat(65)}/3`,
      `1/${"3".repeat(65)}`,
    ]) {
      const e = err(() => parse(`[unit]\nx = ${n}[@L]\n`));
      expect(e.code).toBe("E_LIMIT_VALUE");
    }
  });

  test("a decimal exponent of 64 is read, 65 and a long exponent are refused", () => {
    expect(parse("[unit]\nx = 1e64[@L]\ny = 1e-64[@L]\n").units).toHaveLength(2);
    for (const x of ["1e65", "1e-65", "1e00000", "1e99999999"]) {
      const e = err(() => parse(`[unit]\nx = ${x}[@L]\n`));
      expect(e.code).toBe("E_LIMIT_VALUE");
    }
  });

  test("an exponent of 16 is read, 17 is refused, and so is a sum of exponents past 16", () => {
    expect(parse("[unit]\nx = 1[@L^16]\ny = 1[@L^-16]\n").units).toHaveLength(2);
    for (const x of ["@L^17", "@L^9*@L^8", "@L^1000", "(@L^4)^5"]) {
      const e = err(() => parse(`[unit]\nx = 1[${x}]\n`));
      expect(e.code).toBe("E_LIMIT_VALUE");
      expect(limitOf(e).limit).toBe(L.MAX_EXPONENT);
    }
  });

  test("16 different symbols in an expression are read, 17 are refused", () => {
    const syms = (n: number) => Array.from({ length: n }, (_, i) => `u${i}`).join("*");
    expect(parse(`[unit]\nx = 1[${syms(16)}]\n`).units).toHaveLength(1);
    const e = err(() => parse(`[unit]\nx = 1[${syms(17)}]\n`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e).limit).toBe(L.MAX_TERMS);
  });

  test("8 levels of parentheses are read, 9 are refused", () => {
    const nest = (n: number) => `${"(".repeat(n)}m${")".repeat(n)}`;
    expect(parse(`[unit]\nx = 1[${nest(8)}]\n`).units).toHaveLength(1);
    const e = err(() => parse(`[unit]\nx = 1[${nest(9)}]\n`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e).limit).toBe(L.MAX_DEPTH);
  });

  test("a factor that grows past 4096 bits is refused with E_LIMIT_VALUE, not computed", () => {
    // each step multiplies by 10^64 (213 bits): about 20 steps pass 4096 bits
    const steps = Array.from(
      { length: 30 },
      (_, i) => `a${i} = 1e64[${i === 0 ? "@L" : `a${i - 1}`}]\n`,
    ).join("");
    const e = err(() => parse(`[unit]\n${steps}`));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e).limit).toBe(L.MAX_FACTOR_BITS);
    // 19 steps (4047 bits) are fine
    expect(parse(`[unit]\n${steps.split("\n").slice(0, 19).join("\n")}\n`).units).toHaveLength(19);
  });

  test("a power too large for the cap is refused before the power is taken", () => {
    const e = err(() => parse("[unit]\nbig = 1e64[@L]\nx = 1[big^16]\ny = 1[x^16]\nz = 1[y^16]\n"));
    expect(e.code).toBe("E_LIMIT_VALUE");
  });

  test("dimension exponents and powers of pi are capped at 127", () => {
    const e = err(() => parse("[unit]\nd1 = 1[@L^16]\nd2 = 1[d1^16]\n"));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(limitOf(e).limit).toBe(L.MAX_DIM_EXPONENT);
    const p = err(() => parse("[unit]\np1 = 1[@pi^16]\np2 = 1[p1^16]\n"));
    expect(p.code).toBe("E_LIMIT_VALUE");
    // 127 is read: L^16 * 7 = 112, and 8 steps of 16 are 128
    expect(parse("[unit]\nd1 = 1[@L^16]\nd2 = 1[d1^7]\n").units).toHaveLength(2);
  });

  test("a chain of 3500 units, each defined by the one before, resolves without recursion", () => {
    const text = `[unit]\nu0 = 1[@L]\n${Array.from({ length: 3499 }, (_, i) => `u${i + 1} = 1[u${i}]\n`).join("")}`;
    expect(text.length).toBeLessThan(L.MAX_TEXT);
    const p = parse(text);
    expect(p.units).toHaveLength(3500);
    expect(dimText(p.resolvedUnits.get("u3499")?.dim ?? [])).toBe("L");
  });

  test("a hostile text of 64 KiB of brackets, parentheses and signs is refused in linear time", () => {
    const t0 = performance.now();
    for (const body of [
      "[".repeat(L.MAX_TEXT),
      "(".repeat(L.MAX_TEXT),
      "[unit]\nx = 1[" + "(".repeat(1000) + "\n",
      "-".repeat(1000),
      "[unit]\n" + "x = 1[m] {".repeat(100),
    ]) {
      const e = err(() => parse(body.slice(0, L.MAX_TEXT)));
      expect(["E_COERCE", "E_LIMIT_VALUE"]).toContain(e.code);
    }
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe("resolution", () => {
  const lib = (t: string): UnitlibPayload => parse(t);

  test("an entry that names a unit the library does not define is open, and a merge closes it", () => {
    const user = lib("[unit]\nfurlong = 201.168[m]\n[const]\nc = 299792458[m/s]\n");
    expect(user.resolvedUnits.get("furlong")).toBeNull();
    expect(user.resolvedConsts.get("c")).toBeNull();
    const merged = mergeUnitlib(baseLibrary(), user);
    expect(merged.resolvedUnits.get("furlong")?.factor).toEqual({ n: 25146n, d: 125n });
    expect(dimText(merged.resolvedUnits.get("furlong")?.dim ?? [])).toBe("L");
    expect(merged.resolvedConsts.get("c")?.factor).toEqual({ n: 299792458n, d: 1n });
    expect(dimText(merged.resolvedConsts.get("c")?.dim ?? [])).toBe("L T^-1");
    expect(lookupConst(merged, "c").entry.sym).toBe("c");
    // an open entry cannot be used to resolve an expression
    expect(err(() => resolveUnitText(user, "furlong")).message).toMatch(
      /names a unit the library does not define/,
    );
    expect(err(() => lookupConst(user, "c")).message).toMatch(
      /names a unit the library does not define/,
    );
  });

  test("resolveUnitText: unknown unit, text errors with offsets, ambiguity", () => {
    const b = baseLibrary();
    const u = err(() => resolveUnitText(b, "m/fathom"));
    expect(u.code).toBe("E_RANGE");
    expect(u.detail).toMatchObject({ reason: "unknown unit", symbol: "fathom" });
    const s = err(() => resolveUnitText(b, "m/(s"));
    expect(s.code).toBe("E_COERCE");
    expect(offsetOf(s)).toBe(4);
    expect(err(() => resolveUnitText(b, "")).code).toBe("E_COERCE");
    expect(err(() => resolveUnitText(b, "m s")).code).toBe("E_COERCE");
    expect(err(() => resolveUnitText(b, "m]")).code).toBe("E_COERCE");
    expect(err(() => resolveUnitText(b, "x".repeat(L.MAX_LINE + 1))).code).toBe("E_LIMIT_VALUE");
    const amb = lib(
      "[unit]\nm = 1[@L] {prefix}\nam = 5[@L] {prefix}\n[prefix]\nd = 0.1\nda = 10\n",
    );
    const a = err(() => resolveUnitText(amb, "dam"));
    expect(a.code).toBe("E_RANGE");
    expect(reasonOf(a)).toBe("ambiguous");
    // an exact symbol is never ambiguous
    expect(
      resolveUnitText(
        lib(
          "[unit]\ndam = 7[@L]\nm = 1[@L] {prefix}\nam = 5[@L] {prefix}\n[prefix]\nd = 0.1\nda = 10\n",
        ),
        "dam",
      ).resolved.factor,
    ).toEqual({ n: 7n, d: 1n });
  });

  test("a library that makes a symbol ambiguous is refused when it is built", () => {
    // `dam` appears in a definition: deca-metre or deci-attometre
    const e = err(() =>
      lib(
        "[unit]\nm = 1[@L] {prefix}\nam = 5[@L] {prefix}\nx = 1[dam]\n[prefix]\nd = 0.1\nda = 10\n",
      ),
    );
    expect(e.code).toBe("E_COERCE");
    expect(e.detail).toMatchObject({ reason: "ambiguous" });
    expect(offsetOf(e)).toBe(
      at(
        "[unit]\nm = 1[@L] {prefix}\nam = 5[@L] {prefix}\nx = 1[dam]\n[prefix]\nd = 0.1\nda = 10\n",
        "x = 1[dam]",
      ),
    );
  });

  test("an exact unit wins over a prefix reading (min is the minute)", () => {
    const b = baseLibrary();
    expect(resolveUnitText(b, "min").resolved.factor).toEqual({ n: 60n, d: 1n });
    expect(resolveUnitText(b, "ft").resolved.dim).toEqual([1, 0, 0, 0, 0, 0, 0]);
  });

  test("an offset unit stands alone in an expression, and not in a definition", () => {
    const b = baseLibrary();
    expect(resolveUnitText(b, "degC").resolved.offset).toEqual({ n: 5463n, d: 20n });
    for (const x of ["degC^2", "degC/s", "s*degC", "kdegC"]) {
      expect(err(() => resolveUnitText(b, x)).code).toBe("E_RANGE");
    }
    expect(reasonOf(err(() => resolveUnitText(b, "degC/s")))).toBe("affine");
    // two offset scales cannot be combined by a merge into a cyclic or compound definition either
    const e = err(() => mergeUnitlib(b, lib("[unit]\nbad = 1[degC]\n")));
    expect(e.code).toBe("E_RANGE");
    expect(reasonOf(e)).toBe("affine");
  });

  test("a cycle that only a merge makes is refused by the merge (E_RANGE, reason cycle)", () => {
    const a = lib("[unit]\nx = 2[y]\n");
    const b = lib("[unit]\ny = 3[x]\n");
    const e = err(() => mergeUnitlib(a, b));
    expect(e.code).toBe("E_RANGE");
    expect(e.detail).toMatchObject({ reason: "cycle", symbol: "x" });
  });

  test("units defined in terms of other units of the library resolve in dependency order", () => {
    // written against the order of dependency: mile (5280 ft), foot (12 in), inch (0.0254 m), metre
    const p = lib("[unit]\nmi = 5280[ft]\nft = 12[in]\nin = 0.0254[m]\nm = 1[@L] {prefix}\n");
    expect(p.resolvedUnits.get("mi")?.factor).toEqual({ n: 201168n, d: 125n }); // 1609.344
    expect(p.resolvedUnits.get("ft")?.factor).toEqual({ n: 381n, d: 1250n }); // 0.3048
    expect(dimText(p.resolvedUnits.get("mi")?.dim ?? [])).toBe("L");
  });
});

describe("merge (MATH.md section 7.3)", () => {
  const lib = (t: string): UnitlibPayload => parse(t);
  const a = lib(
    "[unit]\nft = 0.3048[m]\nm = 1[@L] {prefix}\n[prefix]\nk = 1000\n[const]\nc = 299792458[m/s]\n",
  );

  test("a symbol only one library defines is kept; both sections of both libraries are in the result", () => {
    const b = lib("[unit]\nyd = 0.9144[m]\n[prefix]\nM = 1e6\n[const]\ng_n = 9.80665[m/s^2]\n");
    const m = mergeUnitlib(a, b);
    expect(m.units.map((u) => u.sym)).toEqual(["ft", "m", "yd"]);
    expect(m.prefixes.map((p) => p.sym)).toEqual(["M", "k"]);
    expect(m.consts.map((c) => c.sym)).toEqual(["c", "g_n"]);
  });

  test("an entry both define and mean the same: the later text and attributes win", () => {
    const b = lib("[unit]\nft = 12[in]\nin = 0.0254[m]\nm = 1[@L]\n");
    const m = mergeUnitlib(a, b);
    expect(m.unitIndex.get("ft")?.def.terms).toEqual([{ sym: "in", exp: 1 }]);
    expect(m.unitIndex.get("m")?.prefix).toBe(false); // the later entry has no {prefix}
    const m2 = mergeUnitlib(b, a);
    expect(m2.unitIndex.get("ft")?.def.terms).toEqual([{ sym: "m", exp: 1 }]);
    expect(m2.unitIndex.get("m")?.prefix).toBe(true);
    // the meaning is the same either way
    expect(m.resolvedUnits.get("ft")).toEqual(m2.resolvedUnits.get("ft"));
  });

  test("a unit defined with a different factor or dimension is a conflict, naming both definitions", () => {
    for (const [other, left, right] of [
      ["[unit]\nft = 0.3049[m]\n", "0.3048[m]", "0.3049[m]"],
      ["[unit]\nft = 0.3048[s]\n", "0.3048[m]", "0.3048[s]"],
      ["[unit]\nft = 12[in]\n", "0.3048[m]", "12[in]"], // cannot be shown equal: `in` is not defined there
    ] as const) {
      const e = err(() => mergeUnitlib(a, lib(other)));
      expect(e.code).toBe("E_RANGE");
      expect(e.detail).toMatchObject({
        reason: "conflict",
        section: "unit",
        symbol: "ft",
        left,
        right,
      });
    }
    // two libraries that cannot be told apart by their own meaning but differ once merged still conflict at the symbol
    const e = err(() => mergeUnitlib(lib("[unit]\nq = 1[m]\n"), lib("[unit]\nq = 1[@L]\n")));
    expect(reasonOf(e)).toBe("conflict");
  });

  test("a prefix with another value is a conflict; with the same value it is kept", () => {
    expect(() => mergeUnitlib(a, lib("[prefix]\nk = 1024\n"))).toThrowError(
      /prefix 'k' is defined differently/,
    );
    expect(mergeUnitlib(a, lib("[prefix]\nk = 1e3\n")).prefixes).toHaveLength(1);
  });

  test("a constant with another value is a conflict; with the same value year and uncertainty follow the later", () => {
    const e = err(() => mergeUnitlib(a, lib("[const]\nc = 300000000[m/s]\n")));
    expect(e.detail).toMatchObject({ reason: "conflict", section: "const", symbol: "c" });
    const m = mergeUnitlib(a, lib("[const]\nc = 299792458[m/s] {year=2019}\n"));
    expect(m.constIndex.get("c")?.year).toBe(2019);
  });

  test("the empty library is the identity, merge is idempotent and associative, and the base merges with itself", () => {
    const empty = lib("");
    expect(mergeUnitlib(a, empty).text).toBe(a.text);
    expect(mergeUnitlib(empty, a).text).toBe(a.text);
    expect(mergeUnitlib(a, a).text).toBe(a.text);
    const b = lib("[unit]\nyd = 0.9144[m]\n");
    const c = lib("[unit]\nfurlong = 201.168[m]\n[prefix]\nM = 1e6\n");
    expect(mergeUnitlib(mergeUnitlib(a, b), c).text).toBe(mergeUnitlib(a, mergeUnitlib(b, c)).text);
    expect(mergeUnitlib(mergeUnitlib(a, b), c).hash).toBe(mergeUnitlib(a, mergeUnitlib(b, c)).hash);
    const base = baseLibrary();
    expect(mergeUnitlib(base, base).hash).toBe(base.hash);
  });

  test("merge is order independent when the libraries agree on every shared symbol", () => {
    const b = lib("[unit]\nyd = 0.9144[m]\nft = 0.3048[m]\n[const]\nc = 299792458[m/s]\n");
    expect(mergeUnitlib(a, b).hash).toBe(mergeUnitlib(b, a).hash);
  });

  test("the base library merges with a user library of furlongs, and the result is checked in full", () => {
    const user = lib(
      "[unit]\nfurlong = 201.168[m]\nnmi = 1852[m]\nkn = 1852/3600[m/s]\n[const]\nc = 299792458[m/s]\n",
    );
    const m = mergeUnitlib(baseLibrary(), user);
    expect(m.units).toHaveLength(baseLibrary().units.length + 1);
    expect(resolveUnitText(m, "furlong/h").resolved.factor).toEqual({ n: 1397n, d: 25000n });
    // `nmi` and `kn` are in the base with the same meaning: no conflict
  });

  test("more than 4096 entries after the merge is E_LIMIT_VALUE", () => {
    const many = (from: number, n: number) =>
      lib(`[unit]\n${Array.from({ length: n }, (_, i) => `e${from + i} = 1[@L]\n`).join("")}`);
    const e = err(() => mergeUnitlib(many(0, 3000), many(3000, 1097)));
    expect(e.code).toBe("E_LIMIT_VALUE");
    expect(mergeUnitlib(many(0, 3000), many(3000, 1096)).units).toHaveLength(4096);
  });
});

describe("determinism (MATH.md section 7.5)", () => {
  /** A small seeded generator, so a failure reproduces. */
  function rng(seed: number): () => number {
    let s = seed >>> 0 || 1;
    return () => {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 0x1_0000_0000;
    };
  }

  test("random libraries: the canonical text is a fixed point and the hash does not depend on the order of the lines", () => {
    const r = rng(20261221);
    for (let round = 0; round < 60; round++) {
      const n = 3 + Math.floor(r() * 25);
      const lines: string[] = [];
      for (let i = 0; i < n; i++) {
        const num =
          r() < 0.3
            ? `${1 + Math.floor(r() * 99)}/${1 + Math.floor(r() * 99)}`
            : `${(r() * 1000).toFixed(Math.floor(r() * 5))}`;
        if (Number(num.split("/")[0]) === 0 || num.startsWith("0.000")) continue;
        const dep = i === 0 || r() < 0.4 ? "@L" : `w${Math.floor(r() * i)}`;
        const exp = r() < 0.3 ? `^${1 + Math.floor(r() * 3)}` : "";
        lines.push(`w${i} = ${num}[${dep}${exp}]${r() < 0.3 ? " {prefix}" : ""}`);
      }
      const shuffled = [...lines].sort(() => r() - 0.5);
      const a = parse(`[unit]\n${lines.join("\n")}\n`);
      const b = parse(`# shuffled\n[unit]\n${shuffled.map((l) => `  ${l}  # c`).join("\r\n")}\n`);
      expect(b.hash).toBe(a.hash);
      expect(parse(a.text).text).toBe(a.text);
      expect(unitlibKind.equals(a, b)).toBe(true);
    }
  });

  test("the same text gives the same payload twice, and the base library is one value", () => {
    expect(parse(baseLibrary().text)).toEqual(parse(baseLibrary().text));
    expect(baseLibrary()).toBe(baseLibrary());
  });
});
