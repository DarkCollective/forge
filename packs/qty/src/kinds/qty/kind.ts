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
 * The `qty` kind of the qty pack: a number with a unit (MATH.md sections 5.1 and 6.2). The payload and the text form are
 * in `payload.ts`, the shared helpers in `value.ts`, the methods in `methods.ts` and the verbs in `verbs.ts`.
 *
 * Equality (`=` never dispatches, so this is the `equals` of the kind) is structural: the same value, of the same kind
 * (`1` and `1.0` differ, as in core), in the same unit. `1000[m]` and `1[km]` are different quantities; convert one to
 * the other's unit (`qty:convert`) or both to the base unit (`qty:base`) to compare them, or use `compare`, which
 * converts. A literal and `fromText` read the unit against the base library and do not demote (`qty"2[1]"` is a
 * quantity); every result of a method does.
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { RANK } from "@forge/packs/kernel";
import { qtyMethods } from "./methods.js";
import { readOuter } from "./outer.js";
import { parseQty, qtyEquals, qtyText } from "./payload.js";
import type { QtyPayload } from "./payload.js";
import { qtyVerbs } from "./verbs.js";

export type { QtyPayload } from "./payload.js";

export const qtyKind: ExtKind<QtyPayload> = {
  kind: "qty",
  rank: RANK.qty,
  equals: qtyEquals,
  sizeOf: (p) => p.bytes,
  toText: qtyText,
  fromText: (text) => readOuter(text, (t) => parseQty(t)),
  methods: qtyMethods,
  verbs: qtyVerbs,
};

/** The tagged-literal tag `qty"..."` (the manifest's `kinds[].tag`). */
export const qtyTag: LiteralTag = {
  tag: "qty",
  kind: "qty",
  parse: (text) => parseQty(text),
};
