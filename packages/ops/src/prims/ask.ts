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
 * The primitives of the vocabulary `ask` (vocab/ask.fth): a program that asks for values while it runs.
 */
import { ForgeError, definePrimitive, nullValue } from "@forge/lang";
import type { PrimitiveContext, PrimitiveDef, Value } from "@forge/lang";
import { MAX_ASK_CHARS, acceptAnswer, parseAsk } from "../ask-fields.js";
import type { AskedParam } from "../types.js";
import { askHostFor, giveAnswer, givenAnswer } from "../ask-host.js";

const refuse = (message: string, reason: string): ForgeError =>
  new ForgeError({ code: "E_PARAM_INVALID", message, detail: { reason } });

const namesOf = (fields: readonly AskedParam[]): string => fields.map((f) => f.name).join(", ");

export const primitives: readonly PrimitiveDef[] = [
  definePrimitive(
    "ask",
    "_ask",
    "( fields:str -- list )",
    (text: string, ctx: PrimitiveContext): readonly Value[] | Promise<readonly Value[]> => {
      const { heading, fields } = parseAsk(text);
      const known = new Map<string, Value>();
      for (const f of fields) {
        const value = givenAnswer(ctx.signal, f.name);
        if (value !== undefined) known.set(f.name, acceptAnswer(f, value, ctx.limits));
      }
      const host = askHostFor(ctx.signal);
      if (host === undefined) {
        // a step leaves out what was left blank
        for (const f of fields)
          if (f.optional === true && !known.has(f.name)) known.set(f.name, nullValue());
      }
      const open = fields.filter((f) => !known.has(f.name));
      const all = (): Value[] => fields.map((f) => known.get(f.name) as Value);
      if (open.length === 0) return all();
      if (host === undefined) {
        throw refuse(
          `this program asks for ${namesOf(open)}, and nobody can answer here. A step of a pipeline has fields for what ` +
            "its word asks when the text of ask is written out in the word, not worked out by it",
          "no-answer",
        );
      }
      return host.ask({ heading, fields: open }).then((values) => {
        open.forEach((f, i) => known.set(f.name, values[i] as Value));
        return all();
      });
    },
    {
      doc: "The answers of ask:ask as a list (private helper).",
      category: "Programs",
      effects: ["+async"],
      waits: true,
    },
  ),
  definePrimitive(
    "ask",
    "message",
    "( text:str -- )",
    (text: string, ctx: PrimitiveContext): void | Promise<void> => {
      // A pipeline has nobody to read it, so it goes on.
      const heading = text.slice(0, MAX_ASK_CHARS);
      return askHostFor(ctx.signal)
        ?.ask({ heading, fields: [] })
        .then(() => undefined);
    },
    {
      doc: 'Show a message and wait until it has been read: "Check the units" message. In a pipeline it does nothing.',
      category: "Programs",
      effects: ["+async"],
      waits: true,
    },
  ),
  definePrimitive(
    "ask",
    "as",
    "( value:any name:str -- )",
    (value: Value, name: string, ctx: PrimitiveContext): void => {
      if (!giveAnswer(ctx.signal, name, value)) {
        throw refuse("an answer cannot be given here", "no-answer");
      }
    },
    {
      doc: 'Answer beforehand what a program asks for, for the rest of this run: 20.0 "bill" ask:as tip. A pipeline step does this with its fields.',
      category: "Programs",
    },
  ),
];
