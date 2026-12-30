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
 * calc primitives: the private word under `vocab/calc.fth` that writes the numbers of a text in another style. The scan is
 * one pass over the text (`kernel/numformat.ts`), so its charge is one step for each character.
 */
import { ForgeError, definePrimitive } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef } from "@forge/lang";
import { MAX_NUMBER_DIGITS, NUMBER_STYLES, formatNumbers } from "../kernel/numformat.js";

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "calc",
    "_format",
    "( text:str style:str digits:int every:bool -- str )",
    (text: string, name: string, digits: number, every: boolean, ctx: PrimitiveContext) => {
      const style = NUMBER_STYLES.find((s) => s === name);
      if (style === undefined || digits < 0 || digits > MAX_NUMBER_DIGITS) {
        throw new ForgeError({
          code: "E_RANGE",
          message: `calc:_format: a known style and 0 to ${MAX_NUMBER_DIGITS} digits`,
          detail: { word: "calc:_format", style: name, digits },
        });
      }
      ctx.charge(text.length);
      return formatNumbers(text, { style, digits }, { every });
    },
    { doc: "Private. The numbers of a text written in a style with so many digits." },
  ),
];
