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
 * The primitives of the vocabulary `var` (vocab/var.fth). They ask the host of the run (src/variable-host.ts).
 */
import { ForgeError, definePrimitive } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { noSuchVariableDetail, noSuchVariableMessage, variableHostFor } from "../variable-host.js";
import type { VariableHost } from "../variable-host.js";

const missing = (name: string): ForgeError =>
  new ForgeError({
    code: "E_PARAM_INVALID",
    message: noSuchVariableMessage(name, []),
    detail: noSuchVariableDetail(name),
  });

/** Reading or writing a large value again and again counts as steps, as other work on it does. */
const charge = (ctx: PrimitiveContext, host: VariableHost, name: string): void =>
  ctx.charge(Math.ceil(host.size(name) / 64));

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "var",
    "sto",
    "( value:any name:str -- )",
    (value: Value, name: string, ctx: PrimitiveContext): void => {
      const host = variableHostFor(ctx.signal);
      if (host === undefined) {
        throw new ForgeError({
          code: "E_PARAM_INVALID",
          message: "nothing can be stored here: this run has no variables",
          detail: { reason: "no-variables" },
        });
      }
      host.store(name, value);
      charge(ctx, host, name);
    },
    {
      doc: 'Store a value as a variable of this browser, in place of the one it had: 5 "A" sto. A line or a pipeline that fails stores nothing.',
      category: "Variables",
    },
  ),
  definePrimitive(
    "var",
    "_rcl",
    "( name:str -- any )",
    (name: string, ctx: PrimitiveContext): Value => {
      const host = variableHostFor(ctx.signal);
      if (host === undefined) throw missing(name);
      const value = host.recall(name);
      charge(ctx, host, name);
      return value;
    },
    {
      doc: "The value of a variable (private helper of var:rcl and var:recall).",
      category: "Variables",
    },
  ),
  definePrimitive(
    "var",
    "purge",
    "( name:str -- )",
    (name: string, ctx: PrimitiveContext): void => {
      const host = variableHostFor(ctx.signal);
      if (host === undefined) throw missing(name);
      host.remove(name);
    },
    { doc: 'Delete a variable of this browser: "A" purge.', category: "Variables" },
  ),
  definePrimitive(
    "var",
    "vars",
    "( -- list )",
    (ctx: PrimitiveContext): readonly Value[] =>
      (variableHostFor(ctx.signal)?.names() ?? []).map((v): Value => ({ tag: "str", v })),
    { doc: "The names of the variables of this browser, in order.", category: "Variables" },
  ),
];
