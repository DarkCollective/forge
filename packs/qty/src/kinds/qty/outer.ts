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
 * The outer `fromText` of a kind ignores white space before and after the text (code points 9 to 13 and 32), as the text
 * ops' `_trim` does, so that a typed parameter accepts what a `str` one did. Only `fromText` does: the literal tags, the
 * cells of a matrix and the parts of a number read with the strict parsers.
 */
import { ForgeError } from "@forge/lang";
import { trimBounds } from "./shape.js";

/** `read` over the trimmed text, with the offset of its error counted from the start of the text as given. */
export function readOuter<T>(text: string, read: (trimmed: string) => T): T {
  const [start, end] = trimBounds(text);
  // Nothing but white space is refused as it stands.
  if (start === end) return read(text);
  try {
    return read(text.slice(start, end));
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
    const offset = (e.detail as { offset?: unknown } | undefined)?.offset;
    if (start === 0 || typeof offset !== "number") throw e;
    throw new ForgeError({
      code: e.code,
      message: e.message,
      detail: { ...e.detail, offset: start + offset },
    });
  }
}
