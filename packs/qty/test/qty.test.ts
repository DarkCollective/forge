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
 * The `qty` kind and its words through a real runtime with the math and qty packs loaded (MATH.md sections 5.7, 6.2 and
 * 12, M3.2): the traces T4 and T5, dimension errors with their detail, exact conversion (a seeded round trip over random
 * compatible units), demotion, offset and angle units, complex quantities, the exactness rule, the decline to higher
 * kinds, plain numbers and the options, the text form with hostile input and offsets, limits, and the charge.
 */
import { ForgeError, ext, getExtKind, kindConformance, registerExtKind } from "@forge/lang";
import type { ExtKind, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { RANK, declineAbove } from "@forge/packs/kernel";
import { qtyKind } from "../src/kinds/qty/kind.js";
import { UNIT_AGG, parseQty } from "../src/kinds/qty/payload.js";
import { unitsError } from "../src/kinds/qty/value.js";
import { makeRunner, textOf } from "./helpers/runtime.js";
import type { Runner } from "./helpers/runtime.js";

let R: Runner;
beforeAll(async () => {
  R = await makeRunner();
});

const text = (src: string, options?: Record<string, string | number | boolean>): Promise<string> =>
  R.text(src, options);

/** The code and the detail of a failing run. */
async function failure(
  src: string,
  opts?: Record<string, string>,
): Promise<{ code: string; message: string; detail: Record<string, unknown> }> {
  const r = await R.fail(src, opts);
  return {
    code: r.error.code,
    message: r.error.message,
    detail: (r.error.detail ?? {}) as Record<string, unknown>,
  };
}

/** The error a function throws, as a `ForgeError`. */
function thrown(f: () => unknown): ForgeError {
  try {
    f();
  } catch (e) {
    if (e instanceof ForgeError) return e;
    throw e;
  }
  throw new Error("expected an error");
}

describe("the kind", () => {
  test("has the name, the rank and the tag of the manifest, and no stub left", () => {
    expect(qtyKind.kind).toBe("qty");
    expect(qtyKind.rank).toBe(RANK.qty);
    expect(RANK.qty).toBe(30);
    expect(getExtKind("qty")?.methods).toBeDefined();
    expect(getExtKind("qty")?.verbs).toBeDefined();
  });

  test("passes kindConformance with a small and a 5000-digit sample", () => {
    const digits = "7".repeat(5000);
    const problems = kindConformance(qtyKind, {
      small: parseQty("2[m]"),
      large: parseQty(`${digits}[kg*m/s^2]`),
      other: parseQty("2[s]"),
      minBytes: (p) => Math.ceil(p.unitText.length),
      text: "(3+4i)[ohm]",
    });
    expect(problems).toEqual([]);
  });

  test("sizeOf is the cached byte count and equals is deterministic", () => {
    const p = parseQty("1/3[m/s^2]");
    expect(qtyKind.sizeOf(p)).toBe(p.bytes);
    expect(Object.isFrozen(p)).toBe(true);
    expect(qtyKind.equals(p, parseQty("1/3[m/s^2]"))).toBe(true);
    expect(qtyKind.equals(parseQty("1000[m]"), parseQty("1[km]"))).toBe(false);
    expect(qtyKind.equals(parseQty("1[m]"), parseQty("1.0[m]"))).toBe(false);
    expect(qtyKind.equals(parseQty("2[m*s]"), parseQty("2[s*m]"))).toBe(true);
    expect(qtyKind.equals(parseQty("(1+2i)[m]"), parseQty("(1+2i)[m]"))).toBe(true);
  });

  test("the text form round trips: canonical text reads back to an equal quantity", () => {
    for (const t of [
      "2[m]",
      "-7[kg]",
      "1/3[m/s^2]",
      "-9.81[m/s^2]",
      "1.5e-7[s]",
      "(3+4i)[ohm]",
      "(1/2-3/4i)[V]",
      "(1.5+2.5i)[A]",
      "2[1]",
      "3[kg*m/s^2]",
      "5[1/s]",
      "0.0[K]",
      "-0.0[m]",
      "20[degC]",
    ]) {
      const p = parseQty(t);
      expect(qtyKind.toText(p, 1000)).toBe(t);
      expect(qtyKind.equals(parseQty(qtyKind.toText(p, 1000)), p)).toBe(true);
    }
    // a unit is written in its canonical order, and spaces are read
    expect(qtyKind.toText(parseQty("2[m*kg/s/s]"), 100)).toBe("2[kg*m/s^2]");
    expect(qtyKind.toText(parseQty("2[ m / s ]"), 100)).toBe("2[m/s]");
    // a value is demoted: 4/2 is 2, a complex value with no imaginary part is real
    expect(qtyKind.toText(parseQty("4/2[m]"), 100)).toBe("2[m]");
    expect(qtyKind.toText(parseQty("(3+0i)[m]"), 100)).toBe("3[m]");
    expect(qtyKind.toText(parseQty("2[m]"), 3)).toBe("2[m");
  });
});

describe("the literal and the words", () => {
  test("literals", async () => {
    expect(await text('qty"2[m]"')).toBe("qty:2[m]");
    expect(await text('qty"1/3[m/s^2]"')).toBe("qty:1/3[m/s^2]");
    expect(await text('qty"(3+4i)[ohm]"')).toBe("qty:(3+4i)[ohm]");
    expect(await text('qty"-9.81[m/s^2]"')).toBe("qty:-9.81[m/s^2]");
    // a literal does not demote; a method does
    expect(await text('qty"2[1]"')).toBe("qty:2[1]");
    expect(await text('qty"2[1]" qty:norm')).toBe("int:2");
  });

  test("qty:make reads the unit in the base library, qty:make-with in another", async () => {
    expect(await text('2 "m" qty:make')).toBe("qty:2[m]");
    expect(await text('9.81 "m/s^2" qty:make')).toBe("qty:9.81[m/s^2]");
    expect(await text('1 2 rat:make "J" qty:make')).toBe("qty:1/2[J]");
    expect(await text('3 4 cplx:make "ohm" qty:make')).toBe("qty:(3+4i)[ohm]");
    const lib = '"[unit]\\nfurlong = 201.168[m]\\n" unitlib:parse unitlib:base swap unitlib:merge';
    expect(await text(`2 "furlong" ${lib} qty:make-with qty:unit`)).toBe("str:furlong");
    expect(await text(`2 "furlong" ${lib} qty:make-with "m" ${lib} qty:convert-with`)).toBe(
      "qty:50292/125[m]",
    );
    expect((await failure('2 "furlong" qty:make')).code).toBe("E_RANGE");
    expect((await failure('"x" "m" qty:make')).code).toBe("E_TYPE");
    expect((await failure('2 "m" 3 qty:make-with')).code).toBe("E_TYPE");
  });

  test("qty:value, qty:unit, qty:dimension of quantities and of plain numbers", async () => {
    expect(await text('qty"3[kg*m/s^2]" qty:value')).toBe("int:3");
    expect(await text('qty"(3+4i)[ohm]" qty:value')).toBe("cplx:3+4i");
    expect(await text('qty"3[kg*m/s^2]" qty:unit')).toBe("str:kg*m/s^2");
    expect(await text('qty"3[kg*m/s^2]" qty:dimension')).toBe("str:L M T^-2");
    expect(await text('qty"3[rad]" qty:dimension')).toBe("str:1");
    expect(await text("5 qty:value 5 qty:unit 5 qty:dimension")).toBe("int:5 str:1 str:1");
    expect((await failure('"x" qty:value')).code).toBe("E_TYPE");
  });
});

describe("traces T4 and T5 (MATH.md section 5.7)", () => {
  test("T4: a dimension mismatch is E_UNITS with the two dimensions", async () => {
    const f = await failure('qty"1[m]" qty"1[s]" +');
    expect(f.code).toBe("E_UNITS");
    expect(f.detail.dimension).toEqual({ left: "L", right: "T" });
    const g = await failure('qty"1[m]" 1 +');
    expect(g.code).toBe("E_UNITS");
    expect(g.detail.dimension).toEqual({ left: "L", right: "1" });
    expect(await text('qty"1[m]" 2 *')).toBe("qty:2[m]");
  });

  test("T5: a cplx lifted into a quantity, the value kept as a cplx", async () => {
    expect(await text('cplx"1+i" qty"2[m]" *')).toBe("qty:(2+2i)[m]");
    expect(await text('qty"2[m]" cplx"1+i" *')).toBe("qty:(2+2i)[m]");
    const f = await failure('cplx"1+i" qty"2[m]" +');
    expect(f.code).toBe("E_UNITS");
    expect(f.detail.dimension).toEqual({ left: "1", right: "L" });
    expect(await text('qty"(1+1i)[m]" qty"(1-1i)[m]" *')).toBe("qty:2[m^2]");
  });

  test("E_UNITS is catchable", async () => {
    expect(await text('[ qty"1[m]" qty"1[s]" + ] [ drop 7 ] try')).toBe("int:7");
  });
});

describe("the message of E_UNITS names the dimensions", () => {
  const message = async (src: string): Promise<string> => (await failure(src)).message;

  test("a base dimension, a named derived one, an unnamed one and a plain number", async () => {
    expect(await message('qty"1[km]" qty"2[s]" +')).toBe(
      "+: the dimensions differ, length and time",
    );
    expect(await message('qty"1[J]" qty"1[m/s]" -')).toBe(
      "-: the dimensions differ, energy or torque and speed",
    );
    expect(await message('qty"1[m^2*kg/s^4]" qty"1[Hz]" +')).toBe(
      "+: the dimensions differ, length^2 * mass * time^-4 and frequency or rate",
    );
    expect(await message('qty"1[m]" 1 +')).toBe(
      "+: the dimensions differ, length and a plain number",
    );
  });

  test("the detail keeps the dimension symbols", async () => {
    const f = await failure('qty"1[J]" qty"1[K*mol*cd*A]" +');
    expect(f.detail).toEqual({
      dimension: { left: "L^2 M T^-2", right: "I Th N J" },
      word: "+",
    });
    expect(f.message).toBe(
      "+: the dimensions differ, energy or torque and " +
        "electric current * temperature * amount of substance * luminous intensity",
    );
  });

  test("different dimensions never give the same words", () => {
    const agg = (dim: number[]) => ({ ...UNIT_AGG, dim });
    const exps = [-3, -2, -1, 0, 1, 2, 3];
    const dims = exps.flatMap((l) =>
      exps.flatMap((m) => exps.flatMap((t) => exps.map((i) => [l, m, t, i, 0, 0, 0]))),
    );
    for (const k of [4, 5, 6]) dims.push(UNIT_AGG.dim.map((_, j) => (j === k ? 1 : 0)));
    const messages = dims.map((d) => unitsError("+", agg(d), UNIT_AGG).message);
    expect(new Set(messages).size).toBe(dims.length);
  });
});

describe("arithmetic", () => {
  test("+ and - convert the right operand to the unit of the left, exactly", async () => {
    expect(await text('qty"2[m]" qty"3[km]" +')).toBe("qty:3002[m]");
    expect(await text('qty"2[km]" qty"3[m]" +')).toBe("qty:2003/1000[km]");
    expect(await text('qty"1[ft]" qty"1[in]" -')).toBe("qty:11/12[ft]");
    expect(await text('qty"1[ft]" qty"12[in]" -')).toBe("qty:0[ft]");
    expect(await text('qty"5[N]" qty"1[kg*m/s^2]" +')).toBe("qty:6[N]");
    expect(await text('qty"1[m]" qty"1[m]" neg +')).toBe("qty:0[m]");
  });

  test("* and / combine the exponents; division is exact", async () => {
    expect(await text('qty"6[m]" qty"3[s]" /')).toBe("qty:2[m/s]");
    expect(await text('qty"1[m]" qty"3[s]" /')).toBe("qty:1/3[m/s]");
    expect(await text('qty"2[m]" qty"3[m]" *')).toBe("qty:6[m^2]");
    expect(await text('qty"2[kg]" qty"3[m]" * qty"1[s]" qty"1[s]" * /')).toBe("qty:6[kg*m/s^2]");
    expect(await text('qty"6[m]" 4 /')).toBe("qty:3/2[m]");
    expect(await text('6 qty"4[s]" /')).toBe("qty:3/2[1/s]");
    expect(await text('qty"6[m]" 4.0 /')).toBe("qty:1.5[m]");
    expect(await text('qty"6[m]" qty"2[m]" *')).toBe("qty:12[m^2]");
    expect((await failure('qty"6[m]" 0 /')).code).toBe("E_DIV_ZERO");
    expect((await failure('qty"6[m]" qty"0[s]" /')).code).toBe("E_DIV_ZERO");
    // the same symbol made in two ways is merged, units that merely agree in dimension are not
    expect(await text('qty"2[m]" qty"3[km]" *')).toBe("qty:6[km*m]");
  });

  test("pow takes an integer exponent and multiplies the exponents of the unit", async () => {
    expect(await text('qty"2[m]" 3 pow')).toBe("qty:8[m^3]");
    expect(await text('qty"2[m]" -2 pow')).toBe("qty:1/4[1/m^2]");
    expect(await text('qty"2[m/s]" 0 pow')).toBe("int:1");
    expect(await text('qty"2[m]" 1 pow')).toBe("qty:2[m]");
    expect(await text('qty"(1+1i)[m]" 2 pow')).toBe("qty:(2i)[m^2]");
    expect((await failure('qty"2[m]" 0.5 pow')).code).toBe("E_TYPE");
    expect((await failure('qty"2[m]" rat"1/2" pow')).code).toBe("E_TYPE");
    expect((await failure('qty"2[m]" qty"2[s]" pow')).code).toBe("E_TYPE");
    expect((await failure('qty"2[m]" 17 pow')).code).toBe("E_LIMIT_VALUE");
    expect((await failure('qty"2[m^9]" 2 pow')).code).toBe("E_LIMIT_VALUE");
    expect((await failure('qty"2[m]" 0.5 fpow')).code).toBe("E_TYPE");
  });

  test("neg, abs and sqrt", async () => {
    expect(await text('qty"2[m]" neg')).toBe("qty:-2[m]");
    expect(await text('qty"-2.5[m]" abs')).toBe("qty:2.5[m]");
    expect(await text('qty"(3+4i)[ohm]" abs')).toBe("qty:5[ohm]");
    expect(await text('qty"(3+4i)[ohm]" neg')).toBe("qty:(-3-4i)[ohm]");
    expect(await text('qty"4[m^2]" sqrt')).toBe("qty:2[m]");
    expect(await text('qty"9/4[m^2/s^4]" sqrt')).toBe("qty:3/2[m/s^2]");
    expect(await text('qty"2.0[m^2]" sqrt')).toBe("qty:1.4142135623730951[m]");
    const odd = await failure('qty"4[m]" sqrt');
    expect(odd.code).toBe("E_RANGE");
    expect(odd.detail.reason).toBe("odd exponent");
    // no exact root of an exact value: the math rule (exact mode refuses, approx gives a num)
    expect((await failure('qty"2[m^2]" sqrt')).code).toBe("E_RANGE");
    expect(await text('qty"2[m^2]" sqrt', { "math.mode": "approx" })).toBe(
      "qty:1.4142135623730951[m]",
    );
  });

  test("min, max, compare and the orders convert to a common unit", async () => {
    expect(await text('qty"2[m]" qty"300[cm]" min')).toBe("qty:2[m]");
    expect(await text('qty"2[m]" qty"300[cm]" max')).toBe("qty:300[cm]");
    expect(await text('qty"2[m]" qty"200[cm]" min')).toBe("qty:2[m]"); // a tie goes to the first
    expect(await text('qty"2[m]" qty"300[cm]" <')).toBe("bool:true");
    expect(await text('qty"2[m]" qty"200[cm]" <=')).toBe("bool:true");
    expect(await text('qty"2[m]" qty"200[cm]" >')).toBe("bool:false");
    expect(await text('qty"3[ft]" qty"1[yd]" >=')).toBe("bool:true");
    expect(await text('qty"1/3[m]" qty"0.5[m]" <')).toBe("bool:true");
    expect((await failure('qty"2[m]" qty"2[s]" <')).code).toBe("E_UNITS");
    expect((await failure('qty"2[m]" 2 max')).code).toBe("E_UNITS");
    expect((await failure('qty"(1+i)[m]" qty"2[m]" <')).code).toBe("E_TYPE");
    expect((await failure('qty"(1+i)[m]" qty"2[m]" min')).code).toBe("E_TYPE");
  });

  test("= is structural: the same value in the same unit", async () => {
    expect(await text('qty"2[m]" qty"2[m]" =')).toBe("bool:true");
    expect(await text('qty"1000[m]" qty"1[km]" =')).toBe("bool:false");
    expect(await text('qty"1000[m]" qty"1[km]" "m" qty:convert =')).toBe("bool:true");
    expect(await text('qty"1000[m]" qty:base qty"1[km]" qty:base =')).toBe("bool:true");
    expect(await text('qty"2[m]" 2 =')).toBe("bool:false");
  });

  test("a lifted operand: rat, num and cplx beside a quantity", async () => {
    expect(await text('qty"2[m]" rat"1/2" *')).toBe("qty:1[m]");
    expect(await text('rat"1/2" qty"3[m]" *')).toBe("qty:3/2[m]");
    expect(await text('qty"2[m]" 1.5 *')).toBe("qty:3.0[m]");
    expect(await text('2 qty"3[m]" *')).toBe("qty:6[m]");
    expect((await failure('qty"2[m]" "x" +')).code).toBe("E_TYPE");
  });
});

describe("dimensionless results", () => {
  test("a pure ratio demotes to a number, with the exact factor", async () => {
    expect(await text('qty"6[m]" qty"3[m]" /')).toBe("int:2");
    expect(await text('qty"2[m]" qty"3[km]" /')).toBe("rat:1/1500");
    expect(await text('qty"1[h]" qty"1[min]" /')).toBe("int:60");
    expect(await text('qty"1[m]" qty"1[s]" / qty"1[s]" *  qty"1[m]" /')).toBe("int:1");
    expect(await text('qty"2[m]" 0 pow')).toBe("int:1");
    expect(await text('2 "m/km" qty:make')).toBe("rat:1/500");
    expect(await text('qty"(2+2i)[m]" qty"(1+1i)[m]" /')).toBe("int:2");
    expect(await text('qty"1.5[m]" qty"3[m]" /')).toBe("num:0.5");
  });

  test("a unit that is itself dimensionless keeps the quantity (the angle rule)", async () => {
    expect(await text('2 "rad" qty:make')).toBe("qty:2[rad]");
    expect(await text('90 "deg" qty:make')).toBe("qty:90[deg]");
    expect(await text('qty"2[rad]" 3 *')).toBe("qty:6[rad]");
    expect(await text('qty"2[rad]" qty"3[s]" * qty"1[s]" /')).toBe("qty:6[rad]");
    expect(await text('qty"90[deg]" qty"90[deg]" /')).toBe("int:1");
    expect(await text('qty"2[rad]" qty"1[rad]" /')).toBe("int:2");
    expect(await text('qty"2[rad]" qty"3[rad]" *')).toBe("qty:6[rad^2]");
    expect(await text('qty"2[rad]" qty:dimension')).toBe("str:1");
    expect(await text('qty"3[rad]" qty"1[deg]" /')).toBe("qty:3[rad/deg]");
  });

  test("an angle quantity adds in the unit of the left; a plain number beside it is E_UNITS", async () => {
    expect(await text('qty"90[deg]" qty"100[grad]" +')).toBe("qty:180[deg]");
    expect(await text('qty"1[turn]" qty"90[deg]" +')).toBe("qty:5/4[turn]");
    expect(await text('qty"1[rad]" qty"1[rad]" +')).toBe("qty:2[rad]");
    expect(await text('qty"180[deg]" qty"1[rad]" +')).toMatch(
      /^qty:2\.\d+e?\d*\[deg\]$|^qty:\d+\.\d+\[deg\]$/,
    );
    for (const src of [
      'qty"2[rad]" 1 +',
      '1 qty"2[rad]" +',
      'qty"90[deg]" 1 -',
      'qty"90[deg]" 1 <',
      '1 qty"90[deg]" min',
      'qty"1[turn]" 3 max',
      'qty"1[turn]" 0.5 +',
    ]) {
      const e = await failure(src);
      expect(e.code, src).toBe("E_UNITS");
      expect(e.detail.dimension, src).toEqual({ left: "1", right: "1" });
      expect(e.message, src).toContain("1[rad] or 1[deg]");
    }
    // multiplying or dividing by a plain number still works; so does a plain number beside another unit-1 quantity
    expect(await text('qty"2[rad]" 3 *')).toBe("qty:6[rad]");
    expect(await text('qty"6[deg]" 3 /')).toBe("qty:2[deg]");
    expect(await text('qty"2[rad]" qty"1[1]" *')).toBe("qty:2[rad]");
  });
});

describe("converting", () => {
  test("exact conversion of every kind of value", async () => {
    expect(await text('qty"1[mi]" "km" qty:convert')).toBe("qty:25146/15625[km]");
    expect(await text('qty"1[ft]" "in" qty:convert')).toBe("qty:12[in]");
    expect(await text('qty"1[in]" "mm" qty:convert')).toBe("qty:127/5[mm]");
    expect(await text('qty"36[km/h]" "m/s" qty:convert')).toBe("qty:10[m/s]");
    expect(await text('qty"1/3[ft]" "in" qty:convert')).toBe("qty:4[in]");
    expect(await text('qty"1.5[ft]" "in" qty:convert')).toBe("qty:18.0[in]");
    expect(await text('qty"(3+4i)[kohm]" "ohm" qty:convert')).toBe("qty:(3000+4000i)[ohm]");
    expect(await text('qty"2[N]" "kg*m/s^2" qty:convert')).toBe("qty:2[kg*m/s^2]");
    expect(await text('qty"1[Wh]" "J" qty:convert')).toBe("qty:3600[J]");
    expect(await text('qty"2[m]" "m" qty:convert')).toBe("qty:2[m]");
    expect(await text('5 "m" qty:make "mm" qty:convert qty:value')).toBe("int:5000");
  });

  test("a wrong dimension is E_UNITS, an unknown unit E_RANGE", async () => {
    const f = await failure('qty"1[m]" "s" qty:convert');
    expect(f.code).toBe("E_UNITS");
    expect(f.detail.dimension).toEqual({ left: "L", right: "T" });
    expect((await failure('5 "m" qty:convert')).code).toBe("E_UNITS");
    expect((await failure('qty"1[m]" "parsnip" qty:convert')).code).toBe("E_RANGE");
    expect((await failure('qty"1[m]" "m/" qty:convert')).code).toBe("E_COERCE");
  });

  test("a plain number converts as a quantity with no unit", async () => {
    expect(await text('0.5 "rad" qty:convert')).toBe("qty:0.5[rad]");
    expect(await text('1 "m/km" qty:convert')).toBe("int:1");
  });

  test("qty:base is the coherent SI unit", async () => {
    expect(await text('qty"1[km/h]" qty:base')).toBe("qty:5/18[m/s]");
    expect(await text('qty"1[lbf]" qty:base')).toBe("qty:8896443230521/2000000000000[kg*m/s^2]");
    expect(await text('qty"1[Wh]" qty:base')).toBe("qty:3600[kg*m^2/s^2]");
    expect(await text('qty"1[g]" qty:base')).toBe("qty:1/1000[kg]");
    expect(await text('qty"100[degC]" qty:base')).toBe("qty:7463/20[K]");
    expect(await text('qty"2[m]" qty:base')).toBe("qty:2[m]");
    expect(await text('qty"3[rad]" qty:base')).toBe("int:3");
    expect(await text('qty"1[dozen]" qty:base').then((s) => s.startsWith("error"))).toBe(true);
    expect(await text("7 qty:base")).toBe("int:7");
    expect(await text('qty"(1+2i)[kohm]" qty:base')).toBe("qty:(1000+2000i)[kg*m^2/A^2/s^3]");
  });

  test("offset units: exact, and only qty:convert takes them", async () => {
    expect(await text('100 "degC" qty:make "degF" qty:convert')).toBe("qty:212[degF]");
    expect(await text('212 "degF" qty:make "degC" qty:convert')).toBe("qty:100[degC]");
    expect(await text('0 "degC" qty:make "K" qty:convert')).toBe("qty:5463/20[K]");
    expect(await text('273.15 "K" qty:make "degC" qty:convert')).toBe("qty:0.0[degC]");
    expect(await text('-40 "degC" qty:make "degF" qty:convert')).toBe("qty:-40[degF]");
    expect(await text('32 "degF" qty:make "K" qty:convert')).toBe("qty:5463/20[K]");
    expect(await text('49167 100 rat:make "degR" qty:make "degF" qty:convert')).toBe(
      "qty:32[degF]",
    );
    expect(await text('1 "degC" qty:make "degC" qty:convert')).toBe("qty:1[degC]");
    expect(await text('20 "K" qty:make "degC" qty:convert')).toBe("qty:-5063/20[degC]");
    for (const src of [
      'qty"20[degC]" 1 *',
      'qty"20[degC]" qty"1[K]" +',
      'qty"20[degC]" qty"20[degC]" +',
      'qty"20[degC]" neg',
      'qty"20[degC]" qty"1[degC]" <',
      'qty"20[degC]" qty"1[degC]" min',
      'qty"20[degC]" 2 pow',
      'qty"20[degC]" sqrt',
      'qty"20[degC]" math:>num',
    ]) {
      const f = await failure(src);
      expect([src, f.code]).toEqual([src, "E_TYPE"]);
      expect(f.detail.reason).toBe("affine");
    }
    expect((await failure('3 4 cplx:make "degC" qty:make')).code).toBe("E_TYPE");
    expect((await failure('qty"(1+1i)[degC]"')).code).toBe("E_SYNTAX");
    expect((await failure('qty"20[degC]" "m" qty:convert')).code).toBe("E_UNITS");
    // an offset unit stands alone
    expect((await failure('1 "degC/s" qty:make')).code).toBe("E_RANGE");
  });

  test("angles: degrees to radians is a num, degrees to gradians and turns exact", async () => {
    expect(await text('90 "deg" qty:make "rad" qty:convert')).toBe("qty:1.5707963267948966[rad]");
    expect(await text('90 "deg" qty:make "grad" qty:convert')).toBe("qty:100[grad]");
    expect(await text('180 "deg" qty:make "turn" qty:convert')).toBe("qty:1/2[turn]");
    expect(await text('1 "turn" qty:make "deg" qty:convert')).toBe("qty:360[deg]");
    expect(await text('1 "rad" qty:make "deg" qty:convert')).toBe("qty:57.29577951308232[deg]");
    expect(await text('1 "arcmin" qty:make "arcsec" qty:convert')).toBe("qty:60[arcsec]");
    expect(await text('1 "deg" qty:make "arcmin" qty:convert')).toBe("qty:60[arcmin]");
    expect(await text('0 "deg" qty:make "rad" qty:convert')).toBe("qty:0.0[rad]");
    expect(await text('1 "turn" qty:make qty:base')).toBe("num:6.283185307179586");
    expect(await text('2 "pc" qty:make "au" qty:convert')).toMatch(/^qty:\d+\.\d+e?\+?\d*\[au\]$/);
  });

  test("trig of an angle quantity is exact at the known angles and follows math.mode elsewhere (MD19)", async () => {
    const variants: (Record<string, string> | undefined)[] = [
      undefined,
      { "math.angle": "deg" },
      { "math.mode": "approx" },
      { "math.mode": "approx", "math.angle": "deg" },
    ];
    for (const opts of variants) {
      expect(await text('qty"90[deg]" sin', opts)).toBe("int:1");
      expect(await text('qty"30[deg]" sin', opts)).toBe("rat:1/2");
      expect(await text('qty"60[deg]" cos', opts)).toBe("rat:1/2");
      expect(await text('qty"180[deg]" cos', opts)).toBe("int:-1");
      expect(await text('qty"45[deg]" tan', opts)).toBe("int:1");
      expect(await text('qty"135[deg]" tan', opts)).toBe("int:-1");
      expect(await text('qty"100[grad]" sin', opts)).toBe("int:1");
      expect(await text('qty"1/2[turn]" cos', opts)).toBe("int:-1");
      expect(await text('qty"1/4[turn]" sin', opts)).toBe("int:1");
      expect(await text('qty"5400[arcmin]" sin', opts)).toBe("int:1");
      expect(await text('qty"0[rad]" sin', opts)).toBe("int:0");
      expect(await text('qty"0[rad]" cos', opts)).toBe("int:1");
      expect(await text('qty"0[deg]" tan', opts)).toBe("int:0");
      expect(await text('qty"-30[deg]" sin', opts)).toBe("rat:-1/2");
      // a decimal value is a num: the float word
      expect(await text('qty"30.0[deg]" sin', opts)).toBe("num:0.5");
    }
    // any other angle: exact mode has no exact result, approx gives a num
    for (const src of [
      'qty"1[rad]" sin',
      'qty"1/2[rad]" cos',
      'qty"1[deg]" sin',
      'qty"60[deg]" tan',
    ]) {
      const e = await failure(src);
      expect(e.code, src).toBe("E_RANGE");
      expect(e.message, src).toContain("math:>num");
      expect(e.message, src).toContain("math.mode");
    }
    for (const angle of ["rad", "deg"]) {
      const opts = { "math.mode": "approx", "math.angle": angle };
      expect(await text('qty"1[rad]" sin', opts)).toBe(`num:${Math.sin(1)}`);
      expect(await text('qty"1/2[rad]" cos', opts)).toBe(`num:${Math.cos(0.5)}`);
      expect(await text('qty"60[deg]" tan', opts)).toBe(`num:${Math.tan(Math.PI / 3)}`);
    }
    expect((await failure('qty"90[deg]" tan')).code).toBe("E_RANGE");
    expect((await failure('qty"1/4[turn]" tan', { "math.mode": "approx" })).code).toBe("E_RANGE");
    expect(await text('qty"1/2[turn]" tan')).toBe("int:0");
    expect((await failure('qty"2[m]" sin')).code).toBe("E_UNITS");
    expect((await failure('qty"2[m]" cos')).detail.dimension).toEqual({ left: "L", right: "1" });
    expect((await failure('qty"2[rad]" asin')).code).toBe("E_TYPE");
    // atan2 of two lengths: a plain number, in the unit math.angle says, for exact and float values alike
    for (const [y, x] of [
      ["1.0[m]", "1.0[m]"],
      ["1.0[m]", "1[m]"],
      ["1[m]", "100.0[cm]"],
    ]) {
      const src = `qty"${y}" qty"${x}" atan2`;
      expect(await text(src, { "math.angle": "deg" }), src).toBe("num:45");
    }
    expect(await text('qty"1.0[m]" qty"1.0[m]" atan2')).toBe(`num:${Math.PI / 4}`);
    expect(await text('qty"1[m]" qty"100[cm]" atan2', { "math.angle": "deg" })).toBe("int:45");
    expect((await failure('qty"1[m]" qty"1[s]" atan2')).code).toBe("E_UNITS");
  });

  test("conversion round trips are exact: seeded random units of one dimension", async () => {
    const groups: string[][] = [
      ["m", "km", "cm", "mm", "ft", "in", "yd", "mi", "nmi", "mil"],
      ["g", "kg", "lb", "oz", "st", "ton", "ct", "mg"],
      ["s", "min", "h", "d", "ms", "us"],
      ["N", "kN", "lbf", "dyn", "kgf"],
      ["Pa", "kPa", "bar", "atm", "psi", "mmHg", "torr"],
      ["J", "kJ", "cal", "Wh", "BTU", "erg", "ft*lbf", "N*m"],
      ["m/s", "km/h", "mph", "kn", "ft/s"],
      ["m/s^2", "ft/s^2", "km/h/s", "mm/s^2"],
      ["K", "degR", "mK"],
      ["deg", "grad", "turn", "arcmin", "arcsec", "gon"],
      ["L", "mL", "gal", "floz", "m^3", "in^3"],
    ];
    let seed = 20261222;
    const next = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] as T;
    for (let i = 0; i < 120; i++) {
      const g = pick(groups) as string[];
      const [a, b, c] = [pick(g), pick(g), pick(g)];
      const n = Math.floor(next() * 2000) - 1000;
      const d = 1 + Math.floor(next() * 97);
      const orig = `${n}/${d}[${a}]`;
      const src = `qty"${orig}" "${b}" qty:convert "${c}" qty:convert "${a}" qty:convert`;
      const r = await R.run(`${src} qty"${orig}" =`);
      expect([orig, b, c, r.ok && textOf(r.stack[0] as Value)]).toEqual([orig, b, c, "bool:true"]);
    }
  });
});

