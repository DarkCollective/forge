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
 * Completion for an `ext{sym}` parameter (MATH.md section 9; UI-TOOLKIT.md section 3.4), for the page: the functions and
 * constants while a name is typed, and unit names inside `[...`. The page does not import the kernel, so the lists are
 * written here; a test holds them against the real grammar and unit library.
 */

export interface Completion {
  readonly label: string;
  readonly insert: string;
  readonly detail?: string;
  /** The UTF-16 offsets of the text the completion replaces. */
  readonly from: number;
  readonly to: number;
}

export const FUNCTIONS: readonly (readonly [name: string, detail: string])[] = [
  ["sqrt", "square root"],
  ["abs", "absolute value"],
  ["exp", "e to the power"],
  ["ln", "natural logarithm"],
  ["log10", "logarithm to base 10"],
  ["sin", "sine"],
  ["cos", "cosine"],
  ["tan", "tangent"],
  ["asin", "inverse sine"],
  ["acos", "inverse cosine"],
  ["atan", "inverse tangent"],
  ["atan2", "angle of (y, x)"],
  ["sinh", "hyperbolic sine"],
  ["cosh", "hyperbolic cosine"],
  ["tanh", "hyperbolic tangent"],
  ["asinh", "inverse hyperbolic sine"],
  ["acosh", "inverse hyperbolic cosine"],
  ["atanh", "inverse hyperbolic tangent"],
  ["sec", "1/cos"],
  ["csc", "1/sin"],
  ["cot", "cos/sin"],
  ["sech", "1/cosh"],
  ["csch", "1/sinh"],
  ["coth", "cosh/sinh"],
  ["d", "derivative, not worked out"],
  ["int", "integral, not worked out"],
  ["sum", "sum, not worked out"],
];

export const CONSTANTS: readonly (readonly [name: string, detail: string])[] = [
  ["pi", "3.14159..."],
  ["e", "2.71828..."],
  ["i", "imaginary unit"],
];

/** Common units of the base library; any other unit of it can still be typed. */
export const UNITS: readonly string[] = (
  "m km cm mm um nm mi ft in yd g kg mg lb oz s ms us min h d Hz kHz MHz " +
  "N kN Pa kPa bar atm J kJ W kW A mA C V mV F uF Ohm H T K degC mol L mL rad deg"
).split(" ");

const WORD = /[\p{L}\p{N}_]*$/u;
const UNIT = /\p{L}*$/u;
/** How far back a name or a `[` is looked for: more than the longest name. */
const LOOK_BACK = 100;

/**
 * The completions at `caret`. With nothing typed there (an explicit request) everything is offered; one character is a
 * variable or a short unit, and offers nothing, so that Enter and Tab keep their meaning.
 */
export function completeSym(text: string, caret: number): readonly Completion[] {
  const before = text.slice(Math.max(0, caret - LOOK_BACK), caret);
  const inUnit = before.lastIndexOf("[") > before.lastIndexOf("]");
  const prefix = ((inUnit ? UNIT : WORD).exec(before) as RegExpExecArray)[0];
  if (prefix.length === 1 || /^\p{N}/u.test(prefix)) return [];
  const from = caret - prefix.length;
  const found: Completion[] = [];
  const add = (label: string, insert: string, detail: string): void => {
    // A name that is typed in full has nothing to add.
    if (label.startsWith(prefix) && insert !== prefix)
      found.push({ label, insert, detail, from, to: caret });
  };
  if (inUnit) {
    for (const u of UNITS) add(u, u, "unit");
  } else {
    const bracket = text[caret] === "(" ? "" : "(";
    for (const [name, detail] of FUNCTIONS) add(name, name + bracket, detail);
    for (const [name, detail] of CONSTANTS) add(name, name, detail);
  }
  return found;
}
