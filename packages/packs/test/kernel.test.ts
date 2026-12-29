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
 * `@forge/packs/kernel`: the rank table and the decline rule (MATH.md sections 5.2 and 5.3), gcd and fractions in lowest
 * terms, and the outer layer of a kind's text form.
 */
import {
  ext,
  ForgeError,
  getExtKind,
  int,
  nullValue,
  num,
  registerExtKind,
  str,
} from "@forge/lang";
import type { ExtKind, Value } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import {
  bitLength,
  checkText,
  declineAbove,
  gcd,
  normalise,
  RANK,
  readOuter,
} from "../src/kernel/index.js";

const toy = (kind: string, rank?: number): ExtKind<number> => ({
  kind,
  ...(rank === undefined ? {} : { rank }),
  equals: (a, b) => a === b,
  sizeOf: () => 16,
  toText: (p) => String(p),
});

beforeAll(() => {
  for (const k of [toy("tw-low", 10), toy("tw-high", 20), toy("tw-none")]) {
    if (getExtKind(k.kind) === undefined) registerExtKind(k);
  }
});

const low = (n: number): Value => ext("tw-low", n);
const high = (n: number): Value => ext("tw-high", n);
const none = (n: number): Value => ext("tw-none", n);

describe("RANK", () => {
  test("is the order of MATH.md section 5.2, with room between the steps", () => {
    expect(RANK).toEqual({ dec: 5, rat: 10, cplx: 20, qty: 30, sym: 40, matrix: 50 });
    const ranks = Object.values(RANK);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(Object.isFrozen(RANK)).toBe(true);
  });
});

describe("declineAbove (MATH.md section 5.3)", () => {
  test("plain numbers and the kind itself never decline", () => {
    expect(declineAbove(10, [])).toBe(false);
    expect(declineAbove(10, [int(1), num(0.5)])).toBe(false);
    expect(declineAbove(10, [low(1), int(2)])).toBe(false);
    expect(declineAbove(10, [low(1), low(2)])).toBe(false);
    expect(declineAbove(10, [str("x")])).toBe(false); // a str is not an ext: the word's own checks apply
  });

  test("a lower kind never declines, a higher kind always does, in either position", () => {
    expect(declineAbove(20, [low(1), high(2)])).toBe(false);
    expect(declineAbove(20, [high(2), low(1)])).toBe(false);
    expect(declineAbove(10, [low(1), high(2)])).toBe(true);
    expect(declineAbove(10, [high(2), low(1)])).toBe(true);
    expect(declineAbove(10, [int(1), high(2)])).toBe(true);
    expect(declineAbove(10, [high(2), num(1.5)])).toBe(true);
  });

  test("a kind with no rank, and the language's own ext kinds, decline", () => {
    expect(declineAbove(50, [none(1), int(2)])).toBe(true);
    expect(declineAbove(50, [int(2), none(1)])).toBe(true);
    expect(declineAbove(50, [nullValue()])).toBe(true);
    expect(declineAbove(Number.MAX_SAFE_INTEGER, [none(1)])).toBe(true);
  });

  test("a registered kind whose rank equals the caller's does not decline; a rank-0 kind is ranked", () => {
    registerExtKind({
      kind: "tw-zero",
      rank: 0,
      equals: () => true,
      sizeOf: () => 8,
      toText: () => "z",
    });
    expect(declineAbove(0, [ext("tw-zero", 0)])).toBe(false);
    expect(declineAbove(10, [ext("tw-zero", 0)])).toBe(false);
  });
});

describe("gcd, bitLength and normalise", () => {
  test("the gcd is never negative, and gcd(0, 0) is 0", () => {
    expect(gcd(-12n, 18n)).toBe(6n);
    expect(gcd(12n, -18n)).toBe(6n);
    expect(gcd(0n, -5n)).toBe(5n);
    expect(gcd(0n, 0n)).toBe(0n);
  });

  test("bitLength counts the bits of the magnitude", () => {
    for (const [x, bits] of [
      [0n, 0],
      [1n, 1],
      [-1n, 1],
      [15n, 4],
      [16n, 5],
      [-(1n << 100n), 101],
    ] as const) {
      expect(bitLength(x), String(x)).toBe(bits);
    }
  });

  test("normalise gives lowest terms over a positive denominator, and refuses a zero one", () => {
    expect(normalise(6n, -8n)).toEqual({ n: -3n, d: 4n });
    expect(normalise(-6n, -8n)).toEqual({ n: 3n, d: 4n });
    expect(normalise(0n, -7n)).toEqual({ n: 0n, d: 1n });
    expect(() => normalise(1n, 0n)).toThrow(ForgeError);
  });
});

/** A reader that refuses everything but "ok", at offset 1 of what it is given. */
const strict = (text: string): string => {
  if (text === "ok") return text;
  throw new ForgeError({ code: "E_TYPE", message: "not ok", detail: { offset: 1 } });
};
const bounds = (text: string): [number, number] => {
  const start = text.length - text.trimStart().length;
  return [start, Math.max(start, text.trimEnd().length)];
};
const offsetOf = (run: () => unknown): unknown => {
  try {
    run();
  } catch (e) {
    return (e as ForgeError).detail?.["offset"];
  }
  return "no error";
};

describe("readOuter and checkText", () => {
  test("reads the trimmed text and counts an error's offset from the start of the text as given", () => {
    expect(readOuter("  ok ", bounds, strict)).toBe("ok");
    expect(offsetOf(() => readOuter("  no ", bounds, strict))).toBe(3);
    expect(offsetOf(() => readOuter("no ", bounds, strict))).toBe(1);
    expect(offsetOf(() => readOuter("   ", bounds, strict))).toBe(1);
  });

  test("checkText answers ok, invalid with a sentence and a position, or unavailable", () => {
    const kind = { ...toy("tw-text"), fromText: strict } as unknown as ExtKind<unknown>;
    const at = (_t: string, offset: number) => ({ line: 1, column: offset + 1 });
    expect(checkText(kind, "ok", at)).toEqual({ status: "ok" });
    expect(checkText(kind, "no", at)).toEqual({
      status: "invalid",
      message: "Not ok.",
      line: 1,
      column: 2,
    });
    expect(checkText(toy("tw-mute") as ExtKind<unknown>, "x", at)).toEqual({
      status: "unavailable",
      reason: "no-text-form",
    });
    const broken = {
      ...toy("tw-broken"),
      fromText: () => {
        throw new TypeError("a bug");
      },
    } as unknown as ExtKind<unknown>;
    expect(checkText(broken, "x", at)).toEqual({ status: "unavailable", reason: "error" });
  });
});