describe("complex quantities", () => {
  test("impedance arithmetic is exact", async () => {
    expect(await text('qty"(3+4i)[ohm]" qty"(1-2i)[ohm]" +')).toBe("qty:(4+2i)[ohm]");
    expect(await text('qty"(3+4i)[ohm]" qty"(1-2i)[ohm]" -')).toBe("qty:(2+6i)[ohm]");
    expect(await text('qty"(3+4i)[ohm]" qty"2[A]" *')).toBe("qty:(6+8i)[A*ohm]");
    expect(await text('qty"(6+8i)[V]" qty"2[ohm]" /')).toBe("qty:(3+4i)[V/ohm]");
    expect(await text('qty"(3+4i)[V]" qty"(3+4i)[ohm]" /')).toBe("qty:1[V/ohm]");
    expect(await text('qty"(1+2i)[kohm]" qty"(1+2i)[ohm]" +')).toBe(
      "qty:(1001/1000+1001/500i)[kohm]",
    );
    expect(await text('qty"(1+i)[m]" 2 *')).toBe("qty:(2+2i)[m]");
    expect(await text('qty"(1+1i)[m]" qty"(1+1i)[m]" /')).toBe("int:1");
    expect((await failure('qty"(1+i)[m]" qty"(1+i)[s]" +')).code).toBe("E_UNITS");
  });

  test("the verbs act on the value and keep the unit; arg is a plain angle", async () => {
    expect(await text('qty"(3+4i)[ohm]" math:re')).toBe("qty:3[ohm]");
    expect(await text('qty"(3+4i)[ohm]" math:im')).toBe("qty:4[ohm]");
    expect(await text('qty"(3+4i)[ohm]" math:conj')).toBe("qty:(3-4i)[ohm]");
    expect(await text('qty"(3+4i)[ohm]" math:exact?')).toBe("bool:true");
    expect(await text('qty"(3.0+4i)[ohm]" math:exact?')).toBe("bool:false");
    expect(await text('qty"(3+4i)[ohm]" math:>num')).toBe("qty:(3.0+4.0i)[ohm]");
    expect(await text('qty"(1+1i)[ohm]" math:arg', { "math.angle": "deg" })).toBe("int:45");
    expect(await text('qty"(1+1i)[ohm]" math:arg', { "math.mode": "approx" })).toBe(
      `num:${Math.atan2(1, 1)}`,
    );
    expect(await text('qty"2[m]" math:re')).toBe("qty:2[m]");
    expect(await text('qty"2[m]" math:im')).toBe("qty:0[m]");
    expect(await text('qty"2.5[m]" math:im')).toBe("qty:0.0[m]");
    expect(await text('qty"2[m]" math:>num')).toBe("qty:2.0[m]");
    expect(await text('qty"1/3[m]" math:>num')).toBe(`qty:${1 / 3}[m]`);
    expect(await text('qty"2[m]" math:exact?')).toBe("bool:true");
    expect(await text('qty"2.0[m]" math:exact?')).toBe("bool:false");
    expect(await text('qty"2[m]" math:conj')).toBe("qty:2[m]");
    expect(await text('qty"2[m]" math:arg')).toBe("int:0");
    expect(await text('qty"-2[m]" math:arg', { "math.angle": "deg" })).toBe("int:180");
    expect(await text('qty"-2[m]" math:arg', { "math.mode": "approx" })).toBe(`num:${Math.PI}`);
    expect((await failure('qty"-2[m]" math:arg')).code).toBe("E_RANGE");
  });
});

