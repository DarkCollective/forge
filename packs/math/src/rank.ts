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
 * The kind tower of the math kernel (MATH.md section 5.2) and the decline rule (section 5.3). The ranks are published
 * in each kind's `ExtKind.rank`; the language never reads them. `qty`, `sym` and `dec` are listed so that a method
 * can compare against a kind of a pack it does not import, but this pack registers only `rat`, `cplx` and `matrix`.
 */
import { getExtKind } from "@forge/lang";
import type { Value } from "@forge/lang";

/** The place of each kind in the tower (MATH.md section 5.2). `int` and `num` are below every kind. */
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
