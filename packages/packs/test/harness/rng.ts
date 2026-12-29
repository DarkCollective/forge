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
 * A seeded generator for the property and tower tests of the math and symbolic packs (MATH.md section 11). Reproducible: a failure
 * reports its seed and case number, and `forAll(seed, n, ...)` replays exactly. It is not cryptographic and has no
 * dependency (the decision on `fast-check` is in the M2.0 report; none is added without the owner's approval).
 */

export interface Rng {
  /** The next 32 random bits as an unsigned integer. */
  next32(): number;
  /** A float in [0, 1). */
  float(): number;
  /** An integer in [lo, hi], both included. */
  int(lo: number, hi: number): number;
  /** A bigint of at most `bits` bits, non-negative, with every bit length from 0 to `bits` reachable. */
  bigUint(bits: number): bigint;
  /** A signed bigint of at most `bits` bits. */
  bigInt(bits: number): bigint;
  bool(): boolean;
  pick<T>(items: readonly T[]): T;
}

/** mulberry32 over a 32-bit seed. */
export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  const next32 = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  const rng: Rng = {
    next32,
    float: () => next32() / 4294967296,
    int(lo, hi) {
      if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || hi < lo) {
        throw new RangeError(`int(${lo}, ${hi})`);
      }
      return lo + Math.floor((next32() / 4294967296) * (hi - lo + 1));
    },
    bigUint(bits) {
      if (!Number.isInteger(bits) || bits < 0) throw new RangeError(`bigUint(${bits})`);
      const length = rng.int(0, bits); // the bit length is uniform, so small values are common too
      let v = 0n;
      for (let got = 0; got < length; got += 32) v = (v << 32n) | BigInt(next32());
      const extra = BigInt(Math.ceil(length / 32) * 32 - length);
      v >>= extra;
      return length === 0 ? 0n : v | (1n << BigInt(length - 1));
    },
    bigInt(bits) {
      const v = rng.bigUint(bits);
      return next32() & 1 ? -v : v;
    },
    bool: () => (next32() & 1) === 1,
    pick(items) {
      if (items.length === 0) throw new RangeError("pick of an empty list");
      return items[rng.int(0, items.length - 1)] as never;
    },
  };
  return rng;
}

/**
 * Runs `property` on `count` values from `gen`, all derived from `seed`. A throw, or a `false` result, fails with the
 * seed and the case number so that the case is replayed with `forAll(seed, caseNumber + 1, ...)`.
 */
export function forAll<T>(
  seed: number,
  count: number,
  gen: (rng: Rng) => T,
  property: (value: T, caseNumber: number) => boolean | void,
): void {
  const rng = createRng(seed);
  for (let i = 0; i < count; i++) {
    const value = gen(rng);
    let outcome: boolean | void;
    try {
      outcome = property(value, i);
    } catch (e) {
      throw new Error(
        `property failed at seed ${seed}, case ${i}, value ${String(value)}: ${String(e)}`,
        { cause: e },
      );
    }
    if (outcome === false) {
      throw new Error(`property is false at seed ${seed}, case ${i}, value ${String(value)}`);
    }
  }
}