describe("the exactness rule", () => {
  test("a num makes the value a num, otherwise the value stays exact", async () => {
    expect(await text('qty"1/3[m]" qty"1[m]" +')).toBe("qty:4/3[m]");
    expect(await text('qty"1/3[m]" 0.5 *')).toBe(`qty:${(1 / 3) * 0.5}[m]`);
    expect(await text('qty"2[m]" qty"0.5[m]" +')).toBe("qty:2.5[m]");
    expect(await text('qty"0.5[m]" qty"1[km]" +')).toBe("qty:1000.5[m]");
    expect(await text('qty"1.0[ft]" "in" qty:convert')).toBe("qty:12.0[in]");
    expect(await text('qty"1[ft]" qty"0.0[in]" +')).toBe("qty:1.0[ft]");
  });

  test("plain numbers are untouched by the pack and by the options", async () => {
    for (const opts of [undefined, { "math.angle": "deg", "math.mode": "approx" }]) {
      expect(await text("2 3 + 2 3 * 7 2 / 2 sqrt 0.5 sin", opts)).toBe(
        `int:5 int:6 num:3.5 num:${Math.sqrt(2)} num:${Math.sin(0.5)}`,
      );
      expect(await text('qty"2[m]" 3 *', opts)).toBe("qty:6[m]");
      expect(await text('qty"2[m]" qty"3[km]" +', opts)).toBe("qty:3002[m]");
      expect(await text('qty"1[m]" "cm" qty:convert', opts)).toBe("qty:100[cm]");
    }
  });
});

