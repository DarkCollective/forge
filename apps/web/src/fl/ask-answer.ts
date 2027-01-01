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
// What a person typed into the form of `ask` (UI.md section 5.7), read in the console worker: each text becomes the value
// that the field declares, by the same reading as a setting of an operation (params/convert.ts).
import {
  hasLoneSurrogate,
  isForgeError,
  normaliseInt,
  nullValue,
  type Limits,
  type Value,
} from "@forge/lang";
import { acceptAnswer, type AskForm } from "@forge/ops";
import { decodeEncoded, type Encoded } from "@forge/recipe";
import { defaultEncoding, parseIntText, parseNumberText } from "../params/convert.js";
import type { AskAnswers } from "./protocol.js";

type Field = AskForm["fields"][number];

function toValue(field: Field, text: string, enc: string | undefined): Value {
  const numeric = field.type === "int" || field.type === "num" || field.type === "number";
  if (numeric && text.trim() === "") throw new Error("fill this in");
  const whole = parseIntText(text);
  switch (field.type) {
    case "int":
      if (whole === undefined) throw new Error("write a whole number");
      return { tag: "int", v: normaliseInt(BigInt(whole)) };
    case "number":
      if (whole !== undefined) return { tag: "int", v: normaliseInt(BigInt(whole)) };
    // falls through
    case "num": {
      const n = parseNumberText(text);
      if (n === undefined) throw new Error("write a number");
      return { tag: "num", v: n };
    }
    case "bool":
      return { tag: "bool", v: text === "true" };
    case "bytes":
    case "toggle":
    case "key": {
      const as = field.type === "bytes" ? "hex" : (enc ?? defaultEncoding(field));
      try {
        return { tag: "bytes", v: decodeEncoded({ value: text, enc: as } as Encoded) };
      } catch {
        throw new Error(`this is not ${as}`);
      }
    }
    case "ext":
      if (text.trim() === "") throw new Error("fill this in");
      return { tag: "str", v: text };
    default:
      if (hasLoneSurrogate(text)) throw new Error("this text has a broken character");
      return { tag: "str", v: text };
  }
}

/** The values of the fields, in order, or what is wrong with each that cannot be read. */
export function readAnswers(
  fields: readonly Field[],
  answers: AskAnswers,
  limits: Readonly<Limits>,
): { readonly values: readonly Value[] } | { readonly problems: Readonly<Record<string, string>> } {
  const problems: Record<string, string> = {};
  const values = fields.map((field): Value | null => {
    const { text = "", enc } = answers[field.name] ?? {};
    if (field.optional === true && text.trim() === "") return nullValue();
    try {
      return acceptAnswer(field, toValue(field, text, enc), limits);
    } catch (e) {
      const message = isForgeError(e) || e instanceof Error ? e.message : String(e);
      problems[field.name] = message.replace(`parameter ${field.name}: `, "");
      return null;
    }
  });
  return Object.keys(problems).length > 0 ? { problems } : { values: values as Value[] };
}
