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
 * The options of the math pack (MATH.md section 4.4) as the kernel reads them. The manifest declares the options and
 * their defaults; a pack's code cannot import its manifest (it sits outside `src`), so the defaults are repeated here and
 * a test keeps the two equal. `ctx.option` returns `undefined` for an option the pipeline leaves at its default, and a
 * value the validator has already checked; a value of the wrong type is treated as unset rather than trusted.
 */
import type { PrimitiveContext } from "@forge/lang";

/** `exact`: a function of an exact operand with no exact result is `E_RANGE`; `approx`: it returns a `num`. */
export type MathMode = "exact" | "approx";
/** The unit of a plain-number argument to a trigonometric function of a math kind. */
export type MathAngle = "rad" | "deg" | "grad";

export interface MathOptions {
  readonly mode: MathMode;
  readonly angle: MathAngle;
  /** Whether a function of a real operand may return a `cplx` (for example `sqrt` of a negative `rat`). */
  readonly complex: boolean;
}

/** The defaults of the manifest's `options`; a default never changes after release (MATH.md section 4.4). */
export const MATH_OPTION_DEFAULTS: MathOptions = Object.freeze({
  mode: "exact",
  angle: "rad",
  complex: true,
});

/** The option keys, as the manifest declares them. */
export const MATH_OPTION_KEYS = Object.freeze({
  mode: "math.mode",
  angle: "math.angle",
  complex: "math.complex",
} as const);

function choice<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === "string" && (allowed as readonly string[]).includes(raw)
    ? (raw as T)
    : fallback;
}

/** Reads the three options through `ctx.option`, each falling back to its default. */
export function readMathOptions(ctx: Pick<PrimitiveContext, "option">): MathOptions {
  const complex = ctx.option(MATH_OPTION_KEYS.complex);
  return {
    mode: choice(ctx.option(MATH_OPTION_KEYS.mode), ["exact", "approx"], MATH_OPTION_DEFAULTS.mode),
    angle: choice(
      ctx.option(MATH_OPTION_KEYS.angle),
      ["rad", "deg", "grad"],
      MATH_OPTION_DEFAULTS.angle,
    ),
    complex: typeof complex === "boolean" ? complex : MATH_OPTION_DEFAULTS.complex,
  };
}