describe("the decline rule and the tower", () => {
  const big: ExtKind<number> = {
    kind: "tw-over",
    rank: 60,
    equals: (a, b) => a === b,
    sizeOf: () => 16,
    toText: (p) => String(p),
    methods: {
      "*": () => ext("tw-over", 99),
      "+": () => ext("tw-over", 98),
    },
  };
  const none: ExtKind<number> = {
    kind: "tw-unranked",
    equals: (a, b) => a === b,
    sizeOf: () => 16,
    toText: (p) => String(p),
  };
  beforeAll(() => {
    registerExtKind(big);
    registerExtKind(none);
  });

  test("a higher kind decides, in either operand position", async () => {
    const q = (await R.run('qty"2[m]"')).stack[0] as Value;
    const o = ext("tw-over", 1);
    for (const stack of [
      [q, o],
      [o, q],
    ]) {
      const res = await R.rt.run("*", { stack });
      expect(res.ok && textOf(res.stack[0] as Value)).toBe("tw-over:99");
      const add = await R.rt.run("+", { stack });
      expect(add.ok && textOf(add.stack[0] as Value)).toBe("tw-over:98");
    }
    expect(declineAbove(RANK.qty, [q, o])).toBe(true);
    expect(declineAbove(RANK.qty, [q, ext("tw-unranked", 1)])).toBe(true);
    expect(declineAbove(RANK.qty, [q, ext("rat", 1)])).toBe(false);
  });

  test("a kind with no rank is foreign: qty declines and the dispatcher raises E_TYPE", async () => {
    const q = (await R.run('qty"2[m]"')).stack[0] as Value;
    const res = await R.rt.run("*", { stack: [q, ext("tw-unranked", 1)] });
    expect(!res.ok && res.error.code).toBe("E_TYPE");
    const res2 = await R.rt.run("+", { stack: [ext("tw-unranked", 1), q] });
    expect(!res2.ok && res2.error.code).toBe("E_TYPE");
  });

  test("a matrix has no text reader for a quantity cell", async () => {
    expect((await failure('matrix"[[2[m]]]"')).code).toBe("E_SYNTAX");
  });

  test("a unit library is not a number", async () => {
    expect((await failure('qty"2[m]" unitlib:base *')).code).toBe("E_TYPE");
  });

  test("a matrix holds quantities and multiplies them (rank 50 decides)", async () => {
    expect(await text('matrix"[[1, 2], [3, 4]]" qty"2[m]" *')).toBe(
      "matrix:[[2[m], 4[m]], [6[m], 8[m]]]",
    );
    expect(await text('qty"2[m]" matrix"[[1, 2], [3, 4]]" *')).toBe(
      "matrix:[[2[m], 4[m]], [6[m], 8[m]]]",
    );
    expect(
      await text(
        '{ { qty"1[m]" qty"2[m]" } { qty"3[m]" qty"4[m]" } } matrix:from-list matrix:transpose',
      ),
    ).toBe("matrix:[[1[m], 3[m]], [2[m], 4[m]]]");
    expect(await text('{ qty"1[m]" qty"2[m]" } matrix:from-list qty"2[s]" /')).toBe(
      "matrix:[1/2[m/s] 1[m/s]]",
    );
  });
});

