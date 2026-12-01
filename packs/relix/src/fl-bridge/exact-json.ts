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
 * JSON whose numbers keep their digits (RELIX.md section 5). A STRUCT or ARRAY that crosses the bridge as JSON text has
 * numbers inside it, and `JSON.parse` would round every one beyond 2^53 or past a double's precision. Here a number is a
 * `RelixDecimal`, the plain decimal text of the number, and a writer puts that text back as a bare JSON number.
 *
 * An object is a `Map`, not a plain object: a STRUCT is an ordered map (RELIX.md section 5.1), and a plain object puts the
 * keys that look like integers first and treats `__proto__` as special. Keys differing only in case are different keys.
 */
import { plainDecimal } from "../interchange/decimal.js";

/**
 * A number of a nested value: its plain decimal text (no exponent, no trailing zeros, no `-0`). A class, so that a STRUCT
 * with the one key `decimal` is not taken for a number.
 */
export class RelixDecimal {
  constructor(readonly decimal: string) {}
}

/** A Relix value nested in a STRUCT or ARRAY, as JSON. A `number` is accepted on input and written as its shortest decimal. */
export type RelixJson =
  | null
  | boolean
  | string
  | number
  | RelixDecimal
  | readonly RelixJson[]
  | ReadonlyMap<string, RelixJson>;

export function isDecimal(v: unknown): v is RelixDecimal {
  return v instanceof RelixDecimal;
}

export function decimal(text: string): RelixDecimal {
  return new RelixDecimal(plainDecimal(text));
}

/** The plain decimal text of a nested number (`number`, or a `RelixDecimal`). */
export function decimalText(v: number | RelixDecimal): string {
  return typeof v === "number" ? plainDecimal(String(v)) : v.decimal;
}

const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

/** Parses JSON text with numbers as `RelixDecimal`. Throws a `SyntaxError` on text that is not JSON. */
export function parseRelixJson(text: string): RelixJson {
  let i = 0;
  const fail = (what: string): never => {
    throw new SyntaxError(`${what} at ${i}`);
  };
  const ws = (): void => {
    while (i < text.length && " \t\n\r".includes(text[i] as string)) i++;
  };
  const string = (): string => {
    // The caller saw the opening quote. JSON.parse reads the escapes, including lone surrogates.
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") i++;
      i++;
    }
    if (i >= text.length) fail("unterminated string");
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const value = (depth: number): RelixJson => {
    if (depth > 512) fail("nesting too deep");
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const o = new Map<string, RelixJson>();
      ws();
      if (text[i] === "}") {
        i++;
        return o;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key");
        const k = string();
        ws();
        if (text[i] !== ":") fail("expected ':'");
        i++;
        o.set(k, value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return o;
        }
        fail("expected ',' or '}'");
      }
    }
    if (c === "[") {
      i++;
      const a: RelixJson[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return a;
      }
      for (;;) {
        a.push(value(depth + 1));
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return a;
        }
        fail("expected ',' or ']'");
      }
    }
    if (c === '"') return string();
    if (text.startsWith("true", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("false", i)) {
      i += 5;
      return false;
    }
    if (text.startsWith("null", i)) {
      i += 4;
      return null;
    }
    const m = NUMBER_RE.exec(text.slice(i, i + 4096));
    if (m === null) return fail("unexpected character");
    i += m[0].length;
    return decimal(m[0]);
  };
  const v = value(0);
  ws();
  if (i !== text.length) fail("trailing text");
  return v;
}

/** Writes JSON text; a `RelixDecimal` is written as the bare number. Keys keep their order. */
export function stringifyRelixJson(v: RelixJson): string {
  if (v === null) return "null";
  switch (typeof v) {
    case "boolean":
      return v ? "true" : "false";
    case "string":
      return JSON.stringify(v);
    case "number":
      if (!Number.isFinite(v)) throw new RangeError("a non-finite number is not JSON");
      return plainDecimal(String(v));
    default:
  }
  if (Array.isArray(v)) return `[${(v as readonly RelixJson[]).map(stringifyRelixJson).join(",")}]`;
  if (isDecimal(v)) return v.decimal;
  const o = v as ReadonlyMap<string, RelixJson>;
  return `{${[...o].map(([k, x]) => `${JSON.stringify(k)}:${stringifyRelixJson(x)}`).join(",")}}`;
}
