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
 * The principal-branch elementary functions of a complex number on doubles (MATH.md sections 6.1 and 14 MD8). The
 * conventions are ISO C99 Annex G and Kahan's "Branch cuts for complex elementary functions": a function is
 * continuous on its cut with the quadrant that the sign of the zero part names (`+0` above or to the right, `-0` below
 * or to the left), and every function is computed so that the sign of a zero part is carried through, because
 * `Math.atan2`, `Math.sqrt` and the sign rules here all see it. The caller reads an exact zero as `+0` (the table in
 * `README.md` says so).
 *
 * A function here returns the pair even when it is not finite; the caller (`value.ts`) refuses a non-finite part with
 * `E_RANGE`. A pole (`ln 0`, `atan(i)`) is reported by the caller before the call, by `isPole`.
 */

/** A complex number as two doubles. */
export interface C {
  readonly re: number;
  readonly im: number;
}

const c = (re: number, im: number): C => ({ re, im });

/** `x` with the sign of `s`, a zero `s` counting by its own sign (`-0` is negative). */
export const copysign = (x: number, s: number): number => {
  const neg = s < 0 || Object.is(s, -0);
  const a = Math.abs(x);
  return neg ? -a : a;
};

export const mul = (a: C, b: C): C => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const add = (a: C, b: C): C => c(a.re + b.re, a.im + b.im);

/** Division by Smith's method, which does not overflow in the intermediate products. */
export function div(a: C, b: C): C {
  if (Math.abs(b.re) >= Math.abs(b.im)) {
    const r = b.im / b.re;
    const den = b.re + b.im * r;
    return c((a.re + a.im * r) / den, (a.im - a.re * r) / den);
  }
  const r = b.re / b.im;
  const den = b.re * r + b.im;
  return c((a.re * r + a.im) / den, (a.im * r - a.re) / den);
}

export const modulus = (z: C): number => Math.hypot(z.re, z.im);

/** The principal square root: real part not negative; on the cut (the negative real axis) the sign of `im` picks the side. */
export function sqrt(z: C): C {
  const { re: x, im: y } = z;
  if (x === 0 && y === 0) return c(0, y);
  // Scale a very large operand down so that |x| + hypot does not overflow, and a very small one up.
  const m = Math.max(Math.abs(x), Math.abs(y));
  if (m > 1e300) {
    const r = sqrt(c(x / 4, y / 4));
    return c(r.re * 2, r.im * 2);
  }
  const t = Math.sqrt((Math.abs(x) + Math.hypot(x, y)) / 2);
  if (x >= 0) return c(t, y / (2 * t));
  return c(Math.abs(y) / (2 * t), copysign(t, y));
}

/** `exp`: entire. */
export function exp(z: C): C {
  const e = Math.exp(z.re);
  if (z.im === 0) return c(e, z.im); // keep the sign of a zero imaginary part, and avoid 0 * Infinity
  return c(e * Math.cos(z.im), e * Math.sin(z.im));
}

/** `ln |z|`, accurate near `|z| = 1` and safe from overflow of the square. */
function lnAbs(x: number, y: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const h = Math.hypot(x, y);
  if (h > 0.5 && h < 2) return 0.5 * Math.log1p((ax - 1) * (ax + 1) + ay * ay);
  const hi = Math.max(ax, ay);
  const lo = Math.min(ax, ay);
  const q = lo / hi;
  return Math.log(hi) + 0.5 * Math.log1p(q * q);
}

/** The natural logarithm, principal branch: `im` in (-pi, pi], the cut on the negative real axis. `z` must not be 0. */
export function ln(z: C): C {
  return c(lnAbs(z.re, z.im), Math.atan2(z.im, z.re));
}

/** The smallest positive normal double. */
const MIN_NORMAL = 2 ** -1022;

const isFiniteC = (z: C): boolean => Number.isFinite(z.re) && Number.isFinite(z.im);
const larger = (z: C): number => Math.max(Math.abs(z.re), Math.abs(z.im));

/** `z * 2^e`, in steps so that no factor overflows or underflows before the product does; the signs of zeros are kept. */
function scale(z: C, e: number): C {
  let { re, im } = z;
  let left = Math.max(-2200, Math.min(2200, e)); // past this the result is 0 or infinite whatever `z` is
  while (left !== 0) {
    const step = Math.max(-1000, Math.min(1000, left));
    re *= 2 ** step;
    im *= 2 ** step;
    left -= step;
  }
  return c(re, im);
}

/** `z` as a value of size about 1 and a binary exponent. */
function split(z: C): [C, number] {
  const m = larger(z);
  if (m === 0 || !Number.isFinite(m)) return [z, 0];
  const e = Math.floor(Math.log2(m));
  return [scale(z, -e), e];
}

/**
 * `powInt` with the binary exponents carried apart, for a power whose products leave the doubles. Scaling by a power of
 * two is exact, so the products round and sign their zeros as the plain ones do.
 */
function powIntScaled(z: C, k: number): C {
  let n = Math.abs(k);
  let [base, be] = split(z);
  let acc = c(1, 0);
  let ae = 0;
  while (n > 0) {
    if (n % 2 === 1) {
      const [v, e] = split(mul(acc, base));
      acc = v;
      ae += be + e;
    }
    n = Math.floor(n / 2);
    if (n > 0) {
      const [v, e] = split(mul(base, base));
      base = v;
      be = 2 * be + e;
    }
  }
  return k < 0 ? scale(div(c(1, 0), acc), -ae) : scale(acc, ae);
}

