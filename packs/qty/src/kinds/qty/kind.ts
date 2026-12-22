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
 * The `qty` kind of the qty pack: a PLACEHOLDER from M3.0 that registers the kind by its name and its rank (MATH.md section 5.2) and fails every call
 * with "not implemented". Work package M3.2 replaces this file with the real kind and adds its own files next to it;
 * `src/worker.ts` does not change.
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { notImplemented } from "../../kernel/stub.js";
import { RANK } from "../../rank.js";

/** The payload; M3.2 defines it. */
export type QtyPayload = Readonly<Record<string, never>>;

const missing = (): never => {
  throw notImplemented("qty", "M3.2");
};

export const qtyKind: ExtKind<QtyPayload> = {
  kind: "qty",
  rank: RANK.qty,
  equals: missing,
  sizeOf: missing,
  toText: missing,
  fromText: missing,
};

/** The tagged-literal tag `qty"..."` (the manifest's `kinds[].tag`). */
export const qtyTag: LiteralTag = {
  tag: "qty",
  kind: "qty",
  parse: missing,
};
