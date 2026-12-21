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
 * The rank table and the decline rule (MATH.md sections 5.2 and 5.3).
 */
import { ext, int, nullValue, num, registerExtKind, str } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { high, low, none, registerToyKinds } from "../test/helpers/toy-kinds.js";
import { declineAbove, RANK } from "./rank.js";

beforeAll(registerToyKinds);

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