/** `z` to an integer-valued float power by repeated multiplication (exact where the products are). */
function powInt(z: C, k: number): C {
  let n = Math.abs(k);
  let base = z;
  let acc = c(1, 0);
  while (n > 0) {
    if (n % 2 === 1) acc = mul(acc, base);
    n = Math.floor(n / 2);
    if (n > 0) base = mul(base, base);
  }
  const r = k < 0 ? div(c(1, 0), acc) : acc;
  // A negative power also needs a product that the reciprocal can be taken of: a subnormal one has lost precision, and
  // dividing by one next to the largest double overflows inside the division.
  const m = larger(acc);
  const sound = isFiniteC(acc) && isFiniteC(r) && (k > 0 || (m >= MIN_NORMAL && m <= 2 ** 1021));
  return sound ? r : powIntScaled(z, k);
}

/**
 * `z` to the power `w`, principal branch: `exp(w ln z)`. A positive real `z` with a real `w` is `Math.pow`; any other integer-valued real `w` of
 * moderate size is repeated multiplication (no cut, and the usual exact results). `z` must
 * not be 0 (the caller handles 0).
 */
export function pow(z: C, w: C): C {
  if (z.im === 0 && w.im === 0 && z.re > 0) return c(Math.pow(z.re, w.re), 0);
  if (w.im === 0 && Number.isInteger(w.re) && Math.abs(w.re) <= 1 << 30) return powInt(z, w.re);
  return exp(mul(w, ln(z)));
}

export const sin = (z: C): C =>
  c(Math.sin(z.re) * Math.cosh(z.im), Math.cos(z.re) * Math.sinh(z.im));
export const cos = (z: C): C =>
  c(Math.cos(z.re) * Math.cosh(z.im), -(Math.sin(z.re) * Math.sinh(z.im)));
export const sinh = (z: C): C =>
  c(Math.sinh(z.re) * Math.cos(z.im), Math.cosh(z.re) * Math.sin(z.im));
export const cosh = (z: C): C =>
  c(Math.cosh(z.re) * Math.cos(z.im), Math.sinh(z.re) * Math.sin(z.im));

/** `tan(x + iy)` from `t = tan x` and `h = tanh y`, which stays finite for a large `y`. */
export function tan(z: C): C {
  const t = Math.tan(z.re);
  const h = Math.tanh(z.im);
  const den = 1 + t * t * h * h;
  return c((t * (1 - h * h)) / den, (h * (1 + t * t)) / den);
}

/** `tanh z = -i tan(iz)`. */
export function tanh(z: C): C {
  const r = tan(c(-z.im, z.re));
  return c(r.im, -r.re);
}

/**
 * `asin`, by Kahan's formula `atan2(x, Re(sqrt(1-z) sqrt(1+z))) + i asinh(Im(conj(sqrt(1-z)) sqrt(1+z)))`. The cuts are
 * the real axis outside [-1, 1]; the sign of a zero `im` picks the side because `sqrt` keeps it.
 */
export function asin(z: C): C {
  const p = sqrt(c(1 - z.re, -z.im));
  const q = sqrt(c(1 + z.re, z.im));
  return c(Math.atan2(z.re, p.re * q.re - p.im * q.im), Math.asinh(p.re * q.im - p.im * q.re));
}

/** `acos`, by Kahan's formula `2 atan2(Re sqrt(1-z), Re sqrt(1+z)) + i asinh(Im(conj(sqrt(1+z)) sqrt(1-z)))`. */
export function acos(z: C): C {
  const p = sqrt(c(1 - z.re, -z.im));
  const q = sqrt(c(1 + z.re, z.im));
  return c(2 * Math.atan2(p.re, q.re), Math.asinh(q.re * p.im - q.im * p.re));
}

/** Past this size of a part, `z^2` swamps 1: `atan z` is `+-pi/2 - 1/z` to the last bit. */
const ATAN_LARGE = 1e150;
/** Below this distance from `+-i`, its square is not a usable double. */
const ATAN_NEAR = 1e-100;

/** `Im atan(x + iy)` for `y >= 0`: `(1/4) ln(1 + 4y / (x^2 + (y-1)^2))`, a logarithm of a number not below 1. */
function atanImag(x: number, y: number): number {
  const h = Math.hypot(x, y - 1); // the distance from i, without overflow or underflow of the squares
  if (h < ATAN_NEAR) return 0.25 * (Math.log(4 * y) - 2 * Math.log(h));
  return 0.25 * Math.log1p((4 * (y / h)) / h);
}

/**
 * `atan`: `atan2(2x, (1-y)(1+y) - x^2) / 2` and, since the imaginary part is odd in `y`, the logarithm for `|y|` with
 * the sign of `y` (for a negative `y` itself the argument of the logarithm would cancel near `-i`). The cuts are the
 * imaginary axis outside (-i, i); the sign of a zero `re` picks the side (`atan2(+-0, negative)` is `+-pi`), and the
 * sign of a zero `im` is kept. The poles are `+-i`.
 */
export function atan(z: C): C {
  const { re: x, im: y } = z;
  const ay = Math.abs(y);
  if (Math.abs(x) > ATAN_LARGE || ay > ATAN_LARGE) {
    const h = Math.hypot(x, y);
    return c(copysign(Math.PI / 2, x), y / h / h);
  }
  // (1 - |y|) is exact near the poles, so the difference of squares does not cancel there
  const re = 0.5 * Math.atan2(2 * x, (1 - ay) * (1 + ay) - x * x);
  return c(re, copysign(atanImag(x, ay), y));
}

/** Whether the function has a pole (or a logarithmic singularity) at `z`: `ln` and its relatives at 0, `atan` at `+-i`. */
export const isPole = (word: "ln" | "atan", z: C): boolean =>
  word === "ln" ? z.re === 0 && z.im === 0 : z.re === 0 && Math.abs(z.im) === 1;
