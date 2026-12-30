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
import { loadSaved, saveValue } from "@forge/ops";
import { MAX_LEVEL_CHARS, type StackLevel, type StackPanel } from "./protocol.js";

/** What the panel draws; the rest of a deep stack is only counted. */
export const PANEL_LIMITS = Object.freeze({ levels: 32, chars: MAX_LEVEL_CHARS, lines: 12 });

/** How many stacks undo goes back. */
export const UNDO_DEPTH = 50;

/** The longest saved stack, in UTF-16 units. */
export const MAX_SAVED_CHARS = 256 * 1024;
const MAX_SAVED_LEVELS = 1_000;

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

function levelOf(value: Value): StackLevel {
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

// ---- saved stacks -------------------------------------------------------------------------------

/** The stack as one text, bottom first, and how many values it leaves out. */
export function saveStack(stack: readonly Value[]): { data: string; skipped: number } {
  const kept: string[] = [];
  let size = 2;
  // From the top down, so that a stack too long to keep whole keeps its top.
  for (const value of stack.slice(-MAX_SAVED_LEVELS).reverse()) {
    const text = saveValue(value, MAX_SAVED_CHARS);
    if (text === undefined) continue;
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
    .map((x) => loadSaved(x))
    .filter((v) => v !== undefined);
  return { stack, skipped: entries.length - stack.length };
}
