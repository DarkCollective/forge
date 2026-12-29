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
 * Two toy kinds for testing the tower machinery itself (the decline rule, the table runner) before the real kinds exist:
 * `tw-low` (rank 10) and `tw-high` (rank 20), each a number that adds and multiplies by the decline rule of MATH.md
 * section 5.3. `tw-none` has no rank. Their names cannot clash with a pack kind. Later work packages use the real kinds.
 */
import { ext, extText, getExtKind, int, registerExtKind } from "@forge/lang";
import type { ExtKind, Value } from "@forge/lang";
import { declineAbove } from "@forge/packs/kernel";

const text = (p: unknown, max: number): string => String(p).slice(0, max);
const base = {
  equals: (a: unknown, b: unknown) => a === b,
  sizeOf: () => 16,
  toText: text,
};

/** The numeric payload of a toy operand: its own payload, or the integer it lifts. */
const lift = (v: Value): number => (v.tag === "ext" ? Number(v.v) : Number(v.v));

function arithmetic(kind: string, rank: number): ExtKind<number>["methods"] {
  const op =
    (f: (x: number, y: number) => number) =>
    (args: readonly Value[]): Value | undefined => {
      if (declineAbove(rank, args)) return undefined;
      const [a, b] = args as [Value, Value];
      return ext(kind, f(lift(a), lift(b)));
    };
  return { "+": op((x, y) => x + y), "*": op((x, y) => x * y) };
}

export const twLow: ExtKind<number> = {
  ...base,
  kind: "tw-low",
  rank: 10,
  methods: arithmetic("tw-low", 10),
};
export const twHigh: ExtKind<number> = {
  ...base,
  kind: "tw-high",
  rank: 20,
  methods: arithmetic("tw-high", 20),
};
export const twNone: ExtKind<number> = { ...base, kind: "tw-none" };

/** Registers the three toy kinds (idempotent). */
export function registerToyKinds(): void {
  for (const k of [twLow, twHigh, twNone]) {
    if (getExtKind(k.kind) === undefined) registerExtKind(k);
  }
}

export const low = (n: number): Value => ext("tw-low", n);
export const high = (n: number): Value => ext("tw-high", n);
export const none = (n: number): Value => ext("tw-none", n);
export { int, extText };
