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
 * The errors of the `symlib` kind. A text that is not a library is `E_COERCE` with `detail.offset`, the UTF-16 offset in
 * the whole text of the first wrong character, and `detail.line`; a cap that is passed is `E_LIMIT_VALUE` with
 * `detail { limit, value, what }`; a merge that cannot be made is `E_RANGE` with `detail.reason`.
 */
import { ForgeError } from "@forge/lang";

/** `E_COERCE` at an offset of the library text. */
export function coerce(
  message: string,
  offset: number,
  extra?: Record<string, unknown>,
): ForgeError {
  return new ForgeError({
    code: "E_COERCE",
    message,
    detail: { offset, kind: "symlib", ...extra },
  });
}

/** `E_LIMIT_VALUE` with `detail { limit, value, what }`. */
export function limit(
  what: string,
  max: number,
  value: number,
  extra?: Record<string, unknown>,
): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `a rule library with ${value} ${what} is over the limit of ${max}`,
    detail: { limit: max, value, what, ...extra },
  });
}

/** `E_RANGE` with a `reason`. */
export function range(
  reason: string,
  message: string,
  extra?: Record<string, unknown>,
): ForgeError {
  return new ForgeError({ code: "E_RANGE", message, detail: { reason, ...extra } });
}
