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
 * The functions of numbers that have a value only at a number: rounding, whole and fractional parts, sign, least and
 * greatest, remainder, factorial, real roots, the parts of a complex number, the common logarithms and the comparisons.
 * The evaluator (`eval.ts`) asks here when every argument is a value; an argument that is still an expression keeps the
 * call as it is (`floor(x)`). They are not `BUILTIN_FNS`: an environment may define a function of the same name, which
 * then wins, and no rule of the base library knows them.
 *
 * A float is read as the decimal it is written as (`0.3` is 3/10 here), so `mod(0.3, 0.1)` is 0 and `round(2.675, 2)` is
 * 2.68, as on paper. The work is on exact fractions; a result that came from a float is the nearest float again.
 */
import { ForgeError } from "@forge/lang";
import type { Value } from "@forge/lang";
import type { EvalServices } from "./eval.js";
import { CHARGE, MAX_POW_EXPONENT, bigOpCost } from "./types.js";

/** The comparisons, by the operator that writes them. Their values are 1 (true) and 0. */
export const COMPARISONS: Readonly<Record<string, string>> = Object.freeze({
  "<": "lt",
  "<=": "le",
  ">": "gt",
  ">=": "ge",
  "==": "eq",
  "<>": "ne",
});

/** The operator of a comparison, by its function name. */
export const COMPARISON_TEXT: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(COMPARISONS).map(([op, name]) => [name, op])),
);

/** The least and the greatest number of arguments of each function here, and of `if`, which the evaluator does itself. */
export const VALUE_FNS: Readonly<Record<string, readonly [min: number, max: number]>> =
  Object.freeze({
    floor: [1, 1],
    ceil: [1, 1],
    round: [1, 2],
    trunc: [1, 1],
    frac: [1, 1],
    sign: [1, 1],
    min: [1, Infinity],
    max: [1, Infinity],
    mod: [2, 2],
    factorial: [1, 1],
    binomial: [2, 2],
    root: [2, 2],
    re: [1, 1],
    im: [1, 1],
    conj: [1, 1],
    arg: [1, 1],
    log10: [1, 1],
    log2: [1, 1],
    lt: [2, 2],
    le: [2, 2],
    gt: [2, 2],
    ge: [2, 2],
    eq: [2, 2],
    ne: [2, 2],
    if: [3, 3],
  });

export const isValueFn = (name: string): boolean => Object.hasOwn(VALUE_FNS, name);

/** The most decimal places `round` takes, either side of the point. */
export const MAX_PLACES = 1000;
/** The largest number whose factorial is worked out, as the `statistics` pack has it. */
export const MAX_FACTORIAL = 5000;

/** An exact fraction in lowest terms, `d >= 1`, and whether it was read from a float. */
interface Read {
  readonly n: bigint;
  readonly d: bigint;
  readonly float: boolean;
}

