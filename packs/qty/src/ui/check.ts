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
 * Tier 2 of the check of a parameter (UI-TOOLKIT.md section 3.5), in the bake Worker: the kind's own `fromText` reads the
 * text under the normal limits, and its error becomes the answer, with the offset it carries as a line and a column.
 */
import { ForgeError } from "@forge/lang";
import type { ExtKind } from "@forge/lang";
import type { ExtCheckAnswer } from "@forge/ops";
import { positionOf } from "../kinds/qty/shape.js";

/** The kind's error as a sentence: a capital and a full stop. */
const sentence = (s: string): string =>
  `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.?!]$/.test(s) ? "" : "."}`;

/** It never throws: anything but a refusal of the text is `unavailable`. */
export function checkText(kind: ExtKind<unknown>, text: string): ExtCheckAnswer {
  try {
    if (kind.fromText === undefined) return { status: "unavailable", reason: "no-text-form" };
    kind.fromText(text);
    return { status: "ok" };
  } catch (e) {
    if (!(e instanceof ForgeError) || e.code === "E_INTERNAL") {
      return { status: "unavailable", reason: "error" };
    }
    const offset = (e.detail as { offset?: unknown } | undefined)?.offset;
    return {
      status: "invalid",
      message: sentence(e.message),
      ...(typeof offset === "number" ? positionOf(text, offset) : {}),
    };
  }
}
