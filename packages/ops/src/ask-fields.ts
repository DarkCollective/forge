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
 * The text that `ask:ask` takes (UI.md section 5.7): an optional heading, then the values to ask for, written as the
 * parameters of a word: `"Tip on a bill bill:num rate:num=15"`. The catalogue reads the same text to give the values of a
 * word a field on its pipeline step.
 */
import {
  ForgeError,
  coerce,
  getExtKind,
  markSecret,
  nullValue,
  parseHeader,
  validate,
} from "@forge/lang";
import type { Limits, StackSlot, Value } from "@forge/lang";
import { UI_PARAM_TYPES } from "./types.js";
import type { AskedParam } from "./types.js";

export const MAX_ASK_FIELDS = 16;
/** The longest heading, and the longest text of `ask:message`. */
export const MAX_ASK_CHARS = 4000;

export interface AskForm {
  readonly heading: string;
  readonly fields: readonly AskedParam[];
}

const FIELD = /(?:^|\s)(?=[a-z][a-z0-9-]*\??:[a-z])/;

/** The mark of a value that may be left blank, `litres?:num`. The first arm passes over quoted texts. */
const OPTIONAL = /"(?:[^"\\]|\\.)*"|((?:^|\s)([a-z][a-z0-9-]*))\?:/g;

/**
 * A text default without its quotes, `name:str=Ann`: quotes would have to be escaped, as the whole stands in a string. The
 * first arm passes over the quoted ones.
 */
const BARE_DEFAULT =
  /"(?:[^"\\]|\\.)*"|((?:^|\s)[a-z][a-z0-9-]*:(?:str|bytes|regex|charset|(?:ext|toggle|key)(?:\{[^}]*\})?)(?:\[\S*?\])?=)([^\s"]\S*)/g;

const quoted = (fields: string): string =>
  fields.replace(BARE_DEFAULT, (all: string, field?: string, bare?: string) =>
    field === undefined || bare === undefined ? all : field + JSON.stringify(bare),
  );

const refuse = (message: string, detail: Record<string, string | number> = {}): ForgeError =>
  new ForgeError({ code: "E_PARAM_INVALID", message, detail: { reason: "bad-fields", ...detail } });

/** Reads the text of an `ask`; throws `E_PARAM_INVALID` with what is wrong with it. */
export function parseAsk(text: string): AskForm {
  const at = FIELD.exec(text);
  if (at === null) {
    throw refuse('ask needs the values to ask for, each a name and a type: "bill:num rate:num=15"');
  }
  const heading = text.slice(0, at.index).trim();
  if (heading.length > MAX_ASK_CHARS) throw refuse("the heading of this ask is too long");
  const optional = new Set<string>();
  const fieldsText = text
    .slice(at.index)
    .replace(OPTIONAL, (all, before?: string, name?: string) => {
      if (before === undefined || name === undefined) return all;
      optional.add(name);
      return `${before}:`;
    });
  let slots: readonly StackSlot[];
  try {
    // The first input of a header may not have a default, so an unused one stands before them.
    const header = parseHeader(
      `any ${quoted(fieldsText.trim())} --`,
      { offset: 0, line: 1, col: 1 },
      "lenient",
    );
    slots = header.inputs.slice(1);
  } catch (e) {
    throw refuse(`ask cannot read its values: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (slots.length > MAX_ASK_FIELDS) {
    throw refuse(`one ask can have ${MAX_ASK_FIELDS} values, not ${slots.length}`);
  }
  const fields = slots.map((slot, i): AskedParam => {
    const { name, type } = slot;
    if (name === null || type === "any") {
      throw refuse("each value of an ask needs a name and a type, as in bill:num");
    }
    if (!UI_PARAM_TYPES.includes(type)) {
      throw refuse(`ask cannot ask for a ${type} (${name})`, { param: name });
    }
    if (type === "ext" && getExtKind(slot.kind ?? "")?.fromText === undefined) {
      throw refuse(
        `ask cannot ask for a value of the kind '${slot.kind}' (${name}): its pack may be off`,
        {
          param: name,
        },
      );
    }
    const blank = optional.has(name);
    if (blank && type === "bool")
      throw refuse(`${name} is yes or no and cannot be left blank`, { param: name });
    if (blank && slot.default !== undefined) {
      throw refuse(
        `${name} has a default, so it cannot be left blank as well: take away the ? or the default`,
        {
          param: name,
        },
      );
    }
    return {
      ...slot,
      name,
      index: i + 1,
      required: slot.default === undefined && !blank,
      asked: true,
      ...(blank ? { optional: true } : {}),
    };
  });
  return { heading, fields };
}

/** The value for a field, converted and checked as the parameter of a word is; throws what is wrong with it. */
export function acceptAnswer(field: AskedParam, value: Value, limits: Readonly<Limits>): Value {
  if (field.optional === true) {
    const blank =
      value.tag === "str" ? value.v.trim() === "" : value.tag === "ext" && value.kind === "null";
    if (blank) return nullValue();
  }
  const accepted = coerce(value, field.type, field.name, field.kind);
  validate(accepted, field, limits);
  return field.type === "key" ? markSecret(accepted) : accepted;
}

/** Whether two words ask for the same thing under one name. */
export function sameField(a: AskedParam, b: AskedParam): boolean {
  const bare = (f: AskedParam): string => JSON.stringify({ ...f, index: 0 });
  return bare(a) === bare(b);
}
