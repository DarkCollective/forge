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

// Pins the export list of `@forge/ops/prims`: a pack depends on these names, so removing one is a breaking change.
import { describe, expect, test } from "vitest";
import * as prims from "./prims-kit.js";

describe("@forge/ops/prims", () => {
  test("exports exactly these values", () => {
    expect(Object.keys(prims).sort()).toEqual([
      "BoundedOutput",
      "bombFailure",
      "checkBlock",
      "coerceFailure",
      "fromHex",
      "getBE32",
      "getLE32",
      "guardResult",
      "isAsciiSpace",
      "keyCache",
      "limitFailure",
      "mdPad",
      "padMessage",
      "putBE32",
      "putLE32",
      "rangeFailure",
      "rc4Schedule",
      "rc4Xor",
      "readU16LE",
      "readU32LE",
      "readWords",
      "rotl32",
      "rotr32",
      "sameBytes",
      "wordsToBytes",
    ]);
  });
});
