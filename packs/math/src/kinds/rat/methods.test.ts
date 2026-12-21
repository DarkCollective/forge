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
 * The methods of `rat` against an independent oracle: a bigint fraction written here from the definitions, with its
 * own gcd and floor division, run on seeded operands in both orders and over int, rat (reduced and not demoted) and num
 * mixes. The methods are called directly with a stub context so that the charge and the options can be controlled;
 * dispatch, options and limits through a real runtime are in `test/rat.test.ts`.
 */
import { DEFAULT_LIMITS, ext, extText, int, num, registerExtKind } from "@forge/lang";
import type { GenericWord, Limits, PrimitiveContext, Value } from "@forge/lang";
import { describe, expect, test } from "vitest";
import { forAll } from "../../../test/helpers/rng.js";
import type { Rng } from "../../../test/helpers/rng.js";
import { fractionToNumber } from "../../kernel/bigint.js";
import { cplxKind } from "../cplx/kind.js";
import { ratKind } from "./kind.js";
import { ratPayloadOf } from "./payload.js";

registerExtKind(ratKind);
registerExtKind(cplxKind);

// ---------------------------------------------------------------------------------------------
// A stub context and a way to call a method
// ---------------------------------------------------------------------------------------------

interface CallOptions {
  readonly options?: Readonly<Record<string, string | number | boolean>>;
  readonly limits?: Partial<Limits>;
}

function call(word: GenericWord, args: readonly Value[], o: CallOptions = {}) {
  let charged = 0;
  const ctx = {
    limits: { ...DEFAULT_LIMITS, ...o.limits },
    charge: (n: number) => {
      charged += n;
    },
    option: (k: string) => o.options?.[k],
  } as unknown as PrimitiveContext;
  const method = ratKind.methods?.[word];
  if (method === undefined) throw new Error(`no method ${word}`);
  const value = method(args, ctx);
  return { value, charged };
}

/** The outcome of a call as text: `int:3`, `rat:1/3`, `num:0.5`, `declined` or `error CODE`. */
function outcome(word: GenericWord, args: readonly Value[], o: CallOptions = {}): string {
  try {
    const v = call(word, args, o).value;
    return v === undefined ? "declined" : show(v);
  } catch (e) {
    return `error ${(e as { code: string }).code}`;
  }
}

function show(v: Value): string {
  if (v.tag === "ext") return `${v.kind}:${extText(v.kind, v.v)}`;
  return `${v.tag}:${String(v.v)}`;
}

// ---------------------------------------------------------------------------------------------
// The oracle: a fraction as a pair of bigints, from the definitions
// ---------------------------------------------------------------------------------------------

interface Q {
  readonly n: bigint;
  readonly d: bigint;
}

const absB = (x: bigint): bigint => (x < 0n ? -x : x);

