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
 * What the kernel packs (`math`, `qty`, `symbolic`) share, so that a pack need not import another pack's source: the
 * kind tower of the math kernel (MATH.md section 5.2) with its decline rule (section 5.3), gcd and fractions in lowest
 * terms (section 5.1), and the outer layer of a kind's text form. Not for a parser module: that imports nothing outside
 * its own directory (`parser-imports`).
 */
import { ForgeError, getExtKind } from "@forge/lang";
import type { ExtKind, Value } from "@forge/lang";
import type { ExtCheckAnswer } from "@forge/ops";

/**
 * The place of each kind in the tower (MATH.md section 5.2). `int` and `num` are below every kind. The ranks are
 * published in each kind's `ExtKind.rank`; the language never reads them. A library kind (`unitlib`, `symlib`) has no
 * rank: it is not a number, so every math method declines it.
 */
export const RANK = Object.freeze({
  dec: 5,
  rat: 10,
  cplx: 20,
  qty: 30,
  sym: 40,
  matrix: 50,
} as const);

/**
 * The decline rule of MATH.md section 5.3, as a predicate. Returns true when a method of a kind of rank `selfRank`
 * must decline (return `undefined`): some operand is an `ext` value of a kind whose rank is higher, or of a kind with
 * no rank (`table`, `relation`, `null`, `array`, an unregistered kind). A plain `int` or `num` operand, and an `ext`
 * of rank at most `selfRank`, never makes a method decline. Because the VM offers the operation to the first `ext`
 * operand's kind and then to the other's, the highest kind among the operands is the one that handles it.
 */
export function declineAbove(selfRank: number, args: readonly Value[]): boolean {
  for (const a of args) {
    if (a.tag !== "ext") continue;
    const r = getExtKind(a.kind)?.rank;
    if (r === undefined || r > selfRank) return true;
  }
  return false;
}

/** The greatest common divisor, always non-negative; `gcd(0, 0)` is 0. */
export function gcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/** The number of bits of `|x|`; 0 for 0. */
export function bitLength(x: bigint): number {
  const a = x < 0n ? -x : x;
  if (a === 0n) return 0;
  // Hex digits give four bits each and avoid a loop of shifts over a long number.
  const hex = a.toString(16);
  return (hex.length - 1) * 4 + (32 - Math.clz32(Number.parseInt(hex[0] as string, 16)));
}

/** A fraction in lowest terms: `d >= 1` and `gcd(n, d) = 1` (`0/1` for zero). */
export interface Fraction {
  readonly n: bigint;
  readonly d: bigint;
}

/** `n/d` in lowest terms with a positive denominator. A zero `d` is `E_DIV_ZERO`. */
export function normalise(n: bigint, d: bigint): Fraction {
  if (d === 0n) {
    throw new ForgeError({
      code: "E_DIV_ZERO",
      message: "the denominator of a fraction is zero",
      detail: { reason: "zero denominator" },
    });
  }
  if (n === 0n) return { n: 0n, d: 1n };
  const g = gcd(n, d);
  let nn = n / g;
  let dd = d / g;
  if (dd < 0n) {
    nn = -nn;
    dd = -dd;
  }
  return { n: nn, d: dd };
}

/**
 * The outer `fromText` of a kind ignores white space before and after the text, as the text ops' `_trim` does, so that a
 * typed parameter accepts what a `str` one did. Only `fromText` does: the literal tags, the cells of a matrix and the
 * parts of a number read with the strict parsers. `read` sees the span that `trimBounds` of the pack's parser gives, and
 * the offset of its error is counted from the start of the text as given.
 */
export function readOuter<T>(
  text: string,
  trimBounds: (text: string) => readonly [start: number, end: number],
  read: (trimmed: string) => T,
): T {
  const [start, end] = trimBounds(text);
  // Nothing but white space is refused as it stands.
  if (start === end) return read(text);
  try {
    return read(text.slice(start, end));
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    const offset = (e.detail as { offset?: unknown } | undefined)?.offset;
    if (start === 0 || typeof offset !== "number") throw e;
    throw new ForgeError({
      code: e.code,
      message: e.message,
      detail: { ...e.detail, offset: start + offset },
    });
  }
}

/** The kind's error as a sentence: a capital and a full stop. */
const sentence = (s: string): string =>
  `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.?!]$/.test(s) ? "" : "."}`;

/**
 * Tier 2 of the check of a parameter (UI-TOOLKIT.md section 3.5), in the bake Worker: the kind's own `fromText` reads the
 * text under the normal limits, and its error becomes the answer, with the offset it carries turned into a line and a
 * column by `positionOf` of the pack's parser. It never throws: anything but a refusal of the text is `unavailable`.
 */
export function checkText(
  kind: ExtKind<unknown>,
  text: string,
  positionOf: (text: string, offset: number) => { line: number; column: number },
): ExtCheckAnswer {
  try {
    if (kind.fromText === undefined) return { status: "unavailable", reason: "no-text-form" };
    kind.fromText(text);
    return { status: "ok" };
  } catch (e) {
    if (!(e instanceof ForgeError) || e.code === "E_INTERNAL") {
      return { status: "unavailable", reason: "error" };
    }
    const offset = (e.detail as { offset?: unknown } | undefined)?.offset;
    return {
      status: "invalid",
      message: sentence(e.message),
      ...(typeof offset === "number" ? positionOf(text, offset) : {}),
    };
  }
}
