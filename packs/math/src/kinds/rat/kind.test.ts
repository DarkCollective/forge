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
 * The `rat` kind itself (MATH.md sections 5.1, 5.4 and 5.6): conformance, the text form and its parser, the literal tag
 * and the limits on a part. The methods are tested in `methods.test.ts` and the words in `test/rat.test.ts`.
 */
import { DEFAULT_LIMITS, ForgeError, kindConformance } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { createRng, forAll } from "../../../test/helpers/rng.js";
import { RANK } from "@forge/packs/kernel";
import { ratKind, ratTag } from "./kind.js";
import { parseRat, ratPayload, ratPayloadOf } from "./payload.js";
import type { RatPayload } from "./payload.js";

const p = (n: bigint, d: bigint): RatPayload => ratPayloadOf(n, d, DEFAULT_LIMITS.maxIntBits);
const err = (f: () => unknown): ForgeError => {
  try {
    f();
  } catch (e) {
    return e as ForgeError;
  }
  throw new Error("expected an error");
};
const bytesOf = (x: bigint): number => Math.ceil(x.toString(2).length / 8);

describe("the kind", () => {
  test("has the name, the rank and the tag of the manifest", () => {
    expect(ratKind.kind).toBe("rat");
    expect(ratKind.rank).toBe(RANK.rat);
    expect(ratTag).toMatchObject({ tag: "rat", kind: "rat" });
  });

  test("passes kindConformance, with a payload of 40000 bits for the large sample", () => {
    const big = (1n << 40_000n) + 12345n;
    const problems = kindConformance(ratKind, {
      small: p(1n, 3n),
      large: p(big, big + 2n),
      other: p(-7n, 2n),
      minBytes: (x) => bytesOf(x.n) + bytesOf(x.d),
      text: "-7/2",
    });
    expect(problems).toEqual([]);
  });

  test("sizeOf is the cached byte count and does not depend on the parts' length at run time", () => {
    const small = p(1n, 3n);
    const large = p((1n << 9_999n) + 1n, 7n);
    expect(ratKind.sizeOf(small)).toBe(small.bytes);
    expect(ratKind.sizeOf(large)).toBeGreaterThan(1250);
    expect(ratKind.sizeOf(large)).toBeGreaterThanOrEqual(bytesOf(large.n) + bytesOf(large.d));
  });

  test("equals compares the lowest-terms parts, so 2/4 built reduced equals 1/2", () => {
    expect(ratKind.equals(p(2n, 4n), p(1n, 2n))).toBe(true);
    expect(ratKind.equals(p(-1n, 2n), p(1n, 2n))).toBe(false);
    expect(ratKind.equals(p(2n, 1n), p(4n, 2n))).toBe(true);
  });

  test("a payload is frozen", () => {
    expect(Object.isFrozen(p(1n, 2n))).toBe(true);
  });
});

describe("the text form", () => {
  test("is n/d, or n when d is 1", () => {
    expect(ratKind.toText(p(-7n, 2n), 100)).toBe("-7/2");
    expect(ratKind.toText(p(3n, 1n), 100)).toBe("3");
    expect(ratKind.toText(p(0n, 5n), 100)).toBe("0");
    expect(ratKind.toText(p(1n, -3n), 100)).toBe("-1/3");
  });

  test("a cut text ends in ... and respects max", () => {
    const t = ratKind.toText(p(123456789012345678901234567890n, 7n), 10);
    expect(t).toHaveLength(10);
    expect(t.endsWith("...")).toBe(true);
    expect(ratKind.toText(p(1234n, 1n), 2)).toBe("12");
  });

  test("round trips: fromText(toText(x)) equals x, for seeded fractions with parts up to 3000 bits", () => {
    forAll(
      101,
      300,
      (rng) => p(rng.bigInt(3000), rng.bigUint(3000) + 1n),
      (x) => {
        const back = ratKind.fromText?.(ratKind.toText(x, 1_000_000)) as RatPayload;
        return ratKind.equals(x, back) && back.bytes === x.bytes;
      },
    );
  });

  test("a text with a denominator of 1 parses to the same fraction as the int's text", () => {
    forAll(
      102,
      100,
      (rng) => rng.bigInt(500),
      (n) => ratKind.equals(parseRat(n.toString()), p(n, 1n)),
    );
  });
});

