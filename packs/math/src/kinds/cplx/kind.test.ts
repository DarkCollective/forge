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
 * The `cplx` kind itself (MATH.md sections 5.1, 5.4 and 5.6): conformance, the text form and its parser (round trips,
 * every error offset, hostile input), equality, the literal tag and the payload invariants. The methods are tested
 * through a runtime in `test/cplx.test.ts`, the functions on doubles in `funcs.test.ts`.
 */
import {
  DEFAULT_LIMITS,
  ForgeError,
  ext,
  int,
  kindConformance,
  num,
  registerExtKind,
} from "@forge/lang";
import { describe, expect, test } from "vitest";
import { createRng, forAll } from "../../../test/helpers/rng.js";
import { RANK } from "@forge/packs/kernel";
import { ratKind } from "../rat/kind.js";
import { ratPayloadOf } from "../rat/payload.js";
import { cplxKind, cplxTag } from "./kind.js";
import { cplxPayload, parseCplx } from "./payload.js";
import type { CplxPayload } from "./payload.js";

registerExtKind(ratKind);
registerExtKind(cplxKind);

const err = (f: () => unknown): ForgeError => {
  try {
    f();
  } catch (e) {
    return e as ForgeError;
  }
  throw new Error("expected an error");
};
const rat = (n: bigint, d: bigint) => ext("rat", ratPayloadOf(n, d, DEFAULT_LIMITS.maxIntBits));
const text = (p: CplxPayload, max = 1000): string => cplxKind.toText(p, max);
const bytesOf = (x: bigint): number => Math.ceil(x.toString(2).length / 8);

describe("the kind", () => {
  test("has the name, the rank and the tag of the manifest", () => {
    expect(cplxKind.kind).toBe("cplx");
    expect(cplxKind.rank).toBe(RANK.cplx);
    expect(cplxTag).toMatchObject({ tag: "cplx", kind: "cplx" });
  });

  test("passes kindConformance, with parts of 30000 bits for the large sample", () => {
    const big = (1n << 30_000n) + 12345n;
    const problems = kindConformance(cplxKind, {
      small: cplxPayload(int(1), int(2)),
      large: cplxPayload(int(big, 40_000), rat(big, big + 2n)),
      other: cplxPayload(rat(1n, 2n), int(-3)),
      minBytes: (p) => {
        const part = (v: typeof p.re): number =>
          v.tag === "int" ? bytesOf(BigInt(v.v)) : v.tag === "num" ? 8 : 0;
        return part(p.re) + part(p.im);
      },
      text: "1/2-3i",
    });
    expect(problems).toEqual([]);
  });

  test("sizeOf is the cached byte count", () => {
    const p = cplxPayload(rat((1n << 9_999n) + 1n, 7n), int(5));
    expect(cplxKind.sizeOf(p)).toBe(p.bytes);
    expect(p.bytes).toBeGreaterThan(1250);
    expect(Object.isFrozen(p)).toBe(true);
  });
});

describe("equals", () => {
  test("exact parts compare exactly; int and rat parts of the same value are the same part", () => {
    expect(cplxKind.equals(parseCplx("1/2+3i"), parseCplx("2/4+3i"))).toBe(true);
    expect(cplxKind.equals(parseCplx("1/2+3i"), parseCplx("1/2+4i"))).toBe(false);
    expect(cplxKind.equals(parseCplx("3+0i"), parseCplx("3"))).toBe(true);
    expect(cplxKind.equals(parseCplx("1/3+i"), parseCplx("1/3+i"))).toBe(true);
  });

  test("a num part compares numerically, so 0.0 and -0.0 are equal; the payloads of two families are never equal", () => {
    expect(cplxKind.equals(parseCplx("1.5+0.0i"), parseCplx("1.5-0.0i"))).toBe(true);
    expect(cplxKind.equals(parseCplx("1.5+2.0i"), parseCplx("1.5+2.1i"))).toBe(false);
    expect(cplxKind.equals(parseCplx("1+2i"), parseCplx("1.0+2.0i"))).toBe(false);
    expect(cplxKind.equals(parseCplx("1.0+2.0i"), parseCplx("1+2i"))).toBe(false);
  });
});