describe("hostile text (offsets, errors and limits)", () => {
  const from = (t: string): ForgeError => thrown(() => parseQty(t));
  const at = (t: string): number => (from(t).detail as { offset: number }).offset;

  test("E_COERCE with the offset of the first wrong character", () => {
    const cases: readonly (readonly [string, number])[] = [
      ["", 0],
      ["abc", 0],
      ["[m]", 0],
      ["2", 1],
      ["2m", 1],
      ["2 [m]", 1],
      ["2[m", 3],
      ["2[]", 2],
      ["2[m]x", 4],
      ["2[m]]", 4],
      ["2[q]", 2],
      ["2[m/zz]", 4],
      ["2[mol*xyz]", 6],
      ["2[m^]", 4],
      ["2[m^x]", 4],
      ["2[(m]", 4],
      ["2[m)]", 3],
      ["2[m*]", 4],
      ["2[m**s]", 4],
      ["2[@L]", 2],
      ["2[@x]", 2],
      ["2[degC*m]", 2],
      ["2[degC^2]", 2],
      ["(3+4i[m]", 8],
      ["(3+x)[m]", 3],
      ["()[m]", 1],
      ["(3+4i)", 6],
      ["(3+4i)x", 6],
      ["1/0[m]", 2],
      ["1/[m]", 1],
      ["1e999[m]", 0],
      ["-[m]", 0],
      ["+2[m]", 0],
      ["2.[m]", 1],
      ["2[m]\n", 4],
    ];
    for (const [t, offset] of cases) {
      const e = from(t);
      expect([t, e.code, at(t)]).toEqual([t, "E_COERCE", offset]);
    }
    expect((from("2[q]").detail as { reason: string }).reason).toBe("unknown unit");
    expect((from("2[degC*m]").detail as { reason: string }).reason).toBe("affine");
  });

  test("a complex value with an offset unit is E_TYPE", () => {
    expect(from("(1+i)[degC]").code).toBe("E_TYPE");
  });

  test("limits are E_LIMIT_VALUE", () => {
    expect(from("2[m^17]").code).toBe("E_LIMIT_VALUE");
    expect(from("2[m^1000]").code).toBe("E_LIMIT_VALUE");
    expect(from(`2[${"m*".repeat(600)}m]`).code).toBe("E_LIMIT_VALUE");
    expect(from(`${"9".repeat(30_000)}[m]`).code).toBe("E_LIMIT_VALUE");
    expect(from(`1/${"9".repeat(30_000)}[m]`).code).toBe("E_LIMIT_VALUE");
    expect(from(`2[m]${" ".repeat(70_000)}`).code).toBe("E_LIMIT_VALUE");
    const many = "abcdefghijklmnopq".split("").join("*");
    expect(
      from(`2[${many}]`).code === "E_LIMIT_VALUE" || from(`2[${many}]`).code === "E_COERCE",
    ).toBe(true);
    expect(parseQty("2[m^16]").unitText).toBe("m^16");
    expect(parseQty("2[m^-16]").unitText).toBe("1/m^16");
  });

  test("a literal over a limit fails at load time as E_SYNTAX; coercion as E_LIMIT_VALUE", async () => {
    expect((await failure(`qty"${"9".repeat(30_000)}[m]"`)).code).toBe("E_SYNTAX");
    expect((await failure('qty"2[q]"')).code).toBe("E_SYNTAX");
  });

  test("results past the unit limits are E_LIMIT_VALUE", async () => {
    expect((await failure('qty"2[m^9]" qty"3[m^9]" *')).code).toBe("E_LIMIT_VALUE");
    expect(await text('qty"2[m^9]" qty"3[m^9]" /')).toBe("rat:2/3");
  });

  test("two quantities that give one symbol different meanings are E_RANGE", async () => {
    const lib = (def: string): string =>
      `"[unit]\\nfoo = ${def}[m]\\n" unitlib:parse unitlib:base swap unitlib:merge`;
    const f = await failure(
      `1 "foo" ${lib("2")} qty:make-with 1 "foo" ${lib("3")} qty:make-with *`,
    );
    expect(f.code).toBe("E_RANGE");
    expect(f.detail.reason).toBe("conflict");
    expect(
      await text(`1 "foo" ${lib("2")} qty:make-with 1 "foo" ${lib("2")} qty:make-with *`),
    ).toBe("qty:1[foo^2]");
  });
});

