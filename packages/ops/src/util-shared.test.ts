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

// The shared text, list, number and prime words of vocab/util.fth.
import { valueHelpers } from "@forge/lang";
import type { Value } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { assembleRuntime } from "./bundle.js";
import { loadBundleNode } from "./sources-node.js";

const { bytes, int, str } = valueHelpers;
const runtime = assembleRuntime(await loadBundleNode("all"));

runtime.load(`IN: util-probe
: primes-in ( lo:int hi:int -- list ) lo hi range [ util:prime? ] filter ;
: int-list ( -- list ) { 3 1 3 "a" "a" 1.5 { 1 2 } { 1 2 } 1 } util:distinct ;`);

type Result = Awaited<ReturnType<typeof runtime.call>>;

const plain = (v: Value): unknown => (v.tag === "list" ? v.v.map(plain) : (v as { v: unknown }).v);

const stack = (r: Result): unknown[] => {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.stack.map(plain);
};

const value = async (word: string, args: Value[]): Promise<unknown> =>
  stack(await runtime.call(word, args)).at(-1);

const enc = (s: string): Value => bytes(new TextEncoder().encode(s));

describe("util:trim-space, util:shorten and util:unsign", () => {
  test.each([
    ["", ""],
    [" \t\r\n ", ""],
    ["  a b \n", "a b"],
    ["x", "x"],
  ])("trim-space %j", async (s, expected) => {
    expect(await value("util:trim-space", [str(s)])).toBe(expected);
  });

  test.each([
    ["", ""],
    ["a".repeat(40), "a".repeat(40)],
    ["a".repeat(41), `${"a".repeat(40)}...`],
  ])("shorten %j", async (t, expected) => {
    expect(await value("util:shorten", [str(t)])).toBe(expected);
  });

  test.each([
    ["", false, ""],
    ["12", false, "12"],
    ["+12", false, "12"],
    ["-12", true, "12"],
    ["+-1", false, "-1"],
    ["-", true, ""],
  ])("unsign %j", async (s, minus, rest) => {
    expect(stack(await runtime.call("util:unsign", [str(s)]))).toEqual([minus, rest]);
  });
});

describe("util:words, util:tokens and util:distinct", () => {
  test.each([
    ["", []],
    ["   ", []],
    [" a  b\tc ", ["a", "b\tc"]],
  ])("words %j", async (t, expected) => {
    expect(await value("util:words", [str(t)])).toEqual(expected);
  });

  test.each([
    ["", []],
    [" ,\t\r\n", []],
    ["1, 2\t3\r\n4,,5", ["1", "2", "3", "4", "5"]],
    ["a;b", ["a;b"]],
  ])("tokens %j", async (t, expected) => {
    expect(await value("util:tokens", [str(t)])).toEqual(expected);
  });

  test("distinct keeps the first of each item, of any type", async () => {
    const got = (await value("util-probe:int-list", [])) as unknown[];
    expect(got.map((x) => (Array.isArray(x) ? x.map(Number) : x))).toHaveLength(5);
    expect(await value("util:distinct", [{ tag: "list", v: [] }])).toEqual([]);
  });
});

describe("util:not-a-number and util:lines", () => {
  test.each([
    ["x", "not a number: x"],
    ["a".repeat(41), `not a number: ${"a".repeat(40)}...`],
  ])("not-a-number %j is E_COERCE naming the text", async (t, message) => {
    const r = await runtime.call("util:not-a-number", [str(t)]);
    expect(r.ok ? "ok" : r.error.code).toBe("E_COERCE");
    expect(r.ok ? "" : r.error.message).toContain(message);
  });

  test.each([
    ["", []],
    [" \n\t\n", []],
    [" a b \r\n\nc\n", ["a b", "c"]],
  ])("lines %j", async (t, expected) => {
    expect(await value("util:lines", [str(t)])).toEqual(expected);
  });
});

describe("util:cstring", () => {
  test.each([
    ["", ""],
    ["abc", "abc"],
    ["ab\0cd\0", "ab"],
    ["\0a", ""],
  ])("%j", async (field, expected) => {
    const got = (await value("util:cstring", [enc(field)])) as Uint8Array;
    expect(new TextDecoder().decode(got)).toBe(expected);
  });
});

