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
 * The angle unit of `math.angle` (MATH.md sections 4.4 and 6.1), in one place. The option governs the real angles a
 * math function reads (`sin`, `cos`, `tan`, `cplx:polar`) and the real angles it returns (`asin`, `acos`, `atan`,
 * `atan2`, `math:arg`). A complex result is always in radians.
 *
 *  - Reading: `angleToRadians` and `radiansOf`, an angle in degrees or gradians reduced modulo a turn first.
 *  - Returning: `toUnit` converts radians to the unit of the option (`r * 180 / pi`, computed once), and the `*Degrees`
 *    functions give the exact result, as a whole number of degrees, where the operand is one of the exactly known
 *    values; `undefined` means there is none. `fromDegrees` writes it in the unit of the option.
 */
import type { PrimitiveContext, Value } from "@forge/lang";
import type { Fraction } from "../../kernel/bigint.js";
import type { MathOptions } from "../../kernel/options.js";
import { fractionValue, toNum } from "./value.js";

type Angle = MathOptions["angle"];

/** Half a turn in an angle unit that counts one: 180 degrees or 200 gradians. */
export const HALF_TURN = Object.freeze({ deg: 180, grad: 200 });
type Counted = keyof typeof HALF_TURN;

/** What an angle is called in a message. */
export const ANGLE_NAMES = Object.freeze({ deg: "degrees", grad: "gradians" });

/** The radians of an angle `f` in degrees or gradians, reduced exactly modulo a turn first so a large angle keeps its precision. */
export function angleToRadians(f: Fraction, angle: Counted, ctx: PrimitiveContext): number {
  const half = HALF_TURN[angle];
  const period = BigInt(2 * half) * f.d;
  const r = ((f.n % period) + period) % period;
  return (toNum({ n: r, d: f.d }, ctx) * Math.PI) / half;
}

/** The radians of the double `theta` in the unit `angle`, an angle in degrees or gradians reduced modulo a turn first. */
export function radiansOf(theta: number, angle: Angle): number {
  if (angle === "rad") return theta;
  const half = HALF_TURN[angle];
  return ((theta % (2 * half)) * Math.PI) / half;
}

/** A real angle `r` in radians, in the unit `angle`: degrees are `r * 180 / pi`. */
export function toUnit(r: number, angle: Angle): number {
  return angle === "rad" ? r : (r * HALF_TURN[angle]) / Math.PI;
}

/** An angle in degrees or gradians as the fraction of degrees that it is: 9/10 of a degree is a gradian. */
export function inDegrees(f: Fraction, angle: Counted): Fraction {
  return angle === "deg" ? f : lowest(9n * f.n, 10n * f.d);
}

/** A whole number of degrees in the unit `angle`: 30 degrees are 100/3 gradians. */
export function fromDegrees(k: bigint, angle: Counted, ctx: PrimitiveContext): Value {
  return fractionValue(angle === "deg" ? { n: k, d: 1n } : lowest(10n * k, 9n), ctx);
}

function lowest(n: bigint, d: bigint): Fraction {
  let [a, b] = [abs(n), d];
  while (b !== 0n) [a, b] = [b, a % b];
  return { n: n / a, d: d / a };
}

const abs = (n: bigint): bigint => (n < 0n ? -n : n);

/** `asin f` in degrees when `f` is 0, +-1/2 or +-1. */
export function asinDegrees(f: Fraction): bigint | undefined {
  if (f.n === 0n) return 0n;
  const s = f.n < 0n ? -1n : 1n;
  if (abs(f.n) === 1n && f.d === 2n) return 30n * s;
  if (abs(f.n) === 1n && f.d === 1n) return 90n * s;
  return undefined;
}

/** `acos f` in degrees when `f` is 0, +-1/2 or +-1. */
export function acosDegrees(f: Fraction): bigint | undefined {
  const a = asinDegrees(f);
  return a === undefined ? undefined : 90n - a;
}

/** `atan f` in degrees when `f` is 0 or +-1. */
export function atanDegrees(f: Fraction): bigint | undefined {
  if (f.n === 0n) return 0n;
  if (abs(f.n) === 1n && f.d === 1n) return f.n < 0n ? -45n : 45n;
  return undefined;
}

/**
 * The argument of the point (`x`, `y`) in degrees, in (-180, 180], when it lies on an axis or a diagonal (the origin
 * is 0, as `atan2(0, 0)`); `undefined` elsewhere. The one place for `atan2`, `math:arg` of a fraction and of a
 * complex number of exact parts.
 */
export function pointDegrees(y: Fraction, x: Fraction): bigint | undefined {
  if (y.n === 0n) return x.n >= 0n ? 0n : 180n;
  if (x.n === 0n) return y.n > 0n ? 90n : -90n;
  if (abs(y.n) * x.d !== abs(x.n) * y.d) return undefined;
  const yp = y.n > 0n;
  const xp = x.n > 0n;
  return yp ? (xp ? 45n : 135n) : xp ? -45n : -135n;
}
