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

// The page contract is defined in `@forge/packs/page`, which must not import `@forge/worker`. These checks hold its
// structural types against the Worker's: the assertions are of types, so `typecheck` is what runs them.
import type { ExtCheckAnswer, ExtCheckRequest, OutputValue } from "@forge/worker";
import type * as page from "@forge/packs/page";
import { PAGE_PACK_API } from "@forge/packs/page";
import { PACK_API } from "@forge/packs";
import { expect, expectTypeOf, test } from "vitest";

test("an ext output of the page contract is the Worker's", () => {
  expectTypeOf<page.ExtOutput>().toEqualTypeOf<Extract<OutputValue, { readonly kind: "ext" }>>();
});

test("the helper's channel to the Worker carries the Worker's request and answer", () => {
  expectTypeOf<page.ExtCheckRequest>().toEqualTypeOf<ExtCheckRequest>();
  expectTypeOf<page.ExtCheckAnswer>().toEqualTypeOf<ExtCheckAnswer>();
});

test("the page API is the pack API", () => {
  expect(PAGE_PACK_API).toBe(PACK_API);
});
