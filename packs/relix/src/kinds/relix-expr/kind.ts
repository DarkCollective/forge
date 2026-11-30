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
 * The `relix-expr` ext kind (RELIX.md section 2.3): the text of one clause of an operator, a parameter kind. The payload is
 * `{ text }`, frozen. `fromText` (the VM coercion `str` to `ext`) is the tier-1 shape check of `shape.ts` and nothing more;
 * the engine's syntax check (tier 2) runs where a node is built (`prims/relix.ts`), because it needs the engine.
 */
import { ForgeError } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import { checkShape } from "./shape.js";

export interface RelixExprPayload {
  readonly text: string;
}

/** A frozen payload. */
export function exprOf(text: string): RelixExprPayload {
  return Object.freeze({ text });
}

/** The text cut to `max` code units with `...`, without splitting a surrogate pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 3) return text.slice(0, Math.max(0, max));
  let end = max - 3;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${text.slice(0, end)}...`;
}

export const relixExprKind: ExtKind<RelixExprPayload> = {
  kind: "relix-expr",
  equals: (a, b) => a.text === b.text,
  // RELIX.md section 2.5: 32 + 2 * text length. O(1): the length of a string is a property of it.
  sizeOf: (p) => 32 + 2 * p.text.length,
  toText: (p, max) => cutText(p.text, max),
  fromText(text: string): RelixExprPayload {
    const r = checkShape(text);
    if (!r.ok) {
      throw new ForgeError({
        code: "E_COERCE",
        message: `not a Relix expression: ${r.message} (line ${r.line}, column ${r.column})`,
        detail: {
          from: "str",
          to: "relix-expr",
          reason: r.message,
          offset: r.offset,
          line: r.line,
          column: r.column,
        },
      });
    }
    return exprOf(text);
  },
  view: (p) => ({ text: p.text }),
};