describe("util:isqrt, util:lcm and util:split-twos", () => {
  const big = 10n ** 300n;
  const cases: [string, bigint, bigint][] = [
    ["0", 0n, 0n],
    ["1", 1n, 1n],
    ["2", 2n, 1n],
    ["3", 3n, 1n],
    ["4", 4n, 2n],
    ["10^300", big, 10n ** 150n],
    ["10^300 - 1", big - 1n, 10n ** 150n - 1n],
  ];
  test.each(cases)("isqrt of %s", async (_name, n, root) => {
    expect(BigInt((await value("util:isqrt", [int(n)])) as number | bigint)).toBe(root);
  });

  test.each([
    [4, 6, 12],
    [0, 5, 0],
    [7, 7, 7],
    [1, 9, 9],
  ])("lcm %i %i", async (a, b, expected) => {
    expect(Number(await value("util:lcm", [int(a), int(b)]))).toBe(expected);
  });

  test("lcm of 0 and 0 is E_DIV_ZERO", async () => {
    const r = await runtime.call("util:lcm", [int(0), int(0)]);
    expect(r.ok ? "ok" : r.error.code).toBe("E_DIV_ZERO");
  });

  test.each([
    [1, 0, 1, 0],
    [40, 0, 5, 3],
    [-12, 1, -3, 3],
    [64, 0, 1, 6],
  ])("split-twos %i %i", async (m, s, d, k) => {
    expect(stack(await runtime.call("util:split-twos", [int(m), int(s)])).map(Number)).toEqual([
      d,
      k,
    ]);
  });
});

/** The primes below n, by the sieve of Eratosthenes. */
function sieve(n: number): number[] {
  const composite = new Uint8Array(n);
  const primes: number[] = [];
  for (let i = 2; i < n; i++) {
    if (composite[i] === 1) continue;
    primes.push(i);
    for (let j = i * i; j < n; j += i) composite[j] = 1;
  }
  return primes;
}

describe("util:small-primes, util:miller-rabin-round and util:prime?", () => {
  const isPrime = async (n: bigint): Promise<unknown> => value("util:prime?", [int(n)]);

  test("small-primes are the 46 primes below 200", async () => {
    const got = ((await value("util:small-primes", [])) as unknown[]).map(Number);
    expect(got).toEqual(sieve(200));
    expect(got).toHaveLength(46);
    expect(got[39]).toBe(173);
  });

  test("a round passes a prime and proves 221 composite with the base 137", async () => {
    const round = async (n: number, d: number, s: number, a: number): Promise<unknown> =>
      value("util:miller-rabin-round", [int(n), int(d), int(s), int(a)]);
    expect(await round(13, 3, 2, 2)).toBe(true);
    expect(await round(221, 55, 2, 137)).toBe(false);
  });

  test.each([
    [-1000, 5000],
    [5000, 20000],
    [20000, 39000],
    [39000, 42000],
    [42000, 45000],
    [1_000_000, 1_002_000],
  ])("prime? agrees with a sieve from %i to %i", async (lo, hi) => {
    const got = (await value("util-probe:primes-in", [int(lo), int(hi)])) as unknown[];
    expect(got.map(Number)).toEqual(sieve(hi).filter((p) => p >= lo));
  });

  test("the smallest strong pseudoprime to the first 13 prime bases is composite", async () => {
    const n = 3317044064679887385961981n;
    expect(1287836182261n * 2575672364521n).toBe(n);
    expect(await isPrime(n)).toBe(false);
  });

  test("2^127 - 1 is prime and its square is not", async () => {
    const m = 2n ** 127n - 1n;
    expect(m).toBe(170141183460469231731687303715884105727n);
    expect(await isPrime(m)).toBe(true);
    expect(await isPrime(m * m)).toBe(false);
  });
});

describe("util:decimal-ratio", () => {
  const ratio = async (s: string): Promise<bigint[]> =>
    ((await value("util:decimal-ratio", [str(s)])) as (number | bigint)[]).map((x) => BigInt(x));

  test.each([
    ["1.5", 3n, 2n],
    ["+5", 5n, 1n],
    ["-2.50", -5n, 2n],
    ["1e3", 1000n, 1n],
    ["1E+3", 1000n, 1n],
    [".5", 1n, 2n],
    ["5.", 5n, 1n],
    ["1E-2", 1n, 100n],
    ["-0", 0n, 1n],
    ["0.000", 0n, 1n],
    ["0e-1000", 0n, 1n],
    ["1e0000000001", 10n, 1n],
    ["1e1000", 10n ** 1000n, 1n],
    ["1e-1000", 1n, 10n ** 1000n],
    ["007.250", 29n, 4n],
  ])("%j", async (s, n, d) => {
    expect(await ratio(s)).toEqual([n, d]);
  });

  test.each([
    "",
    ".",
    "-",
    "+",
    "+-1",
    "1e",
    "e5",
    "1e+",
    "1e1.5",
    "1e2e3",
    "1_0",
    "1 2",
    " 1",
    "1 ",
    "0x10",
    "1.2.3",
    "abc",
    "\u0661",
    "1.2.3e5000",
  ])("%j is not a number", async (s) => {
    expect(await ratio(s)).toEqual([]);
  });

  test.each(["1e1001", "1e-1001", "0e1001", `1e${"9".repeat(30_000)}`])(
    "an exponent out of range is E_RANGE (case %#)",
    async (s) => {
      const r = await runtime.call("util:decimal-ratio", [str(s)]);
      expect(r.ok ? "ok" : r.error.code).toBe("E_RANGE");
      expect(r.ok ? "" : r.error.message).toContain(
        "the exponent of a number must be between -1000 and 1000",
      );
    },
  );
});
