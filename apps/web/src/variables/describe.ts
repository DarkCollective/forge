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

// What a value says of itself, read from its saved text (packages/ops, `value-text.ts`) without the packs of its kinds.
// The text can come from a link, so nothing about it is taken for granted.
import { MAX_VARIABLE_CHARS, type Variable } from "./variable.js";

const MAX_NESTING = 32;
const MAX_SHOWN = 400;
/** The longest text that the solver form takes. */
const MAX_FORMULA = 4096;
/** The kinds of values that stand in a formula as they are written. */
const FORMULA_KINDS: ReadonlySet<string> = new Set(["rat", "cplx", "qty", "sym"]);

const cut = (s: string): string => (s.length > MAX_SHOWN ? `${s.slice(0, MAX_SHOWN - 3)}...` : s);
const bytesIn = (base64: string): number => Math.floor((base64.length * 3) / 4);

/** The value as a list shows it, or null for a text that is no value. */
function shown(saved: unknown, depth = 0): string | null {
  if (!Array.isArray(saved) || depth > MAX_NESTING) return null;
  const [tag, body, text] = saved as unknown[];
  if (tag === "bool") return typeof body === "boolean" ? String(body) : null;
  if (tag === "list" || tag === "record") {
    if (!Array.isArray(body)) return null;
    const parts: string[] = [];
    for (const item of body as unknown[]) {
      const pair = tag === "record" ? item : ["", item];
      if (!Array.isArray(pair) || typeof pair[0] !== "string") return null;
      const part = shown(pair[1], depth + 1);
      if (part === null) return null;
      parts.push(tag === "record" ? `${JSON.stringify(pair[0])} ${part}` : part);
    }
    return cut(tag === "list" ? `{ ${parts.join(" ")} }` : `record{ ${parts.join(" ")} }`);
  }
  if (typeof body !== "string") return null;
  switch (tag) {
    case "int":
      return /^-?\d+$/.test(body) ? cut(body) : null;
    case "num":
      return body.trim() !== "" && Number.isFinite(Number(body)) ? cut(body) : null;
    case "str":
      return JSON.stringify(cut(body));
    case "b64":
      return /^[A-Za-z0-9+/]*$/.test(body) ? `${bytesIn(body)} bytes` : null;
    case "ext":
      return typeof text === "string" ? cut(text) : null;
    default:
      return null;
  }
}

/** A variable made from a name and a saved text of unknown origin; null when the text is no value. */
export function describeVariable(name: string, data: string): Variable | null {
  if (data.length > MAX_VARIABLE_CHARS) return null;
  try {
    const saved = JSON.parse(data) as unknown;
    const text = shown(saved);
    if (text === null || !Array.isArray(saved)) return null;
    const [tag, kind] = saved as [string, unknown];
    return { name, data, type: tag === "ext" ? String(kind) : tag === "b64" ? "bytes" : tag, text };
  } catch {
    return null;
  }
}

/** The text that puts the value into a formula, or null for a value that has no place in one, such as a list. */
export function formulaText({ data }: Pick<Variable, "data">): string | null {
  // A text or a run of bytes can be a formula; the pipeline stores its data as bytes.
  if (data.length > 2 * MAX_FORMULA) return null;
  try {
    const [tag, body, text] = JSON.parse(data) as [string, unknown, unknown];
    if (typeof body !== "string") return null;
    if (tag === "int" || tag === "num") return body;
    if (tag === "ext") return FORMULA_KINDS.has(body) && typeof text === "string" ? text : null;
    if (tag !== "str" && tag !== "b64") return null;
    const written =
      tag === "str"
        ? body
        : new TextDecoder("utf-8", { fatal: true }).decode(
            Uint8Array.from(atob(body), (c) => c.charCodeAt(0)),
          );
    const line = written.trim();
    // eslint-disable-next-line no-control-regex
    return line === "" || line.length > MAX_FORMULA || /[\x00-\x1f]/.test(line) ? null : line;
  } catch {
    return null;
  }
}
