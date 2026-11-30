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
 * Positions of a fragment (RELIX.md sections 2.3.1 and 7.1; UI-TOOLKIT.md section 3). The engine counts in UTF-16
 * units: a `line` and `column` it reports, and the `offset` its fragment check adds, count a character outside the
 * Basic Multilingual Plane as two. The helper contract counts code points, 1-based. This module converts, and maps a
 * position in a wrapper (`templates.ts`) back into the clause.
 */
import type { WrappedFragment } from "./templates.js";

/** The result of a helper's check (UI-TOOLKIT.md section 3.2); the same shape as the page's `CheckResult`. */
export type FragmentCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly message: string;
      /** 1-based, in code points. */
      readonly line?: number;
      readonly column?: number;
    };

/** A place in a text: a UTF-16 offset, and the same place as a 1-based line and column in code points. */
export interface TextPosition {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

/** The position of a UTF-16 offset (clamped to the text; one inside a surrogate pair is moved to its start). */
export function positionAt(text: string, offset: number): TextPosition {
  const end = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let column = 1;
  let i = 0;
  while (i < end) {
    const cp = text.codePointAt(i) as number;
    const width = cp > 0xffff ? 2 : 1;
    if (i + width > end) break;
    i += width;
    if (cp === 10) {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return { offset: i, line, column };
}

/**
 * The UTF-16 offset of a 1-based line and column counted in `unit`s. A position past the end of its line is clamped to the
 * end of the line, and a line past the last one to the end of the text.
 */
export function offsetAt(
  text: string,
  line: number,
  column: number,
  unit: "codepoint" | "utf16" = "codepoint",
): number {
  let at = 0;
  for (let l = 1; l < line; l++) {
    const nl = text.indexOf("\n", at);
    if (nl < 0) return text.length;
    at = nl + 1;
  }
  if (unit === "utf16") {
    const nl = text.indexOf("\n", at);
    return Math.min(nl < 0 ? text.length : nl, at + Math.max(0, column - 1));
  }
  let col = 1;
  while (col < column && at < text.length && text[at] !== "\n") {
    at += (text.codePointAt(at) as number) > 0xffff ? 2 : 1;
    col++;
  }
  return at;
}

/** Where a position of the wrapper lies. */
export type FragmentRegion = "before" | "inside" | "after";

export interface FragmentPosition extends TextPosition {
  /** `before` and `after` mean the engine pointed into the template, not the clause; the position is then clamped to the clause's end. */
  readonly region: FragmentRegion;
}

/**
 * A position of the wrapper's source, as the engine reports it (`line` and `column` in UTF-16 units), as a position in the
 * clause. A position in the template before the clause is the start of the clause; one after it is the end of the clause
 * (the clause is incomplete or runs on into the template).
 */
export function clausePosition(
  wrapped: WrappedFragment,
  text: string,
  line: number,
  column: number,
): FragmentPosition {
  const at = offsetAt(wrapped.source, line, column, "utf16");
  if (at < wrapped.start) return { ...positionAt(text, 0), region: "before" };
  if (at > wrapped.end) return { ...positionAt(text, text.length), region: "after" };
  return { ...positionAt(text, at - wrapped.start), region: "inside" };
}

/** What the engine's `checkFragment` and `schema` answer on failure (the fields this module reads). */
export interface EngineError {
  readonly message?: string;
  readonly line?: number;
  readonly column?: number;
  readonly offset?: number;
}

const INCOMPLETE = "the clause is incomplete: more was expected at its end";

/**
 * The helper result of the engine's `checkFragment(shape, text)` answer (already parsed from its JSON). Its `offset` is the
 * UTF-16 index in `text`; the position of the result is that character's, in code points. An answer with no position
 * gives a result with none.
 */
export function fromFragmentAnswer(
  text: string,
  answer: { readonly ok: boolean; readonly error?: EngineError },
): FragmentCheck {
  if (answer.ok) return { ok: true };
  const e = answer.error ?? {};
  const message = e.message ?? "the engine could not read the clause";
  if (e.offset === undefined || e.offset < 0) return { ok: false, message };
  const p = positionAt(text, e.offset);
  return { ok: false, message, line: p.line, column: p.column };
}

/**
 * The helper result of a failure of `schema` or `run` on a wrapped clause (`wrapFragment` with the `script` form): its
 * `line` and `column` are in the script, and are mapped into the clause. An error in the template itself is said to be an
 * incomplete clause when it is after the clause, and has no position when it is before it.
 */
export function fromScriptError(
  wrapped: WrappedFragment,
  text: string,
  error: EngineError,
): FragmentCheck {
  const message = error.message ?? "the engine could not read the clause";
  if (error.line === undefined || error.column === undefined) return { ok: false, message };
  const p = clausePosition(wrapped, text, error.line, error.column);
  if (p.region === "after")
    return { ok: false, message: INCOMPLETE, line: p.line, column: p.column };
  if (p.region === "before") return { ok: false, message };
  return { ok: false, message, line: p.line, column: p.column };
}
