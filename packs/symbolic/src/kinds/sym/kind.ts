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
 * The `sym` kind of the symbolic pack: a PLACEHOLDER from M4.0 that registers the kind by its name and its rank (MATH.md
 * section 5.2) and fails every call with "not implemented". Work package M4.1 replaces this file with the real kind and
 * adds its own files next to it (M4.2 adds `methods.ts`, M4.6 `view.ts`); `src/worker.ts` does not change. The payload
 * type is the real one (`../../kernel/types.ts`).
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { notImplemented } from "../../kernel/stub.js";
import type { SymPayload } from "../../kernel/types.js";
import { RANK } from "../../rank.js";

export type { SymPayload } from "../../kernel/types.js";

const missing = (): never => {
  throw notImplemented("sym", "M4.1");
};

export const symKind: ExtKind<SymPayload> = {
  kind: "sym",
  rank: RANK.sym,
  equals: missing,
  sizeOf: missing,
  toText: missing,
  fromText: missing,
};

/** The tagged-literal tag `sym"..."` (the manifest's `kinds[].tag`). */
export const symTag: LiteralTag = {
  tag: "sym",
  kind: "sym",
  parse: missing,
};
