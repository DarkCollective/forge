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
 * The `symlib` kind of the symbolic pack: a PLACEHOLDER from M4.0 that registers the kind by its name and fails every
 * call with "not implemented". A library is not a number, so the kind has no rank and every math method declines it.
 * Work package M4.3 replaces this file with the real kind and adds its own files next to it; `src/worker.ts` does not
 * change. The payload type is the real one (`../../kernel/types.ts`).
 */
import type { ExtKind, LiteralTag } from "@forge/lang";
import { notImplemented } from "../../kernel/stub.js";
import type { SymlibPayload } from "../../kernel/types.js";

export type { SymlibPayload } from "../../kernel/types.js";

const missing = (): never => {
  throw notImplemented("symlib", "M4.3");
};

export const symlibKind: ExtKind<SymlibPayload> = {
  kind: "symlib",
  equals: missing,
  sizeOf: missing,
  toText: missing,
  fromText: missing,
};

/** The tagged-literal tag `symlib"..."` (the manifest's `kinds[].tag`). */
export const symlibTag: LiteralTag = {
  tag: "symlib",
  kind: "symlib",
  parse: missing,
};
