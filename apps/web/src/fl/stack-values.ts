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
// The stack of the console as the page draws it, and as text that survives a reload (UI.md section 5.3). Runs in the
// console worker: the page gets strings only. Free of worker globals, so Node tests drive it.
import { extText, getExtKind, reprShort, type Value } from "@forge/lang";
import { MAX_LEVEL_CHARS, type StackLevel, type StackPanel } from "./protocol.js";

/** What the panel draws; the rest of a deep stack is only counted. */
export const PANEL_LIMITS = Object.freeze({ levels: 32, chars: MAX_LEVEL_CHARS, lines: 12 });

/** How many stacks undo goes back. */
export const UNDO_DEPTH = 50;

/** The longest saved stack, in UTF-16 units. */
export const MAX_SAVED_CHARS = 256 * 1024;
const MAX_SAVED_LEVELS = 1_000;
const MAX_NESTING = 32;

/** The 2-D lines of a kind whose view has some (an expression), when they say more than its one-line text. */
function layoutOf(value: Value): readonly string[] | undefined {
  if (value.tag !== "ext") return undefined;
  const kind = getExtKind(value.kind);
  if (kind?.view === undefined) return undefined;
  try {
    const view = kind.view(value.v, { maxRows: PANEL_LIMITS.lines });
    const lines = (view as { lines?: unknown } | undefined)?.lines;
    return Array.isArray(lines) && lines.length > 1 && lines.every((l) => typeof l === "string")
      ? (lines as string[])
      : undefined;
  } catch {
    return undefined; // the one-line text is always there
  }
}

export function levelOf(value: Value): StackLevel {
  // A key is never shown: reprShort redacts it.
  const text =
    value.tag === "ext"
      ? extText(value.kind, value.v, PANEL_LIMITS.chars)
      : reprShort(value, PANEL_LIMITS.chars);
  const layout = layoutOf(value);
  return layout === undefined ? { text } : { text, layout };
}

/** The panel of a stack: level 1, the top, first. */
export function panelOf(stack: readonly Value[], undo: number, lastArgs: number): StackPanel {
  return {
    levels: stack.slice(-PANEL_LIMITS.levels).reverse().map(levelOf),
    depth: stack.length,
    undo,
    lastArgs,
  };
}

/** The values that a line took off the stack: what is left of `before` after the part that both share. */
export function taken(before: readonly Value[], after: readonly Value[]): readonly Value[] {
  let same = 0;
  while (same < before.length && same < after.length && before[same] === after[same]) same++;
  return before.slice(same);
}

/** One value as text that `loadValue` reads back, or undefined when it has none or the text is too long. */
export function saveValue(value: Value): string | undefined {
  const saved = save(value);
  const text = saved === undefined ? undefined : JSON.stringify(saved);
  return text === undefined || text.length > MAX_SAVED_CHARS ? undefined : text;
}

/** The value of such a text, or undefined when it is malformed or the pack of its kind is off. */
export function loadValue(data: string): Value | undefined {
  try {
    return data.length <= MAX_SAVED_CHARS ? load(JSON.parse(data)) : undefined;
  } catch {
    return undefined;
  }
}

// ---- saved stacks -------------------------------------------------------------------------------

/** One value as JSON: a tag, then its text or its parts. */
type Saved =
  | readonly ["int" | "num" | "str" | "bytes", string]
  | readonly ["bool", boolean]
  | readonly ["list", readonly Saved[]]
  | readonly ["record", readonly (readonly [string, Saved])[]]
  | readonly ["ext", string, string];

const toHex = (b: Uint8Array): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** A value as `Saved`, or undefined for one that text cannot hold: a quotation, a file, a key, some kinds. */
function save(value: Value, depth = 0): Saved | undefined {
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
      return value.secret === true || value.v.length > MAX_SAVED_CHARS / 2
        ? undefined
        : ["bytes", toHex(value.v)];
    case "list": {
      const parts: Saved[] = [];
      for (const x of value.v) {
        const part = save(x, depth + 1);
        if (part === undefined) return undefined;
        parts.push(part);
      }
      return ["list", parts];
    }
    case "record": {
      const parts: (readonly [string, Saved])[] = [];
      for (const [key, x] of value.v) {
        const part = save(x, depth + 1);
        if (part === undefined) return undefined;
        parts.push([key, part]);
      }
      return ["record", parts];
    }
    case "ext": {
      const kind = getExtKind(value.kind);
      if (kind?.fromText === undefined || kind.storable === false) return undefined;
      try {
        const text = kind.toText(value.v, MAX_SAVED_CHARS);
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
function load(saved: unknown, depth = 0): Value | undefined {
  if (!Array.isArray(saved) || depth > MAX_NESTING) return undefined;
  const [tag, body, text] = saved as [unknown, unknown, unknown];
  if (tag === "bool") return typeof body === "boolean" ? { tag, v: body } : undefined;
  if (tag === "list") {
    if (!Array.isArray(body)) return undefined;
    const parts = body.map((x) => load(x, depth + 1));
    return parts.some((x) => x === undefined) ? undefined : { tag, v: parts as Value[] };
  }
  if (tag === "record") {
    if (!Array.isArray(body)) return undefined;
    const map = new Map<string, Value>();
    for (const entry of body as unknown[]) {
      if (!Array.isArray(entry) || typeof entry[0] !== "string") return undefined;
      const part = load(entry[1], depth + 1);
      if (part === undefined) return undefined;
      map.set(entry[0], part);
    }
    return { tag, v: map };
  }
  if (typeof body !== "string") return undefined;
  switch (tag) {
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
    case "bytes":
      return /^([0-9a-f]{2})*$/.test(body)
        ? { tag, v: Uint8Array.from(body.match(/../g) ?? [], (h) => parseInt(h, 16)) }
        : undefined;
    case "ext": {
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

/** The stack as one text, bottom first, and how many values it leaves out. */
export function saveStack(stack: readonly Value[]): { data: string; skipped: number } {
  const kept: string[] = [];
  let size = 2;
  // From the top down, so that a stack too long to keep whole keeps its top.
  for (const value of stack.slice(-MAX_SAVED_LEVELS).reverse()) {
    const saved = save(value);
    if (saved === undefined) continue;
    const text = JSON.stringify(saved);
    if (size + text.length + 1 > MAX_SAVED_CHARS) break;
    size += text.length + 1;
    kept.push(text);
  }
  return { data: `[${kept.reverse().join(",")}]`, skipped: stack.length - kept.length };
}

/** The values of a saved text, and how many of its entries could not be read. */
export function loadStack(data: string): { stack: readonly Value[]; skipped: number } {
  let entries: unknown;
  try {
    entries = data.length <= MAX_SAVED_CHARS ? JSON.parse(data) : [];
  } catch {
    entries = [];
  }
  if (!Array.isArray(entries)) return { stack: [], skipped: 0 };
  const stack = entries
    .slice(0, MAX_SAVED_LEVELS)
    .map((x) => load(x))
    .filter((v) => v !== undefined);
  return { stack, skipped: entries.length - stack.length };
}