describe("the charge", () => {
  test("the steps of a run depend only on the program and its inputs", async () => {
    const src = 'qty"2[m]" qty"3[km]" + qty"1[s]" / "km/h" qty:convert qty"1[min]" qty"2[h]" / *';
    const a = await R.run(src);
    const b = await R.run(src);
    expect(a.ok && b.ok && a.steps === b.steps && a.steps > 0).toBe(true);
    if (!a.ok) return;
    const low = await R.run(src, undefined, { maxSteps: a.steps - 1 });
    expect(!low.ok && low.error.code).toBe("E_LIMIT_STEPS");
    const exact = await R.run(src, undefined, { maxSteps: a.steps });
    expect(exact.ok).toBe(true);
  });

  test("a conversion of a large value costs more than a small one", async () => {
    const small = await R.run('qty"2[m]" "km" qty:convert');
    const bigDigits = "7".repeat(4000);
    const large = await R.run(`qty"${bigDigits}[m]" "km" qty:convert`);
    expect(small.ok && large.ok && large.steps > small.steps).toBe(true);
  });
});

describe("constants (unitlib:constants and qty:const)", () => {
  const merged = "unitlib:base unitlib:constants unitlib:merge";

  test("a constant is a quantity in the unit it is defined in", async () => {
    expect(await text(`"c0" ${merged} qty:const`)).toBe("qty:299792458[m/s]");
    expect(await text(`"h_P" ${merged} qty:const`)).toBe(
      "qty:132521403/200000000000000000000000000000000000000000[J*s]",
    );
    expect(await text(`"g_n" ${merged} qty:const`)).toBe("qty:196133/20000[m/s^2]");
    expect(await text(`"alpha" ${merged} qty:const`)).toBe("rat:72973525643/10000000000000");
  });

  test("N_A times k_B is R_gas, exactly", async () => {
    expect(
      await text(
        `"N_A" ${merged} qty:const "k_B" ${merged} qty:const * "R_gas" ${merged} qty:const =`,
      ),
    ).toBe("bool:true");
    expect(await text(`"N_A" ${merged} qty:const "k_B" ${merged} qty:const * qty:unit`)).toBe(
      "str:J/K/mol",
    );
  });

  test("the constants convert and combine", async () => {
    expect(await text(`"c0" ${merged} qty:const "km/s" qty:convert`)).toBe(
      "qty:149896229/500[km/s]",
    );
    expect(await text(`"c0" ${merged} qty:const qty"1[s]" * "m" qty:convert`)).toBe(
      "qty:299792458[m]",
    );
    expect(
      await text(`"e_c" ${merged} qty:const qty"1[V]" * "eV" ${merged} qty:convert-with qty:value`),
    ).toBe("int:1");
  });

  test("a constant with a power of pi is a num; an unknown one is E_RANGE", async () => {
    expect(await text(`"sigma_SB" ${merged} qty:const qty:unit`)).toBe("str:W/K^4/m^2");
    expect((await failure(`"nothing" ${merged} qty:const`)).code).toBe("E_RANGE");
    // alone the constants library is open: a unit of the base library is unknown to it
    expect((await failure('"c0" unitlib:constants qty:const')).code).toBe("E_RANGE");
    expect((await failure('"c0" 3 qty:const')).code).toBe("E_TYPE");
  });
});