const size = (x: bigint): bigint => (x < 0n ? -x : x);
const bits = (x: bigint): number => (x === 0n ? 0 : size(x).toString(16).length * 4);
const floorDiv = (a: bigint, b: bigint): bigint => {
  const quotient = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? quotient - 1n : quotient;
};
function gcd(a: bigint, b: bigint): bigint {
  let [x, y] = [size(a), size(b)];
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function domain(name: string, message: string): ForgeError {
  return new ForgeError({
    code: "E_RANGE",
    message: `${name}: ${message}`,
    detail: { reason: "domain", word: name },
  });
}

/** The decimal a finite float is written as, as a fraction. */
function decimalOf(x: number): Read {
  const [digits = "", power = "0"] = String(x).split("e");
  const [whole = "", part = ""] = digits.split(".");
  const n = BigInt(whole + part) * (Object.is(x, -0) ? 0n : 1n);
  const e = Number(power) - part.length;
  if (e >= 0) return { n: n * 10n ** BigInt(e), d: 1n, float: true };
  const d = 10n ** BigInt(-e);
  const g = gcd(n, d);
  return { n: n / g, d: d / g, float: true };
}

/** The whole `k`-th root of `x >= 0`, rounded down. */
function wholeRoot(x: bigint, k: number): bigint {
  if (x < 2n || k === 1) return x;
  const n = BigInt(k);
  let r = 1n << BigInt(Math.floor((bits(x) - 1) / k) + 1);
  for (;;) {
    const next = ((n - 1n) * r + x / r ** (n - 1n)) / n;
    if (next >= r) return r;
    r = next;
  }
}

/** `|x|^(1/k)` of a float, corrected by one step of Newton's method where that can be done without overflow. */
function floatRoot(x: number, k: number): number {
  if (k === 2) return Math.sqrt(x);
  if (k === 3) return Math.cbrt(x);
  const r = x ** (1 / k);
  const p = r ** (k - 1);
  const better = r - (r - x / p) / k;
  return Number.isFinite(better) && better > 0 ? better : r;
}

/**
 * `name(args...)` of numbers, or `undefined` where it has no value that can be written: an argument that is a quantity or, but
 * for the four functions of complex numbers, complex; an irrational result of exact arguments in the exact pass.
 */
export function applyValueFn(
  svc: EvalServices,
  charge: (n: number) => void,
  name: string,
  args: readonly Value[],
  numeric: boolean,
): Value | undefined {
  charge(CHARGE.generic);
  if (name === "re" || name === "im" || name === "conj" || name === "arg") {
    return svc.complexPart(name, args[0] as Value);
  }
  const read: Read[] = [];
  for (const a of args) {
    const exact = svc.fraction(a);
    if (exact !== undefined) read.push({ ...exact, float: false });
    else if (a.tag === "num") read.push(decimalOf(a.v));
    else return undefined;
  }
  const float = numeric || read.some((r) => r.float);
  const give = (n: bigint, d = 1n): Value => {
    const g = gcd(n, d);
    const v = svc.fromFraction(n / g, d / g);
    return float ? svc.toNum(v) : v;
  };
  /** A whole result: a float stays a float only in the numeric pass, so `floor(2.5)` is 2, as the word `floor` has it. */
  const whole = (n: bigint): Value =>
    numeric ? svc.toNum(svc.fromFraction(n, 1n)) : svc.fromFraction(n, 1n);
  const [a, b] = read as [Read, Read];
  /** An argument that has to be a whole number, from `lo` to `hi`. */
  const count = (r: Read, lo: number, hi: number, what: string): number => {
    if (r.d !== 1n || r.n < BigInt(lo) || r.n > BigInt(hi)) {
      throw domain(name, `${what} must be a whole number from ${lo} to ${hi}`);
    }
    return Number(r.n);
  };
  const compare = (x: Read, y: Read): number => {
    const diff = x.n * y.d - y.n * x.d;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  };

  switch (name) {
    case "floor":
      return whole(floorDiv(a.n, a.d));
    case "ceil":
      return whole(-floorDiv(-a.n, a.d));
    case "trunc":
      return whole(a.n / a.d);
    case "frac":
      return give(a.n % a.d, a.d);
    case "sign":
      return whole(a.n < 0n ? -1n : a.n > 0n ? 1n : 0n);
    case "round": {
      const places = read.length === 1 ? 0 : count(b, -MAX_PLACES, MAX_PLACES, "the places");
      const unit = 10n ** BigInt(Math.abs(places));
      const [n, d] = places >= 0 ? [a.n * unit, a.d] : [a.n, a.d * unit];
      const half = (2n * size(n) + d) / (2n * d);
      const r = n < 0n ? -half : half;
      return places >= 0 ? give(r, unit) : give(r * unit);
    }
    case "min":
    case "max": {
      const want = name === "min" ? -1 : 1;
      let best = 0;
      for (let i = 1; i < read.length; i++) {
        if (compare(read[i] as Read, read[best] as Read) === want) best = i;
      }
      charge(read.length);
      return args[best];
    }
    case "mod": {
      if (b.n === 0n) {
        throw new ForgeError({
          code: "E_DIV_ZERO",
          message: "mod: the remainder of a division by 0",
          detail: { word: "mod" },
        });
      }
      const [x, y] = [a.n * b.d, b.n * a.d];
      return give(x - y * floorDiv(x, y), a.d * b.d);
    }
    case "factorial": {
      // no exact value between the whole numbers; the gamma function is in the statistics pack
      if (a.d !== 1n && a.n > 0n) return undefined;
      const k = count(a, 0, MAX_FACTORIAL, "the number");
      let r = 1n;
      for (let i = 2; i <= k; i++) {
        r *= BigInt(i);
        if (i % 64 === 0) charge(bigOpCost(bits(r)));
      }
      return give(r);
    }
    case "binomial": {
      const n = count(a, 0, Number.MAX_SAFE_INTEGER, "the number of things");
      const all = count(b, 0, Number.MAX_SAFE_INTEGER, "the number chosen");
      if (all > n) return whole(0n);
      const k = Math.min(all, n - all);
      if (k > MAX_FACTORIAL) {
        throw domain(
          name,
          `the smaller of the chosen and the rest must be at most ${MAX_FACTORIAL}`,
        );
      }
      let r = 1n;
      for (let i = 1; i <= k; i++) {
        r = (r * BigInt(n - k + i)) / BigInt(i);
        if (i % 64 === 0) charge(bigOpCost(bits(r)));
      }
      return give(r);
    }
    case "root": {
      const k = count(b, 1, MAX_POW_EXPONENT, "the order of a root");
      if (a.n < 0n && k % 2 === 0)
        throw domain(name, "an even root of a negative number is not real");
      charge(bigOpCost(bits(a.n) + bits(a.d)));
      const [p, q] = [wholeRoot(size(a.n), k), wholeRoot(a.d, k)];
      if (p ** BigInt(k) === size(a.n) && q ** BigInt(k) === a.d) return give(a.n < 0n ? -p : p, q);
      if (!float) return undefined;
      const x = svc.toNum(args[0] as Value) as Value & { tag: "num" };
      const r = floatRoot(Math.abs(x.v), k);
      return svc.ops.numOf(x.v < 0 ? -r : r);
    }
    case "log10":
    case "log2":
      return svc.applyFn(name, args[0] as Value, numeric);
    default: {
      const c = compare(a, b);
      const yes = { lt: c < 0, le: c <= 0, gt: c > 0, ge: c >= 0, eq: c === 0, ne: c !== 0 }[name];
      return yes === undefined ? undefined : whole(yes ? 1n : 0n);
    }
  }
}
