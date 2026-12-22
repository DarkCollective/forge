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
 * The limits of the `unitlib` kind (MATH.md section 10: a 64 KiB text, 64 sections and 4096 entries for a library) and
 * of what it can hold. Every cap is a named constant here and is tested at its edge in `kind.test.ts`. A cap that is
 * passed is `E_LIMIT_VALUE` with `detail { limit, value, what }`, never a hang: every loop in the parser and the
 * resolver is bounded by one of these.
 */

/** The most code units in the text of a library, and in a unit expression passed to a word. */
export const MAX_TEXT = 65_536;
/** The most section headers (`[unit]` may stand more than once). */
export const MAX_SECTIONS = 64;
/** The most entries in a library, over all three sections. */
export const MAX_ENTRIES = 4_096;
/** The most code points in a symbol (a unit, a prefix, a constant). */
export const MAX_SYMBOL = 32;
/** The most digits in the mantissa of a number, and in each part of a fraction `n/d`. */
export const MAX_DIGITS = 64;
/** The most magnitude of a decimal exponent, `1e30` (quetta) and `1e-30` (quecto) are well inside it. */
export const MAX_EXP10 = 64;
/** The most magnitude of an exponent after `^` in a unit expression, and of the sum of the exponents of one symbol. */
export const MAX_EXPONENT = 16;
/** The most different symbols in one unit expression (the unit record of `qty`, MATH.md section 5.6). */
export const MAX_TERMS = 16;
/** The deepest nesting of parentheses in a unit expression. */
export const MAX_DEPTH = 8;
/** The most bits in the numerator, and in the denominator, of a resolved factor. */
export const MAX_FACTOR_BITS = 4_096;
/** The most magnitude of a resolved dimension exponent, and of the power of pi in a resolved factor. */
export const MAX_DIM_EXPONENT = 127;
/** The most code units in one line (an entry); a longer line is refused before it is read. */
export const MAX_LINE = 1_024;
