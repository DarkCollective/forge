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
 * Completion of unit names inside the open bracket of a quantity (UI-TOOLKIT.md section 3.4). Pure; no kernel.
 */
import { UNITS } from "./units.js";

export interface Completion {
  readonly label: string;
  readonly insert: string;
  readonly detail: string;
  /** The UTF-16 offsets of the text the completion replaces. */
  readonly from: number;
  readonly to: number;
}

const PART = /^[\p{L}0-9_]*/u;
const TAIL = /[\p{L}0-9_]*$/u;

/** The units that match the name typed at `caret`, or all of them when none is typed. Nothing outside `[ ]`. */
export function completeUnit(text: string, caret: number): readonly Completion[] {
  const before = text.slice(0, caret);
  if (before.lastIndexOf("[") <= before.lastIndexOf("]")) return [];
  const typed = (TAIL.exec(before) as RegExpExecArray)[0];
  // Digits here are an exponent, not the start of a name.
  if (/^[0-9]/.test(typed)) return [];
  const from = caret - typed.length;
  const to = caret + (PART.exec(text.slice(caret)) as RegExpExecArray)[0].length;
  const low = typed.toLowerCase();
  // Symbols are case sensitive (m and M differ): the same case first, then any case, then the name.
  const rank = ([symbol, name]: (typeof UNITS)[number]): number =>
    symbol.startsWith(typed)
      ? 0
      : symbol.toLowerCase().startsWith(low)
        ? 1
        : name.toLowerCase().startsWith(low)
          ? 2
          : 3;
  return UNITS.map((u) => [rank(u), u] as const)
    .filter(([r]) => r < 3)
    .sort((a, b) => a[0] - b[0])
    .map(([, [symbol, name]]) => ({ label: symbol, insert: symbol, detail: name, from, to }));
}
