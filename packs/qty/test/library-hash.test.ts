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
 * The content hash of unitlib:base and unitlib:constants, pinned (MATH.md, M5.9). The hash is the SHA-256 of the library's canonical text,
 * so a failure here means an entry was added, removed or changed (comments and spacing do not count).
 *
 * To change it on purpose: make the change, run this test, check that the difference in the library is the one you
 * meant, then paste the received hash from the failure over the constants below.
 * The tables are tables/*.unitlib; run `npm run gen:tables -w @forge/pack-qty` after editing one.
 */
import { describe, expect, test } from "vitest";
import { baseLibrary, constantsLibrary } from "../src/prims/unitlib.js";

const BASE_HASH = "1d94a8703922859f27c896605f662394ea1fa23d26e5c401a7b44022b390b8d5";
const CONSTANTS_HASH = "b94d32e6df4fbbb1b95606031c8e0db8cbf162ad2bccf3fa4d370cd07af05c79";

describe("the unit libraries", () => {
  test("unitlib:base", () => {
    expect(baseLibrary().hash).toBe(BASE_HASH);
  });

  test("unitlib:constants", () => {
    expect(constantsLibrary().hash).toBe(CONSTANTS_HASH);
  });
});
