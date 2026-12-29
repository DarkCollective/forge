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

/*
 * The `rat` kind of the math pack: an exact rational number (MATH.md section 5.1). The payload is `{ n, d, bytes }`
 * (`payload.ts`), the methods are in `methods.ts`, the demoting constructors and shared helpers in `value.ts`. The kind
 * has a text form (`-7/2`, `3`), so it is a pipeline parameter type and has a tagged literal, `rat"1/3"`.
 *
 * Literals and `fromText` do not demote (MATH.md section 5.4): `rat"4/2"` is a `rat` whose `d` is 1, and `=` between it
 * and the `int` 2 is false; `rat:norm` demotes it. Every result of a method does demote.
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { RANK } from "@forge/packs/kernel";
import { readOuter } from "../outer.js";
import { ratMethods } from "./methods.js";
import { ratVerbs } from "./verbs.js";
import { parseRat, ratText } from "./payload.js";
import type { RatPayload } from "./payload.js";

export type { RatPayload } from "./payload.js";

export const ratKind: ExtKind<RatPayload> = {
  kind: "rat",
  rank: RANK.rat,
  equals: (a, b) => a.n === b.n && a.d === b.d, // both are in lowest terms with d >= 1
  sizeOf: (p) => p.bytes,
  toText: ratText,
  fromText: (text) => readOuter(text, (t) => parseRat(t)),
  methods: ratMethods,
  verbs: ratVerbs,
};

/** The tagged-literal tag `rat"..."` (the manifest's `kinds[].tag`). */
export const ratTag: LiteralTag = {
  tag: "rat",
  kind: "rat",
  parse: (text) => parseRat(text),
};