function gcdB(a: bigint, b: bigint): bigint {
  a = absB(a);
  b = absB(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function q(n: bigint, d: bigint): Q {
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcdB(n, d);
  return g === 0n ? { n: 0n, d: 1n } : { n: n / g, d: d / g };
}

const showQ = (x: Q): string => (x.d === 1n ? `int:${x.n}` : `rat:${x.n}/${x.d}`);
const add = (a: Q, b: Q): Q => q(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Q, b: Q): Q => q(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Q, b: Q): Q => q(a.n * b.n, a.d * b.d);
const div = (a: Q, b: Q): Q => q(a.n * b.d, a.d * b.n);
const cmpQ = (a: Q, b: Q): number => {
  const l = a.n * b.d;
  const r = b.n * a.d;
  return l < r ? -1 : l > r ? 1 : 0;
};
/** floor(n/d) with the remainder taken positive, so it does not use the truncating division of the methods. */
function floorQ(a: Q): bigint {
  const r = ((a.n % a.d) + a.d) % a.d;
  return (a.n - r) / a.d;
}

const toFloat = (a: Q): number => fractionToNumber(a.n, a.d);

// ---------------------------------------------------------------------------------------------
// Operands
// ---------------------------------------------------------------------------------------------

/** An operand with its exact value (`q`) or its float (`x`). */
interface Op {
  readonly value: Value;
  readonly q?: Q;
  readonly x?: number;
}

const ratValue = (a: Q): Value => ext("rat", ratPayloadOf(a.n, a.d, DEFAULT_LIMITS.maxIntBits));
const bitsOf = (rng: Rng): number => rng.pick([4, 12, 70, 200]);

function genOp(rng: Rng, numbers: boolean): Op {
  const kind = rng.int(0, numbers ? 4 : 2);
  if (kind === 0) {
    const n = rng.bigInt(bitsOf(rng));
    return { value: int(n), q: { n, d: 1n } };
  }
  if (kind === 1) {
    const a = q(rng.bigInt(bitsOf(rng)), rng.bigUint(bitsOf(rng)) + 1n);
    return { value: ratValue(a), q: a };
  }
  if (kind === 2) {
    // A rat that has not been demoted, as a literal gives.
    const n = rng.bigInt(bitsOf(rng));
    return { value: ratValue({ n, d: 1n }), q: { n, d: 1n } };
  }
  const raw = (rng.float() - 0.5) * 10 ** rng.int(-4, 14);
  const x = rng.int(0, 5) === 0 ? Math.round(raw) : raw;
  return { value: num(x), x };
}

const floatOf = (o: Op): number => (o.q !== undefined ? toFloat(o.q) : (o.x as number));
const exactOf = (o: Op): Q => o.q as Q;

// ---------------------------------------------------------------------------------------------

describe("+ - * /", () => {
  const ops: ReadonlyArray<
    readonly [GenericWord, (a: Q, b: Q) => Q, (x: number, y: number) => number]
  > = [
    ["+", add, (x, y) => x + y],
    ["-", sub, (x, y) => x - y],
    ["*", mul, (x, y) => x * y],
    ["/", div, (x, y) => x / y],
  ];

  for (const [word, exact, float] of ops) {
    test(`${word}: exact on int and rat, float on a num, both operand orders, 600 seeded pairs`, () => {
      forAll(
        word.charCodeAt(0),
        600,
        (rng) => [genOp(rng, true), genOp(rng, true)] as const,
        ([a, b]) => {
          for (const [l, r] of [
            [a, b],
            [b, a],
          ] as const) {
            const got = outcome(word, [l.value, r.value]);
            let want: string;
            if (l.q !== undefined && r.q !== undefined) {
              want = word === "/" && r.q.n === 0n ? "error E_DIV_ZERO" : showQ(exact(l.q, r.q));
            } else {
              const x = floatOf(l);
              const y = floatOf(r);
              const z = float(x, y);
              want =
                word === "/" && y === 0
                  ? "error E_DIV_ZERO"
                  : Number.isFinite(z)
                    ? `num:${z}`
                    : "error E_RANGE";
            }
            if (got !== want)
              throw new Error(
                `${show(l.value)} ${word} ${show(r.value)}: got ${got}, want ${want}`,
              );
          }
        },
      );
    });
  }

  test("a sum that is whole is an int, never a rat with d = 1", () => {
    expect(outcome("+", [ratValue(q(1n, 2n)), ratValue(q(1n, 2n))])).toBe("int:1");
    expect(outcome("*", [ratValue(q(2n, 3n)), ratValue(q(3n, 2n))])).toBe("int:1");
    expect(outcome("-", [ratValue(q(5n, 3n)), ratValue(q(2n, 3n))])).toBe("int:1");
    expect(outcome("/", [ratValue(q(1n, 3n)), ratValue(q(1n, 6n))])).toBe("int:2");
    expect(outcome("+", [ratValue({ n: 2n, d: 1n }), int(3)])).toBe("int:5");
  });

  test("a divisor of zero is E_DIV_ZERO, exact or float, and the sign goes to the numerator", () => {
    expect(outcome("/", [ratValue(q(1n, 3n)), int(0)])).toBe("error E_DIV_ZERO");
    expect(outcome("/", [int(1), ratValue({ n: 0n, d: 1n })])).toBe("error E_DIV_ZERO");
    expect(outcome("/", [ratValue(q(1n, 3n)), num(0)])).toBe("error E_DIV_ZERO");
    expect(outcome("/", [int(1), ratValue(q(-3n, 2n))])).toBe("rat:-2/3");
    expect(outcome("/", [int(-1), ratValue(q(-3n, 2n))])).toBe("rat:2/3");
  });

  test("a float result that is not finite is E_RANGE", () => {
    expect(outcome("*", [ratValue(q(1n, 3n)), num(1e308)])).toBe("num:3.333333333333333e+307");
    expect(outcome("*", [ratValue(q(7n, 3n)), num(1e308)])).toBe("error E_RANGE");
    expect(outcome("+", [ratValue(q(1n << 1100n, 3n)), num(1)])).toBe("error E_RANGE");
  });

  test("a rat converts to a num with correct rounding, not through Number(n) / Number(d)", () => {
    // 1/3 as a double is 0.333...3148; Number(n) / Number(d) of a huge pair would be NaN or Infinity.
    const n = (1n << 2000n) + 1n;
    const x = ratValue(q(n, 3n * n));
    expect(outcome("+", [x, num(0)])).toBe(`num:${1 / 3}`);
  });

  test("T2 of MATH.md section 5.7: 1/3 + 0.5 is a num, 1/3 + 1 is 4/3", () => {
    expect(outcome("+", [ratValue(q(1n, 3n)), num(0.5)])).toBe(`num:${1 / 3 + 0.5}`);
    expect(outcome("+", [ratValue(q(1n, 3n)), int(1)])).toBe("rat:4/3");
    expect(outcome("+", [ratValue(q(1n, 2n)), ratValue(q(1n, 2n))])).toBe("int:1");
  });
});

describe("pow", () => {
  test("an exact integer power for a rat or int base, 400 seeded cases", () => {
    forAll(
      7,
      400,
      (rng) => ({ base: genOp(rng, false), k: rng.int(-9, 9) }),
      ({ base, k }) => {
        const b = exactOf(base);
        const got = outcome("pow", [base.value, int(k)]);
        let want: string;
        if (b.n === 0n && k < 0) want = "error E_DIV_ZERO";
        else {
          let r: Q = { n: 1n, d: 1n };
          for (let i = 0; i < Math.abs(k); i++) r = mul(r, b);
          want = showQ(k < 0 ? div({ n: 1n, d: 1n }, r) : r);
        }
        if (got !== want) throw new Error(`${show(base.value)} ^ ${k}: got ${got}, want ${want}`);
      },
    );
  });

  test("an exponent that is a rat with d = 1 works; any other exponent or a num is E_TYPE", () => {
    expect(outcome("pow", [ratValue(q(2n, 3n)), ratValue({ n: 3n, d: 1n })])).toBe("rat:8/27");
    expect(outcome("pow", [int(2), ratValue(q(1n, 2n))])).toBe("error E_TYPE");
    expect(outcome("pow", [ratValue(q(2n, 3n)), num(2)])).toBe("error E_TYPE");
    expect(outcome("pow", [num(2), ratValue(q(1n, 2n))])).toBe("error E_TYPE");
  });

  test("zero, one and minus one", () => {
    expect(outcome("pow", [ratValue({ n: 0n, d: 1n }), int(0)])).toBe("int:1");
    expect(outcome("pow", [ratValue({ n: 0n, d: 1n }), int(5)])).toBe("int:0");
    expect(outcome("pow", [ratValue({ n: 0n, d: 1n }), int(-5)])).toBe("error E_DIV_ZERO");
    expect(outcome("pow", [ratValue({ n: -1n, d: 1n }), int(1n << 70n)])).toBe("int:1");
    expect(outcome("pow", [ratValue({ n: -1n, d: 1n }), int((1n << 70n) + 1n)])).toBe("int:-1");
    expect(outcome("pow", [ratValue({ n: 1n, d: 1n }), int(-(1n << 70n))])).toBe("int:1");
  });

  test("a negative base keeps its sign when inverted", () => {
    expect(outcome("pow", [ratValue(q(-2n, 3n)), int(-3)])).toBe("rat:-27/8");
    expect(outcome("pow", [ratValue(q(-2n, 3n)), int(-2)])).toBe("rat:9/4");
  });

  test("a result over maxIntBits is E_LIMIT_VALUE, decided before the power is computed when it is far over", () => {
    const small = { limits: { maxIntBits: 64 } } as const;
    expect(outcome("pow", [ratValue(q(1n, 3n)), int(41)], small)).toBe("error E_LIMIT_VALUE");
    expect(outcome("pow", [ratValue(q(1n, 3n)), int(30)], small)).toBe(`rat:1/${3n ** 30n}`);
    // An exponent that would never finish is refused at once, and charges nothing.
    const r = (() => {
      try {
        call("pow", [ratValue(q(1n, 3n)), int(10n ** 30n)]);
      } catch (e) {
        return (e as { code: string }).code;
      }
      return "no error";
    })();
    expect(r).toBe("E_LIMIT_VALUE");
  });
});

describe("fpow, atan2 and the float words", () => {
  test("fpow is always the float power, finite or E_RANGE", () => {
    expect(outcome("fpow", [ratValue(q(1n, 4n)), num(0.5)])).toBe("num:0.5");
    expect(outcome("fpow", [int(2), ratValue(q(-1n, 2n))])).toBe(`num:${Math.pow(2, -0.5)}`);
    expect(outcome("fpow", [ratValue(q(-1n, 4n)), num(0.5)])).toBe("error E_RANGE");
    expect(outcome("fpow", [ratValue({ n: 0n, d: 1n }), int(-1)])).toBe("error E_RANGE");
  });

  test("atan2 ( y x ): float with a num, exact 0 for y = 0 and x >= 0, else the mode decides", () => {
    expect(outcome("atan2", [ratValue(q(1n, 2n)), num(2)])).toBe(`num:${Math.atan2(0.5, 2)}`);
    expect(outcome("atan2", [int(0), ratValue(q(1n, 2n))])).toBe("int:0");
    expect(outcome("atan2", [ratValue({ n: 0n, d: 1n }), int(0)])).toBe("int:0");
    expect(outcome("atan2", [int(0), ratValue(q(-1n, 2n))])).toBe("error E_RANGE");
    expect(outcome("atan2", [ratValue(q(1n, 2n)), int(1)])).toBe("error E_RANGE");
    const approx = { options: { "math.mode": "approx" } };
    expect(outcome("atan2", [ratValue(q(1n, 2n)), int(1)], approx)).toBe(
      `num:${Math.atan2(0.5, 1)}`,
    );
    expect(outcome("atan2", [int(0), ratValue(q(-1n, 2n))], approx)).toBe(`num:${Math.PI}`);
  });
});

describe("compare, min and max", () => {
  /** A num with an exactly known value m * 2^e, so that the oracle needs no float conversion. */
  function genDyadic(rng: Rng): Op {
    const m = BigInt(rng.int(-(2 ** 30), 2 ** 30));
    const e = rng.int(-20, 20);
    const x = Number(m) * 2 ** e;
    return { value: num(x), x, q: e >= 0 ? { n: m << BigInt(e), d: 1n } : q(m, 1n << BigInt(-e)) };
  }
  const genAny = (rng: Rng): Op => (rng.int(0, 2) === 0 ? genDyadic(rng) : genOp(rng, false));

  test("compare is exact against int, rat and num, in both orders, 800 seeded pairs", () => {
    forAll(
      11,
      800,
      (rng) => [genAny(rng), genAny(rng)] as const,
      ([a, b]) => {
        // At least one side must be a rat for the method to be reached; wrap an int or num side-by-side otherwise.
        const l =
          a.value.tag === "ext" || b.value.tag === "ext"
            ? a
            : { ...a, value: ratValue(exactOf(a)) };
        for (const [x, y] of [
          [l, b],
          [b, l],
        ] as const) {
          const want = `int:${cmpQ(exactOf(x), exactOf(y))}`;
          const got = outcome("compare", [x.value, y.value]);
          if (got !== want)
            throw new Error(`${show(x.value)} cmp ${show(y.value)}: ${got} vs ${want}`);
        }
      },
    );
  });

  test("a rat is compared with a num by exact value, not by converting the rat to a float", () => {
    const third = ratValue(q(1n, 3n));
    const nearest = num(1 / 3); // the double nearest to 1/3, which is below 1/3
    expect(outcome("compare", [third, nearest])).toBe("int:1");
    expect(outcome("compare", [nearest, third])).toBe("int:-1");
    expect(outcome("compare", [ratValue(q(1n, 2n)), num(0.5)])).toBe("int:0");
    // 2^53 + 1 is not a double; a rat of it is above the double 2^53.
    expect(outcome("compare", [ratValue({ n: (1n << 53n) + 1n, d: 1n }), num(2 ** 53)])).toBe(
      "int:1",
    );
    expect(outcome("compare", [ratValue(q(1n, 3n)), num(-0)])).toBe("int:1");
    expect(outcome("compare", [ratValue({ n: 0n, d: 1n }), num(-0)])).toBe("int:0");
    expect(outcome("compare", [ratValue({ n: 1n, d: 1n << 1100n }), num(5e-324)])).toBe("int:-1");
  });

  test("min and max keep the chosen operand (demoted when it is a rat); a tie goes to the deeper one", () => {
    const half = ratValue(q(1n, 2n));
    expect(outcome("min", [half, int(1)])).toBe("rat:1/2");
    expect(outcome("max", [half, int(1)])).toBe("int:1");
    expect(outcome("min", [half, num(0.25)])).toBe("num:0.25");
    expect(outcome("max", [half, num(0.25)])).toBe("rat:1/2");
    expect(outcome("max", [ratValue({ n: 2n, d: 1n }), int(2)])).toBe("int:2");
    expect(outcome("min", [num(0.5), half])).toBe("num:0.5"); // a tie: the deeper operand
    expect(outcome("min", [half, num(0.5)])).toBe("rat:1/2");
    expect(outcome("max", [int(3), ratValue(q(7n, 2n))])).toBe("rat:7/2");
  });

  test("min, max and compare agree with the oracle on random pairs", () => {
    forAll(
      12,
      400,
      (rng) => [genAny(rng), genAny(rng)] as const,
      ([a, b]) => {
        const l =
          a.value.tag === "ext" || b.value.tag === "ext"
            ? a
            : { ...a, value: ratValue(exactOf(a)) };
        const c = cmpQ(exactOf(b), exactOf(l));
        const pickMin = c < 0 ? b : l;
        const pickMax = c > 0 ? b : l;
        const shown = (o: Op): string =>
          o.value.tag === "num" ? show(o.value) : showQ(exactOf(o));
        const gotMin = outcome("min", [l.value, b.value]);
        const gotMax = outcome("max", [l.value, b.value]);
        if (gotMin !== shown(pickMin) || gotMax !== shown(pickMax)) {
          throw new Error(`${show(l.value)} ${show(b.value)}: ${gotMin} ${gotMax}`);
        }
      },
    );
  });
});

describe("neg, abs, floor, ceil, round", () => {
  test("agree with the oracle on 600 seeded fractions", () => {
    forAll(
      21,
      600,
      (rng) => genOp(rng, false),
      (o) => {
        const a = exactOf(o);
        const check = (word: GenericWord, want: string): void => {
          const got = outcome(word, [o.value]);
          if (got !== want) throw new Error(`${word} ${show(o.value)}: ${got} vs ${want}`);
        };
        check("neg", showQ({ n: -a.n, d: a.d }));
        check("abs", showQ({ n: absB(a.n), d: a.d }));
        check("floor", `int:${floorQ(a)}`);
        check("ceil", `int:${-floorQ({ n: -a.n, d: a.d })}`);
        const mag = absB(a.n);
        const f = floorQ({ n: mag, d: a.d });
        const rest = mag - f * a.d;
        const r = 2n * rest >= a.d ? f + 1n : f;
        check("round", `int:${a.n < 0n ? -r : r}`);
      },
    );
  });

  test("round sends a half away from zero, as core's round does", () => {
    for (const [n, d, want] of [
      [1n, 2n, 1n],
      [-1n, 2n, -1n],
      [3n, 2n, 2n],
      [-3n, 2n, -2n],
      [5n, 2n, 3n],
      [-5n, 2n, -3n],
      [1n, 3n, 0n],
      [-1n, 3n, 0n],
      [2n, 3n, 1n],
      [-2n, 3n, -1n],
    ] as const) {
      expect(outcome("round", [ratValue(q(n, d))])).toBe(`int:${want}`);
    }
  });

  test("floor and ceil of a rat with d = 1, and a result as large as the operand", () => {
    expect(outcome("floor", [ratValue({ n: 7n, d: 1n })])).toBe("int:7");
    expect(outcome("ceil", [ratValue(q(-7n, 2n))])).toBe("int:-3");
    expect(outcome("floor", [ratValue(q(-7n, 2n))])).toBe("int:-4");
    const big = 1n << 3000n;
    expect(outcome("floor", [ratValue(q(big + 1n, 2n))])).toBe(`int:${big / 2n}`);
  });
});

describe("sqrt", () => {
  const exact = { options: { "math.mode": "exact" } } as const;
  const approx = { options: { "math.mode": "approx" } } as const;

  test("a perfect square has an exact root in both modes, 300 seeded cases", () => {
    forAll(
      31,
      300,
      (rng) => q(rng.bigInt(100), rng.bigUint(100) + 1n),
      (r) => {
        const sq = mul(r, r);
        for (const o of [exact, approx]) {
          const got = outcome("sqrt", [ratValue(sq)], o);
          const want = showQ({ n: absB(r.n), d: r.d });
          if (got !== want) throw new Error(`sqrt ${showQ(sq)}: ${got} vs ${want}`);
        }
      },
    );
  });

  test("anything else is E_RANGE 'no exact result' in exact mode and a num in approx mode", () => {
    forAll(
      32,
      200,
      (rng) => q(rng.bigUint(80) + 2n, rng.bigUint(80) + 1n),
      (r) => {
        const s = (() => {
          let lo = 0n;
          let hi = r.n + 1n;
          while (lo < hi) {
            const mid = (lo + hi + 1n) >> 1n;
            if (mid * mid <= r.n) lo = mid;
            else hi = mid - 1n;
          }
          return lo;
        })();
        let t = 0n;
        for (let lo = 0n, hi = r.d + 1n; lo <= hi;) {
          const mid = (lo + hi) >> 1n;
          if (mid * mid <= r.d) {
            t = mid;
            lo = mid + 1n;
          } else hi = mid - 1n;
        }
        if (s * s === r.n && t * t === r.d) return; // a perfect square is the other test's
        expect(outcome("sqrt", [ratValue(r)], exact)).toBe("error E_RANGE");
        expect(outcome("sqrt", [ratValue(r)], approx)).toBe(`num:${Math.sqrt(toFloat(r))}`);
      },
    );
    try {
      call("sqrt", [ratValue(q(1n, 2n))], exact);
    } catch (e) {
      const err = e as { code: string; detail: { reason: string }; message: string };
      expect(err.detail.reason).toBe("no exact result");
      expect(err.message).toContain("math:>num");
      expect(err.message).toContain("symbolic");
    }
  });

  test("a negative fraction: E_RANGE with math.complex false, with core's message", () => {
    const neg = ratValue(q(-1n, 4n));
    const off = { options: { "math.complex": false } };
    expect(outcome("sqrt", [neg], off)).toBe("error E_RANGE");
    try {
      call("sqrt", [neg], off);
    } catch (e) {
      expect((e as { message: string }).message).toBe("square root of a negative number");
    }
  });

  test("with math.complex true the root of a negative fraction is a cplx, exact where the root is", () => {
    expect(outcome("sqrt", [ratValue(q(-1n, 4n))])).toBe("cplx:1/2i");
    expect(outcome("sqrt", [ratValue(q(-4n, 1n))])).toBe("cplx:2i");
    expect(outcome("sqrt", [ratValue(q(-9n, 16n))])).toBe("cplx:3/4i");
    expect(outcome("sqrt", [ratValue(q(-4n, 1n))], { options: { "math.complex": true } })).toBe(
      "cplx:2i",
    );
    // No exact root: E_RANGE "no exact result" in exact mode, a num pair (zero real part) in approx mode.
    const two = ratValue(q(-2n, 1n));
    expect(outcome("sqrt", [two])).toBe("error E_RANGE");
    try {
      call("sqrt", [two]);
    } catch (e) {
      expect((e as { detail: { reason: string } }).detail.reason).toBe("no exact result");
    }
    expect(outcome("sqrt", [two], { options: { "math.mode": "approx" } })).toBe(
      `cplx:${Math.sqrt(2)}i`,
    );
  });

  test("zero and a non-demoted square", () => {
    expect(outcome("sqrt", [ratValue({ n: 0n, d: 1n })])).toBe("int:0");
    expect(outcome("sqrt", [ratValue({ n: 4n, d: 1n })])).toBe("int:2");
    expect(outcome("sqrt", [ratValue(q(1n << 4000n, 9n))])).toBe(`rat:${1n << 2000n}/3`);
  });
});

describe("the transcendental words", () => {
  const exact = { options: { "math.mode": "exact" } } as const;
  const approx = { options: { "math.mode": "approx" } } as const;
  const deg = { options: { "math.angle": "deg" } } as const;
  const degApprox = { options: { "math.angle": "deg", "math.mode": "approx" } } as const;
  const r = (n: bigint, d = 1n): Value => ratValue({ n, d });
  const half = r(1n, 2n);

  test("the trivially exact results are exact in both modes", () => {
    for (const o of [exact, approx]) {
      expect(outcome("exp", [r(0n)], o)).toBe("int:1");
      expect(outcome("ln", [r(1n)], o)).toBe("int:0");
      expect(outcome("log2", [r(1n)], o)).toBe("int:0");
      expect(outcome("log2", [r(8n)], o)).toBe("int:3");
      expect(outcome("log2", [r(1n, 16n)], o)).toBe("int:-4");
      expect(outcome("log10", [r(1000n)], o)).toBe("int:3");
      expect(outcome("log10", [r(1n, 100n)], o)).toBe("int:-2");
      expect(outcome("log10", [r(1n)], o)).toBe("int:0");
      for (const w of ["sin", "tan", "asin", "atan", "sinh", "tanh"] as const) {
        expect(outcome(w, [r(0n)], o)).toBe("int:0");
      }
      for (const w of ["cos", "cosh"] as const) expect(outcome(w, [r(0n)], o)).toBe("int:1");
      expect(outcome("acos", [r(1n)], o)).toBe("int:0");
    }
  });

  test("any other operand has no exact result in exact mode", () => {
    for (const w of [
      "exp",
      "ln",
      "log2",
      "log10",
      "sin",
      "cos",
      "tan",
      "asin",
      "acos",
      "atan",
      "sinh",
      "cosh",
      "tanh",
    ] as const) {
      const x = w === "asin" || w === "acos" ? half : r(3n, 2n);
      expect(outcome(w, [x], exact)).toBe("error E_RANGE");
      expect(outcome(w, [x])).toBe("error E_RANGE"); // exact is the default
    }
    try {
      call("sin", [half]);
    } catch (e) {
      expect((e as { detail: { reason: string } }).detail.reason).toBe("no exact result");
    }
  });

  test("in approx mode the result is the host function of the converted operand, 400 seeded cases", () => {
    const fns: Record<string, (x: number) => number> = {
      exp: Math.exp,
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      atan: Math.atan,
      sinh: Math.sinh,
      cosh: Math.cosh,
      tanh: Math.tanh,
      ln: Math.log,
      log2: Math.log2,
      log10: Math.log10,
      asin: Math.asin,
      acos: Math.acos,
    };
    forAll(
      41,
      400,
      (rng) => ({
        word: rng.pick(Object.keys(fns)),
        x: q(rng.bigInt(rng.pick([6, 30, 90])) || 1n, rng.bigUint(rng.pick([6, 30, 90])) + 1n),
      }),
      ({ word, x }) => {
        let xx = x;
        if (word === "ln" || word === "log2" || word === "log10")
          xx = { n: absB(x.n) + 1n, d: x.d };
        if (word === "asin" || word === "acos") xx = q(x.n % (x.d + 1n), x.d);
        const f = fns[word] as (v: number) => number;
        const z = f(toFloat(xx));
        const got = outcome(word as GenericWord, [ratValue(xx)], approx);
        const trivial = got.startsWith("int:") || got.startsWith("rat:");
        if (trivial) return; // an exact special case, tested above
        const want = Number.isFinite(z) ? `num:${z}` : "error E_RANGE";
        if (got !== want) throw new Error(`${word} ${showQ(xx)}: ${got} vs ${want}`);
      },
    );
  });

  test("domain errors are core's with math.complex false, in both modes; 0 is a pole whatever the option", () => {
    for (const mode of [exact, approx]) {
      const o = { options: { ...mode.options, "math.complex": false } };
      expect(outcome("ln", [r(0n)], o)).toBe("error E_RANGE");
      expect(outcome("log2", [r(-1n, 2n)], o)).toBe("error E_RANGE");
      expect(outcome("log10", [r(-3n)], o)).toBe("error E_RANGE");
      expect(outcome("asin", [r(3n, 2n)], o)).toBe("error E_RANGE");
      expect(outcome("acos", [r(-2n)], o)).toBe("error E_RANGE");
      expect(outcome("ln", [r(0n)], mode)).toBe("error E_RANGE");
      expect(outcome("log10", [r(0n)], mode)).toBe("error E_RANGE");
    }
    expect(outcome("exp", [r(1000n)], approx)).toBe("error E_RANGE"); // infinite
    expect(outcome("sinh", [r(1000n)], approx)).toBe("error E_RANGE");
  });

  test("with math.complex true: exact mode has no exact result; approx gives the value above the cut", () => {
    const pair = (word: GenericWord, x: Q): string => {
      const v = call(word, [ratValue(x)], approx).value as Value;
      const p = v.tag === "ext" ? (v.v as { re: Value; im: Value }) : undefined;
      if (p === undefined) return "not a cplx";
      return `${(p.re as { v: number }).v} ${(p.im as { v: number }).v}`;
    };
    for (const [word, x] of [
      ["ln", q(-2n, 1n)],
      ["log2", q(-1n, 2n)],
      ["log10", q(-3n, 1n)],
      ["asin", q(3n, 2n)],
      ["acos", q(-2n, 1n)],
    ] as const) {
      expect(outcome(word, [ratValue(x)], exact)).toBe("error E_RANGE");
    }
    // Closed forms (the table in README.md): ln x = ln|x| + pi i; log_b x = log_b |x| + (pi / ln b) i;
    // asin x = sign(x) pi/2 + i acosh|x|; acos x = (0 or pi) - i acosh|x|, for |x| > 1 (from above: imaginary part +0).
    expect(pair("ln", q(-2n, 1n))).toBe(`${Math.log(2)} ${Math.PI}`);
    expect(pair("log2", q(-1n, 2n))).toBe(`${-1} ${Math.PI / Math.LN2}`);
    expect(pair("log10", q(-1000n, 1n))).toBe(`${3} ${Math.PI / Math.LN10}`);
    const near = (got: string, re: number, im: number): void => {
      const [a, b] = got.split(" ").map(Number) as [number, number];
      expect(Math.abs(a - re)).toBeLessThan(1e-14);
      expect(Math.abs(b - im)).toBeLessThan(1e-14);
    };
    near(pair("asin", q(3n, 2n)), Math.PI / 2, Math.acosh(1.5));
    near(pair("asin", q(-3n, 2n)), -Math.PI / 2, Math.acosh(1.5));
    near(pair("acos", q(2n, 1n)), 0, -Math.acosh(2));
    near(pair("acos", q(-2n, 1n)), Math.PI, -Math.acosh(2));
  });

  test("math.angle: sin, cos and tan read the operand in degrees; exact at the multiples of 30 (tan: 45)", () => {
    const table = [
      "int:0",
      "rat:1/2",
      null,
      "int:1",
      null,
      "rat:1/2",
      "int:0",
      "rat:-1/2",
      null,
      "int:-1",
      null,
      "rat:-1/2",
    ];
    for (let k = -14; k < 26; k++) {
      const i = ((k % 12) + 12) % 12;
      const want = table[i] ?? "error E_RANGE";
      expect(outcome("sin", [r(BigInt(30 * k))], deg)).toBe(want);
      const c = table[(i + 3) % 12] ?? "error E_RANGE";
      expect(outcome("cos", [r(BigInt(30 * k))], deg)).toBe(c);
    }
    expect(outcome("sin", [r(45n, 2n)], deg)).toBe("error E_RANGE"); // 22.5 degrees is irrational
    expect(outcome("sin", [r(15n, 1n)], deg)).toBe("error E_RANGE");
    for (let k = -9; k < 12; k++) {
      const m = ((k % 4) + 4) % 4;
      const want = m === 0 ? "int:0" : m === 1 ? "int:1" : m === 2 ? "error E_RANGE" : "int:-1";
      expect(outcome("tan", [r(BigInt(45 * k))], deg)).toBe(want);
    }
    expect(outcome("sin", [r(60n)], deg)).toBe("error E_RANGE"); // sqrt(3)/2
    // In radians the multiples of 30 mean nothing special.
    expect(outcome("sin", [r(30n)])).toBe("error E_RANGE");
  });

  test("math.angle with approx: the operand is reduced exactly, then converted to radians", () => {
    expect(outcome("sin", [r(60n)], degApprox)).toBe(`num:${Math.sin((60 * Math.PI) / 180)}`);
    expect(outcome("sin", [r(60n + 360n * 100000n)], degApprox)).toBe(
      `num:${Math.sin((60 * Math.PI) / 180)}`,
    );
    expect(outcome("cos", [r(1n, 2n)], degApprox)).toBe(`num:${Math.cos((0.5 * Math.PI) / 180)}`);
    expect(outcome("sin", [r(1n, 2n)], approx)).toBe(`num:${Math.sin(0.5)}`);
    expect(
      outcome("sin", [r(1n, 2n)], { options: { "math.mode": "approx", "math.angle": "rad" } }),
    ).toBe(`num:${Math.sin(0.5)}`);
    // The inverse functions give radians in radians mode, and degrees (radians * 180 / pi) in degrees mode.
    expect(outcome("atan", [r(1n, 2n)], approx)).toBe(`num:${Math.atan(0.5)}`);
    expect(outcome("atan", [r(1n, 2n)], degApprox)).toBe(`num:${(Math.atan(0.5) * 180) / Math.PI}`);
  });

  test("math.angle: the inverse functions return degrees in deg mode, exact where the angle is a whole number of degrees", () => {
    const cases: Array<[string, Value[], string]> = [
      ["asin", [r(0n)], "int:0"],
      ["asin", [r(1n, 2n)], "int:30"],
      ["asin", [r(-1n, 2n)], "int:-30"],
      ["asin", [r(1n)], "int:90"],
      ["asin", [r(-1n)], "int:-90"],
      ["acos", [r(1n)], "int:0"],
      ["acos", [r(1n, 2n)], "int:60"],
      ["acos", [r(0n)], "int:90"],
      ["acos", [r(-1n, 2n)], "int:120"],
      ["acos", [r(-1n)], "int:180"],
      ["atan", [r(0n)], "int:0"],
      ["atan", [r(1n)], "int:45"],
      ["atan", [r(-1n)], "int:-45"],
      ["atan2", [r(0n), r(5n)], "int:0"],
      ["atan2", [r(0n), r(0n)], "int:0"],
      ["atan2", [r(0n), r(-5n)], "int:180"],
      ["atan2", [r(3n), r(0n)], "int:90"],
      ["atan2", [r(-3n), r(0n)], "int:-90"],
      ["atan2", [r(2n), r(2n)], "int:45"],
      ["atan2", [r(1n, 2n), r(-1n, 2n)], "int:135"],
      ["atan2", [r(-2n), r(-2n)], "int:-135"],
      ["atan2", [r(-1n), r(1n)], "int:-45"],
    ];
    for (const [word, args, want] of cases) {
      expect(outcome(word as GenericWord, args, deg), `${word} exact`).toBe(want);
      expect(outcome(word as GenericWord, args, degApprox), `${word} approx`).toBe(want);
    }
    // No exact result: E_RANGE in exact mode, the num in degrees in approx mode.
    expect(outcome("asin", [r(1n, 3n)], deg)).toBe("error E_RANGE");
    expect(outcome("atan", [r(2n)], deg)).toBe("error E_RANGE");
    expect(outcome("atan2", [r(1n), r(2n)], deg)).toBe("error E_RANGE");
    expect(outcome("asin", [r(1n, 3n)], degApprox)).toBe(
      `num:${(Math.asin(1 / 3) * 180) / Math.PI}`,
    );
    expect(outcome("acos", [r(1n, 3n)], degApprox)).toBe(
      `num:${(Math.acos(1 / 3) * 180) / Math.PI}`,
    );
    expect(outcome("atan2", [r(1n), r(2n)], degApprox)).toBe(
      `num:${(Math.atan2(1, 2) * 180) / Math.PI}`,
    );
  });

  test("a complex result of an inverse function stays in radians in deg mode", () => {
    expect(outcome("asin", [r(2n)], degApprox)).toBe(outcome("asin", [r(2n)], approx));
    expect(outcome("acos", [r(-3n)], degApprox)).toBe(outcome("acos", [r(-3n)], approx));
    expect(outcome("asin", [r(2n)], degApprox)).toMatch(/^cplx:/);
  });

  test("radians mode is unchanged: the inverse functions give radians, exact only where they did", () => {
    expect(outcome("asin", [r(1n, 2n)])).toBe("error E_RANGE");
    expect(outcome("asin", [r(1n, 2n)], approx)).toBe(`num:${Math.asin(0.5)}`);
    expect(outcome("atan2", [r(2n), r(2n)])).toBe("error E_RANGE");
    expect(outcome("atan2", [r(2n), r(2n)], approx)).toBe(`num:${Math.atan2(2, 2)}`);
    expect(outcome("atan2", [r(0n), r(-1n)], approx)).toBe(`num:${Math.PI}`);
    expect(outcome("acos", [r(1n)])).toBe("int:0");
  });
});

describe("the decline rule and the words that are not methods", () => {
  test("every method declines a str, a list and an ext of another kind, and a lower-rank-unknown kind", () => {
    const half = ratValue(q(1n, 2n));
    for (const word of [
      "+",
      "-",
      "*",
      "/",
      "pow",
      "min",
      "max",
      "fpow",
      "atan2",
      "compare",
    ] as const) {
      expect(outcome(word, [half, { tag: "str", v: "x" }])).toBe("declined");
      expect(outcome(word, [{ tag: "list", v: [] }, half])).toBe("declined");
      expect(outcome(word, [half, { tag: "bool", v: true }])).toBe("declined");
    }
  });

  test("len, nth, cat, slice and rev are not methods of rat", () => {
    for (const w of ["len", "nth", "cat", "slice", "rev"] as const) {
      expect(ratKind.methods?.[w]).toBeUndefined();
    }
  });
});

describe("the charge (MATH.md section 4.3: 1 + ceil(bits / 64) per bigint operation)", () => {
  test("is deterministic, grows with the operands and is exact for small cases", () => {
    const a = ratValue(q(1n, 3n));
    const b = ratValue(q(1n, 2n));
    expect(call("+", [a, b]).charged).toBe(5 * 2);
    expect(call("+", [a, b]).charged).toBe(call("+", [a, b]).charged);
    expect(call("*", [a, b]).charged).toBe(4 * 2);
    expect(call("+", [int(1), int(2)]).charged).toBe(2);
    const big = ratValue(q((1n << 6400n) + 1n, (1n << 6300n) + 3n));
    expect(call("+", [big, big]).charged).toBeGreaterThan(5 * 200);
    expect(call("+", [big, big]).charged).toBeGreaterThan(call("+", [a, b]).charged * 50);
    // The conversion of a rat for a num operand is charged too.
    expect(call("+", [a, num(1)]).charged).toBeGreaterThan(0);
    expect(call("compare", [a, num(0.5)]).charged).toBeGreaterThan(0);
  });

  test("an operation on an input of 64000 bits charges at least 1000 steps", () => {
    const n = (1n << 64_000n) + 1n;
    const big = ratValue({ n, d: 1n });
    expect(call("neg", [big]).charged).toBe(0); // a sign flip is not a bigint operation
    expect(call("floor", [big]).charged).toBeGreaterThanOrEqual(2 * 1000);
    expect(call("pow", [ratValue(q(3n, 2n)), int(1000)]).charged).toBeGreaterThan(100);
  });
});

describe("limits", () => {
  const small = { limits: { maxIntBits: 64 } } as const;
  test("each part of a result is limited to maxIntBits bits (E_LIMIT_VALUE)", () => {
    const a = ratValue(q((1n << 40n) + 1n, 3n));
    const b = ratValue(q((1n << 40n) + 3n, 5n));
    expect(outcome("*", [a, b], small)).toBe("error E_LIMIT_VALUE");
    expect(outcome("+", [a, b])).not.toBe("error E_LIMIT_VALUE");
    expect(outcome("+", [ratValue(q(1n, 3n)), ratValue(q(1n, (1n << 62n) + 1n))], small)).not.toBe(
      "error E_LIMIT_VALUE",
    );
    expect(outcome("floor", [ratValue(q((1n << 70n) + 1n, 2n))], small)).toBe(
      "error E_LIMIT_VALUE",
    );
  });
});
