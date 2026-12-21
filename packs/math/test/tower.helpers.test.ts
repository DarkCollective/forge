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
 * The tower-test helpers themselves, over toy kinds: dispatch finds the highest kind whatever the operand positions
 * (MATH.md section 5.3), the table runner reports a wrong row, and the seeded generator is reproducible.
 */
import { int, num } from "@forge/lang";
import { beforeAll, describe, expect, test } from "vitest";
import { createRng, forAll } from "./helpers/rng.js";
import { describeValue, runGeneric, runTowerTable } from "./helpers/tower.js";
import { high, low, none, registerToyKinds } from "./helpers/toy-kinds.js";

beforeAll(registerToyKinds);

describe("runGeneric", () => {
  test("the highest kind handles the operation in either position", async () => {
    for (const [a, b] of [
      [low(2), high(3)],
      [high(3), low(2)],
    ] as const) {
      const r = await runGeneric("+", [a, b]);
      expect(r.ok && describeValue(r.value)).toBe("tw-high:5");
    }
  });

  test("a plain number lifts into the kind; plain numbers alone take the core path", async () => {
    const r = await runGeneric("*", [low(4), int(3)]);
    expect(r.ok && describeValue(r.value)).toBe("tw-low:12");
    const plain = await runGeneric("+", [int(2), num(0.5)]);
    expect(plain.ok && describeValue(plain.value)).toBe("num:2.5");
  });

  test("when every candidate declines the answer is E_TYPE", async () => {
    const r = await runGeneric("+", [low(1), none(2)]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error.code).toBe("E_TYPE");
  });

  test("a generic call is charged", async () => {
    const r = await runGeneric("+", [low(1), low(2)]);
    expect(r.ok && r.steps).toBeGreaterThan(0);
  });
});

describe("runTowerTable", () => {
  test("passes matching rows, in both orders for a commutative word", async () => {
    const failures = await runTowerTable([
      { word: "+", a: low(1), b: high(2), expect: { value: "tw-high:3" }, commutes: true },
      { word: "*", a: low(2), b: int(5), expect: { value: "tw-low:10" } },
      { word: "+", a: low(1), b: none(2), expect: { error: "E_TYPE" }, commutes: true },
    ]);
    expect(failures).toEqual([]);
  });

  test("reports a row that disagrees, with the order that failed", async () => {
    const failures = await runTowerTable([
      { word: "+", a: low(1), b: high(2), expect: { value: "tw-low:3" }, commutes: true },
    ]);
    expect(failures).toEqual([
      { row: 0, order: "ab", expected: "tw-low:3", actual: "tw-high:3" },
      { row: 0, order: "ba", expected: "tw-low:3", actual: "tw-high:3" },
    ]);
  });
});

describe("the seeded generator", () => {
  test("the same seed gives the same sequence, a different seed another", () => {
    const seq = (seed: number) => {
      const r = createRng(seed);
      return [r.next32(), r.int(0, 1000), r.bigInt(200), r.float(), r.bool()];
    };
    expect(seq(7)).toEqual(seq(7));
    expect(seq(7)).not.toEqual(seq(8));
  });

  test("ranges hold: int bounds, float in [0,1), bigUint at most the bits, every length reachable", () => {
    const r = createRng(1);
    const lengths = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const n = r.int(-3, 3);
      expect(n >= -3 && n <= 3).toBe(true);
      const f = r.float();
      expect(f >= 0 && f < 1).toBe(true);
      const b = r.bigUint(70);
      expect(b >= 0n && b < 1n << 70n).toBe(true);
      lengths.add(b.toString(2).length);
      const s = r.bigInt(5);
      expect(s > -32n && s < 32n).toBe(true);
    }
    expect(r.bigUint(0)).toBe(0n);
    for (const len of [1, 2, 35, 69, 70]) expect(lengths.has(len)).toBe(true);
    expect(() => r.int(2, 1)).toThrow(RangeError);
    expect(() => r.pick([])).toThrow(RangeError);
  });

  test("forAll reports the seed and case of a failure and passes a true property", () => {
    forAll(
      5,
      50,
      (r) => r.int(0, 9),
      (v) => v >= 0,
    );
    expect(() =>
      forAll(
        5,
        50,
        (r) => r.int(0, 9),
        (v) => v < 3,
      ),
    ).toThrow(/seed 5, case \d+/);
    expect(() =>
      forAll(
        5,
        5,
        (r) => r.int(0, 9),
        () => {
          throw new Error("boom");
        },
      ),
    ).toThrow(/seed 5, case 0.*boom/);
  });
});