describe("the parser (fromText and the literal tag)", () => {
  test("accepts integers and fractions, with an optional minus", () => {
    for (const [text, n, d] of [
      ["0", 0n, 1n],
      ["3", 3n, 1n],
      ["-3", -3n, 1n],
      ["1/3", 1n, 3n],
      ["-7/2", -7n, 2n],
      ["007/0010", 7n, 10n],
      ["-0", 0n, 1n],
      ["0/9", 0n, 1n],
    ] as const) {
      const got = parseRat(text);
      expect([text, got.n, got.d]).toEqual([text, n, d]);
    }
  });

  test('normalises a text that is not in lowest terms, and does not demote: rat"4/2" is a rat with d = 1', () => {
    for (const [text, n, d] of [
      ["4/2", 2n, 1n],
      ["-6/4", -3n, 2n],
      ["10/5", 2n, 1n],
      ["0/5", 0n, 1n],
    ] as const) {
      const got = ratTag.parse(text) as RatPayload;
      expect([text, got.n, got.d]).toEqual([text, n, d]);
      expect(ratKind.toText(got, 100)).toBe(d === 1n ? n.toString() : `${n}/${d}`);
    }
  });

  test("rejects other text with E_COERCE and the offset of the first bad character", () => {
    for (const [text, offset] of [
      ["", 0],
      ["-", 1],
      ["x", 0],
      ["1/", 2],
      ["/2", 0],
      ["1//2", 2],
      ["1/-2", 2],
      ["+1", 0],
      [" 1", 0],
      ["1 ", 1],
      ["1.5", 1],
      ["1_000", 1],
      ["1/2/3", 3],
      ["1/2x", 3],
      ["--1", 1],
      ["1/0", 2],
      ["0/0", 2],
      ["-3/0", 3],
    ] as const) {
      const e = err(() => parseRat(text));
      expect([text, e.code, e.detail?.offset]).toEqual([text, "E_COERCE", offset]);
    }
  });

  test("a zero denominator is E_COERCE with a message that says so", () => {
    expect(err(() => ratKind.fromText?.("5/0")).message).toContain("zero");
  });

  test("a part over maxIntBits is E_LIMIT_VALUE, before and after reduction", () => {
    const digits = "9".repeat(20_000); // 66439 bits
    expect(err(() => parseRat(digits)).code).toBe("E_LIMIT_VALUE");
    expect(err(() => parseRat(`1/${digits}`)).code).toBe("E_LIMIT_VALUE");
    expect(err(() => parseRat("1".repeat(25_000))).code).toBe("E_LIMIT_VALUE");
    // A part of exactly maxIntBits bits is fine; one bit more is not.
    const top = (1n << 65_535n).toString();
    expect(parseRat(top).n).toBe(1n << 65_535n);
    expect(err(() => parseRat((1n << 65_536n).toString())).detail).toEqual({
      limit: 65_536,
      value: 65_537,
    });
    // The limit applies after reduction: a long unreduced pair that reduces is accepted.
    const g = 1n << 40_000n;
    const reduced = parseRat(`${g * 3n}/${g * 5n}`);
    expect([reduced.n, reduced.d]).toEqual([3n, 5n]);
    // A smaller limit, as methods apply through ctx.limits.
    expect(err(() => parseRat("1000000", 16)).code).toBe("E_LIMIT_VALUE");
  });

  test("leading zeros do not count toward the digit cap", () => {
    expect(parseRat("0".repeat(30_000) + "7").n).toBe(7n);
  });

  test("ratPayload does not reduce or demote (a constructor for the reduced case)", () => {
    const x = ratPayload(2n, 1n);
    expect([x.n, x.d]).toEqual([2n, 1n]);
  });

  test("the seeded rng reaches long parts (guard for the round-trip test)", () => {
    const rng = createRng(101);
    let max = 0;
    for (let i = 0; i < 300; i++) max = Math.max(max, rng.bigUint(3000).toString(2).length);
    expect(max).toBeGreaterThan(2000);
  });
});
