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
// What Try it builds for a help example (WP 6.13a): the one-step recipe, the input bytes and the encoding
// of the input tab. Pure (no DOM, no store), so the dialog and the guard test over every real example
// (try-it.guard.test.ts) use the very same function.
import type { Recipe } from "@forge/recipe";
import type { HelpExample } from "@forge/ops";
import { detectEol } from "../io/codec.js";
import type { EncodingName, EolName } from "../io/codec.js";
import { exampleInput, exampleSteps } from "./help-view.js";
import type { AroundFields } from "./help-view.js";

export type TryItPlan =
  | {
      readonly ok: true;
      readonly recipe: Recipe;
      readonly bytes: Uint8Array;
      readonly encoding: EncodingName;
      /** The line ending the input tab should show the bytes with (the one the text uses most). */
      readonly eol: EolName;
    }
  | { readonly ok: false; readonly message: string };

/** The recipe (the example's setup, the op with its parameters and lanes, then its finish) and the input of an example. */
export function planTryIt(
  qname: string,
  example: Pick<HelpExample, "params" | "input"> & AroundFields,
): TryItPlan {
  const input = exampleInput(example);
  if (!input.ok) return input;
  // Named input tabs of an example (`inputs`) are not created yet: refuse it rather than load a recipe that cannot run.
  if (example.inputs !== undefined && example.inputs.length > 0) {
    return {
      ok: false,
      message: "the example needs named input tabs, which Try it does not create",
    };
  }
  const recipe = { forge: 1, steps: exampleSteps(qname, example) } as unknown as Recipe;
  const text = input.encoding === "utf8" || input.encoding === "latin1";
  const eol = text ? detectEol(example.input.value) : "lf";
  return { ok: true, recipe, bytes: input.bytes, encoding: input.encoding, eol };
}
