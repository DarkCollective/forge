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
 * Tier 2 of the check of an `ext{sym}` parameter (UI-TOOLKIT.md section 3.5), in the bake Worker: the kind's own
 * `fromText`, under the limits it always has, and its error as a message with a position. It never throws.
 */
import { ForgeError } from "@forge/lang";
import type { ExtCheckAnswer, ExtCheckRequest } from "@forge/ops";
import { symKind } from "../kinds/sym/kind.js";
import { positionAt } from "../kinds/sym/shape.js";

/** The most code points of a message; a name in one can be long. */
const MAX_MESSAGE = 300;

/** An error text as a sentence; a text that starts with a function's name keeps its lower case. */
function sentence(message: string, name: unknown): string {
  const chars = [...message];
  const cut = chars.length > MAX_MESSAGE ? `${chars.slice(0, MAX_MESSAGE).join("")}...` : message;
  const asName = typeof name === "string" && cut.startsWith(name);
  const head = asName ? cut.charAt(0) : cut.charAt(0).toUpperCase();
  return `${head}${cut.slice(1)}${/[.?!]$/.test(cut) ? "" : "."}`;
}

export function checkSym(request: ExtCheckRequest): ExtCheckAnswer {
  try {
    symKind.fromText?.(request.text);
    return { status: "ok" };
  } catch (e) {
    if (!(e instanceof ForgeError)) return { status: "unavailable", reason: "check-failed" };
    const { offset, name } = (e.detail ?? {}) as { offset?: unknown; name?: unknown };
    return {
      status: "invalid",
      message: sentence(e.message, name),
      ...(typeof offset === "number" ? positionAt(request.text, offset) : {}),
    };
  }
}