describe("pow of a float quantity (the value goes to fpow, never to the int word pow)", () => {
  const g = '9.8 "m/s^2" qty:make';

  test("positive, negative and zero exponents", async () => {
    expect(await text(`${g} 2 pow`)).toBe(`qty:${9.8 * 9.8}[m^2/s^4]`);
    expect(await text(`${g} -1 pow`)).toBe(`qty:${1 / 9.8}[s^2/m]`);
    expect(await text(`${g} -2 pow`)).toBe(`qty:${9.8 ** -2}[s^4/m^2]`);
    expect(await text(`${g} 3 pow`)).toBe(`qty:${9.8 ** 3}[m^3/s^6]`);
    expect(await text(`${g} 0 pow`)).toBe("num:1");
    expect(await text(`-9.8 "m" qty:make 3 pow`)).toBe(`qty:${(-9.8) ** 3}[m^3]`);
  });

  test("an integral float stays a float", async () => {
    expect(await text('50.0 "rad" qty:make 2 pow')).toBe("qty:2500.0[rad^2]");
    expect(await text('0.0 "m" qty:make 2 pow')).toBe("qty:0.0[m^2]");
  });

  test("zero to a negative power, overflow, the exponent kinds and offset units", async () => {
    expect((await failure('0.0 "m" qty:make -1 pow')).code).toBe("E_DIV_ZERO");
    expect((await failure('1e200 "m" qty:make 2 pow')).code).toBe("E_RANGE");
    expect((await failure(`${g} 2.0 pow`)).code).toBe("E_TYPE");
    expect((await failure('20.5 "degC" qty:make 2 pow')).detail.reason).toBe("affine");
  });
});

