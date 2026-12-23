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
 * The content hash of symlib:base, pinned (MATH.md, M5.9). The hash is the SHA-256 of the library's canonical text,
 * so a failure here means an entry was added, removed or changed (comments and spacing do not count).
 *
 * To change it on purpose: make the change, run this test, check that the difference in the library is the one you
 * meant, then paste the received hash from the failure over the constant below.
 * test/simplify.test.ts holds the same value (BASE_HASH, recorded at Gate M4): change both. The rules are
 * rules/*.symlib; run `npm run gen:rules -w @forge/pack-symbolic` after editing one.
 */
import { expect, test } from "vitest";
import { makeRunner } from "./helpers/runtime.js";

const BASE_HASH = "d4790811f1c0887b138c54e3c5ffaea2df1d8dbf17398734cd3a260b3e4c8981";

test("symlib:base", async () => {
  const r = await makeRunner();
  expect(await r.text("symlib:base symlib:hash")).toBe(`str:${BASE_HASH}`);
}, 120_000);
