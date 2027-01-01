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
 * A value as text and back: tagged JSON, for what outlives a runtime (a saved stack, a variable). Every kind of value has a
 * text but a quotation, a file, a key, and a kind with no faithful text of its own.
 */
import { getExtKind, nullValue } from "@forge/lang";
import type { Value } from "@forge/lang";
import { LABEL_KIND, labelProblem, labelled } from "./label.js";
import type { Labelled } from "./label.js";

const MAX_NESTING = 32;

/** One value as JSON: a tag, then its text or its parts. */
type Saved =
  | readonly ["int" | "num" | "str" | "bytes" | "b64", string]
  | readonly ["bool", boolean]
  | readonly ["list", readonly Saved[]]
  | readonly ["record", readonly (readonly [string, Saved])[]]
  | readonly ["label", string, Saved]
  | readonly ["ext", string, string];

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_CODES = new Map([...B64].map((c, i) => [c.charCodeAt(0), i] as const));

/** Base64 (RFC 4648) without padding. */
function b64Encode(bytes: Uint8Array): string {
  const out: string[] = [];
  let bits = 0;
  let held = 0;
  let line = "";
  for (const byte of bytes) {
    held = ((held << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      line += B64[(held >> bits) & 63] as string;
    }
    if (line.length > 4096) {
      out.push(line);
      line = "";
    }
  }
  if (bits > 0) line += B64[(held << (6 - bits)) & 63] as string;
  return out.join("") + line;
}

/** The bytes of such a text, or undefined for any other text, one with bits left over included. */
function b64Decode(text: string): Uint8Array | undefined {
  if (text.length % 4 === 1) return undefined;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let bits = 0;
  let held = 0;
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const code = B64_CODES.get(text.charCodeAt(i));
    if (code === undefined) return undefined;
    held = ((held << 6) | code) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (held >> bits) & 255;
    }
  }
  return (held & ((1 << bits) - 1)) === 0 ? out : undefined;
}

/** A value as `Saved`, or undefined for one that text cannot hold: a quotation, a file, a key, some kinds. */
function save(value: Value, max: number, depth = 0): Saved | undefined {
  if (depth > MAX_NESTING) return undefined;
  switch (value.tag) {
    case "int":
      return ["int", String(value.v)];
    case "num":
      return ["num", Object.is(value.v, -0) ? "-0" : String(value.v)];
    case "str":
      return ["str", value.v];
    case "bool":
      return ["bool", value.v];
    case "bytes":
      return value.secret === true || value.v.length > max * 0.75
        ? undefined
        : ["b64", b64Encode(value.v)];
    case "list": {
      const parts: Saved[] = [];
      for (const x of value.v) {
        const part = save(x, max, depth + 1);
        if (part === undefined) return undefined;
        parts.push(part);
      }
      return ["list", parts];
    }
    case "record": {
      const parts: (readonly [string, Saved])[] = [];
      for (const [key, x] of value.v) {
        const part = save(x, max, depth + 1);
        if (part === undefined) return undefined;
        parts.push([key, part]);
      }
      return ["record", parts];
    }
    case "ext": {
      const kind = getExtKind(value.kind);
      if (value.kind === "null") return ["ext", "null", ""];
      if (value.kind === LABEL_KIND) {
        const { name, value: inner } = value.v as Labelled;
        const part = save(inner, max, depth + 1);
        return part === undefined ? undefined : ["label", name, part];
      }
      if (kind?.fromText === undefined || kind.storable === false) return undefined;
      try {
        const text = kind.toText(value.v, max);
        if (text.length > max) return undefined;
        // Only what reads back to the same value is kept: a text that was cut does not.
        return kind.equals(kind.fromText(text), value.v) ? ["ext", value.kind, text] : undefined;
      } catch {
        return undefined;
      }
    }
    default:
      return undefined;
  }
}

/** A `Saved` as its value, or undefined when it is malformed or its kind is not loaded. Storage is untrusted input. */
export function loadSaved(saved: unknown, depth = 0): Value | undefined {
  if (!Array.isArray(saved) || depth > MAX_NESTING) return undefined;
  const [tag, body, text] = saved as [unknown, unknown, unknown];
  if (tag === "bool") return typeof body === "boolean" ? { tag, v: body } : undefined;
  if (tag === "list") {
    if (!Array.isArray(body)) return undefined;
    const parts = body.map((x) => loadSaved(x, depth + 1));
    return parts.some((x) => x === undefined) ? undefined : { tag, v: parts as Value[] };
  }
  if (tag === "record") {
    if (!Array.isArray(body)) return undefined;
    const map = new Map<string, Value>();
    for (const entry of body as unknown[]) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") return undefined;
      const part = loadSaved(entry[1], depth + 1);
      if (part === undefined) return undefined;
      map.set(entry[0], part);
    }
    return { tag, v: map };
  }
  if (typeof body !== "string") return undefined;
  switch (tag) {
    case "label": {
      const inner = loadSaved(text, depth + 1);
      if (inner === undefined || labelProblem(body) !== null) return undefined;
      return labelled(inner, body);
    }
    case "int": {
      if (!/^-?\d+$/.test(body)) return undefined;
      const n = Number(body);
      return { tag, v: Number.isSafeInteger(n) ? n : BigInt(body) };
    }
    case "num": {
      const n = Number(body);
      return body.trim() === "" || !Number.isFinite(n) ? undefined : { tag, v: n };
    }
    case "str":
      return { tag, v: body };
    case "b64": {
      const v = b64Decode(body);
      return v === undefined ? undefined : { tag: "bytes", v };
    }
    // Hexadecimal, as a saved stack was written before.
    case "bytes":
      return /^([0-9a-f]{2})*$/.test(body)
        ? { tag, v: Uint8Array.from(body.match(/../g) ?? [], (h) => parseInt(h, 16)) }
        : undefined;
    case "ext": {
      if (body === "null") return nullValue();
      const kind = getExtKind(body);
      if (kind?.fromText === undefined || typeof text !== "string") return undefined;
      try {
        return { tag, kind: body, v: kind.fromText(text) };
      } catch {
        return undefined;
      }
    }
    default:
      return undefined;
  }
}

/** One value as text that `loadValue` reads back, or undefined when it has none or its text is longer than `max`. */
export function saveValue(value: Value, max: number): string | undefined {
  const saved = save(value, max);
  const text = saved === undefined ? undefined : JSON.stringify(saved);
  return text === undefined || text.length > max ? undefined : text;
}

/** The value of such a text, or undefined when it is malformed or the pack of its kind is not loaded. */
export function loadValue(data: string): Value | undefined {
  try {
    return loadSaved(JSON.parse(data));
  } catch {
    return undefined;
  }
}