describe("a float quantity meets a factor that is an integer past 2^53", () => {
  // the product of the float and the double nearest the factor, computed outside Forge
  test.each([
    ['qty"1.5[Ym]" qty:base', "qty:1.5e+24[m]"],
    ['qty"1.5[ly]" "m" qty:convert', "qty:14191095708871200.0[m]"],
    ['qty"1.5[ly]" "nm" qty:convert', "qty:1.4191095708871199e+25[nm]"],
    ['qty"0.1[Qm]" qty:base', "qty:1.0000000000000001e+29[m]"],
    // a sum converts the right operand
    ['qty"1.0[m]" qty"2.5[Ym]" +', "qty:2.4999999999999997e+24[m]"],
    // a pure ratio
    ['qty"1.5[Ym]" qty"1[m]" /', "num:1.5e+24"],
    ['qty"1.5[Ym]" qty"1[m]" qty:base /', "num:1.5e+24"],
  ])("%s", async (src, want) => {
    expect(await text(src)).toBe(want);
  });

  test("a compare and a sum with a power of pi in them convert the factor too", async () => {
    expect(await text('qty"1.5e24[m]" qty"1.5[Ym]" <=')).toBe("bool:true");
    // degrees from radians: the factor is the integer 180 * 10^24, then 1/pi
    const sum = await text('qty"1.0[deg*m]" qty"1.0[rad*Ym]" + qty:value');
    expect(Number(sum.replace("num:", "")) / (1.8e26 / Math.PI)).toBeCloseTo(1, 14);
  });

  test("an exact quantity stays exact", async () => {
    expect(await text('qty"3/2[ly]" "m" qty:convert')).toBe("qty:14191095708871200[m]");
  });

  test("a factor past the largest double is E_RANGE", async () => {
    expect((await failure('qty"1.0[Qm^11]" qty:base')).code).toBe("E_RANGE");
  });
});
