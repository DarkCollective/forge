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

/**
 * The primitives of the vocabulary `fl` (vocab/fl.fth): code of the user's as a step.
 */
import { ForgeError, definePrimitive, int, num, read } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { codeHostFor } from "../code-host.js";

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "fl",
    "_quot",
    "( code:str -- quot )",
    (code: string, ctx: PrimitiveContext): Promise<unknown> => {
      const host = codeHostFor(ctx.signal);
      if (host === undefined) {
        throw new ForgeError({
          code: "E_PARAM_INVALID",
          message: "code cannot be run here",
          detail: { reason: "no-code-host" },
        });
      }
      ctx.charge(Math.ceil(code.length / 8));
      return host.quotation(code).then((q) => (q as Value & { tag: "quot" }).v);
    },
    {
      doc: "The code as a quotation (private helper of fl:run).",
      category: "Programs",
      effects: ["+async"],
      // what the code calls is only known when it runs: it can reach the regex engine
      hardKill: true,
    },
  ),
  definePrimitive(
    "fl",
    "_number",
    "( text:str -- any )",
    (text: string): Value => {
      let found: Value | undefined;
      try {
        const [token, end] = read(text.trim());
        if (end?.kind === "eof") {
          if (token?.kind === "int") found = int(token.value);
          else if (token?.kind === "float") found = num(token.value);
        }
      } catch {
        // not a number either
      }
      if (found !== undefined) return found;
      throw new ForgeError({
        code: "E_COERCE",
        message: `the data is not one number: ${JSON.stringify([...text].slice(0, 40).join(""))}`,
        detail: { to: "number" },
      });
    },
    {
      doc: "A number as it is written at the prompt: 5 is a whole number, 5.0 a decimal (private helper of fl:run).",
      category: "Programs",
    },
  ),
  definePrimitive(
    "fl",
    "_one",
    "( left:int -- )",
    (left: number | bigint): void => {
      if (Number(left) === 1) return;
      throw new ForgeError({
        code: "E_RANGE",
        message:
          Number(left) === 0
            ? "the code left no value, and a step passes one on"
            : `the code left ${left} values, and a step passes one on: drop the others or combine them`,
        detail: { values: Number(left) },
      });
    },
    { doc: "Refuse anything but one value (private helper of fl:run).", category: "Programs" },
  ),
];