describe("the text form", () => {
  const roundTrips: Array<[string, string]> = [
    ["3+4i", "3+4i"],
    ["-3-4i", "-3-4i"],
    ["i", "i"],
    ["-i", "-i"],
    ["2i", "2i"],
    ["-2i", "-2i"],
    ["3", "3"],
    ["-3", "-3"],
    ["0", "0"],
    ["3+i", "3+i"],
    ["3-i", "3-i"],
    ["1/2-3/4i", "1/2-3/4i"],
    ["1/2i", "1/2i"],
    ["-1/2+3/4i", "-1/2+3/4i"],
    ["1.5-2.0i", "1.5-2.0i"],
    ["1.5e-3+2.0i", "0.0015+2.0i"],
    ["1e21+1.0i", "1e+21+1.0i"],
    ["2.0i", "2.0i"],
    ["-0.0i", "-0.0i"],
    ["1.5-0.0i", "1.5-0.0i"],
    ["-0.0+2.0i", "-0.0+2.0i"],
    ["1/2+1.5i", "0.5+1.5i"],
    ["1.5", "1.5"],
    ["3+0i", "3"],
    ["4/2+6/4i", "2+3/2i"],
  ];
  for (const [src, canonical] of roundTrips) {
    test(`${src} is written as ${canonical}, and that text reads back to the same payload`, () => {
      const p = parseCplx(src);
      expect(text(p)).toBe(canonical);
      const q = parseCplx(canonical);
      expect(cplxKind.equals(p, q)).toBe(true);
      expect(Object.is(q.im.tag === "num" ? q.im.v : 0, p.im.tag === "num" ? p.im.v : 0)).toBe(
        true,
      );
      expect(text(q)).toBe(canonical);
    });
  }

  test("a num part always shows a point or an exponent, so the family survives the text", () => {
    expect(text(cplxPayload(num(2), num(3)))).toBe("2.0+3.0i");
    expect(text(cplxPayload(num(-0), num(0)))).toBe("-0.0");
    expect(text(cplxPayload(num(0), num(-0)))).toBe("-0.0i");
    expect(parseCplx("2.0+3.0i").re.tag).toBe("num");
    expect(parseCplx("2+3i").re.tag).toBe("int");
  });

  test("a num part makes both parts num (MATH.md section 5.5); the fraction converts with correct rounding", () => {
    const p = parseCplx("1/3+2.0i");
    expect(p.re).toEqual({ tag: "num", v: 1 / 3 });
    expect(p.im).toEqual({ tag: "num", v: 2 });
    expect(parseCplx("3+0.5i").re).toEqual({ tag: "num", v: 3 });
  });

  test("a part is demoted (4/2 is 2) but the number is not (literals do not demote, MATH.md section 5.4)", () => {
    const p = parseCplx("4/2+0i");
    expect(p.re).toEqual(int(2));
    expect(p.im).toEqual(int(0));
    expect(text(p)).toBe("2");
  });

  test("a cut text ends in ... and respects max", () => {
    const t = text(parseCplx("123456789012345678901234+98765432109876543210i"), 12);
    expect(t).toHaveLength(12);
    expect(t.endsWith("...")).toBe(true);
    expect(text(parseCplx("12345+6i"), 3)).toBe("123");
  });

  test("the literal tag parses as fromText does", () => {
    expect(cplxKind.equals(cplxTag.parse("1+2i") as CplxPayload, parseCplx("1+2i"))).toBe(true);
    expect(cplxKind.equals(cplxKind.fromText?.("1+2i") as CplxPayload, parseCplx("1+2i"))).toBe(
      true,
    );
  });

  test("seeded round trips: random payloads of every family write and read back equal", () => {
    forAll(
      21,
      300,
      (rng) => {
        const part = (numFamily: boolean, rn: typeof rng) => {
          if (numFamily) return num((rn.int(-2000, 2000) / 16) * (rn.bool() ? 1 : 1e-9));
          const n = rn.bigInt(70);
          const d = rn.bigUint(60) + 1n;
          return ratPayloadOf(n, d, 65536).d === 1n ? int(ratPayloadOf(n, d, 65536).n) : rat(n, d);
        };
        const f = rng.bool();
        return cplxPayload(part(f, rng), part(f, rng));
      },
      (p) => {
        const q = parseCplx(text(p));
        return cplxKind.equals(p, q);
      },
    );
  });
});

describe("what the text form refuses (E_COERCE at the offset of the first bad character)", () => {
  const cases: Array<[string, number]> = [
    ["", 0],
    ["+", 0],
    ["-", 1],
    ["4i+3", 2],
    ["3+", 2],
    ["3+4", 3],
    ["3+4j", 3],
    ["3 + 4i", 1],
    ["3+4i ", 4],
    ["3+4ii", 4],
    ["+3", 0],
    ["3++4i", 2],
    ["1/0", 2],
    ["1/", 1],
    ["/2", 0],
    [".5", 0],
    ["1.", 1],
    ["1e", 1],
    ["i3", 1],
    ["ii", 1],
    ["3i4i", 2],
    ["--3", 1],
    ["3-+4i", 2],
    ["NaN", 0],
    ["Infinity", 0],
    ["1e999", 0],
    ["1_000", 1],
    ["0x10", 1],
  ];
  for (const [src, offset] of cases) {
    test(`${JSON.stringify(src)} is E_COERCE at ${offset}`, () => {
      const e = err(() => parseCplx(src));
      expect(e.code).toBe("E_COERCE");
      expect((e.detail as { offset: number }).offset).toBe(offset);
    });
  }

  test("a part of more than maxIntBits is E_LIMIT_VALUE, and a long text is linear (no hang)", () => {
    expect(err(() => parseCplx(`${"9".repeat(30_000)}+i`)).code).toBe("E_LIMIT_VALUE");
    expect(err(() => parseCplx(`1+${"9".repeat(30_000)}i`)).code).toBe("E_LIMIT_VALUE");
    expect(err(() => parseCplx(`1/${"9".repeat(30_000)}`)).code).toBe("E_LIMIT_VALUE");
    const t0 = Date.now();
    expect(err(() => parseCplx("1+".repeat(50_000))).code).toBe("E_COERCE");
    expect(err(() => parseCplx(`${"1".repeat(100_000)}.5.5`)).code).toBe("E_COERCE");
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  test("a fraction part too large for the decimal part it is mixed with is E_COERCE", () => {
    const e = err(() => parseCplx(`${"9".repeat(400)}+1.5i`));
    expect(e.code).toBe("E_COERCE");
  });

  test("random garbage never hangs and only ever throws a ForgeError", () => {
    const rng = createRng(22);
    const alphabet = "0123456789+-./ieEj ";
    for (let i = 0; i < 2000; i++) {
      const len = rng.int(0, 12);
      let s = "";
      for (let k = 0; k < len; k++) s += alphabet[rng.int(0, alphabet.length - 1)];
      try {
        parseCplx(s);
      } catch (e) {
        expect(e).toBeInstanceOf(ForgeError);
      }
    }
  });
});
